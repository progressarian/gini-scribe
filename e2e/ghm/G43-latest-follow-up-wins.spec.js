import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase, TEST_DATABASE_URL } from "../setup/guard.mjs";
import { repoRoot } from "../setup/testEnv.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { finalizeConsult } = await import("../../server/services/giniflow/finalize.js");
const { saveVisitDates } = await import("../../server/services/giniflow/visitDates.js");
const { saveCarePlan } = await import("../../server/services/giniflow/doctorStation.js");
const { syncAppointmentsToFlow } =
  await import("../../server/services/giniflow/appointmentSync.js");

const IST = `(NOW() AT TIME ZONE 'Asia/Kolkata')::date`;
const { banshali, rahul } = CONSULTANTS;
const SLOT = "11 AM to 12 PM";

const patients = [];
let api;
let days;
let savedProfile;

const dayAt = async (offset) => (await one(`SELECT (${IST} + $1::int)::text AS d`, [offset])).d;
const notSunday = async (offset) => {
  const day = await dayAt(offset);
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 0 ? dayAt(offset + 1) : day;
};

async function fresh() {
  const patient = await buildPatient();
  patients.push(patient);
  return patient;
}

const book = (patient, date, { doctor = banshali, ...extra } = {}) =>
  insertRow("appointments", {
    patient_id: patient.id,
    patient_name: patient.name,
    file_no: patient.file_no,
    phone: patient.phone,
    doctor_id: doctor.id,
    doctor_name: doctor.name,
    appointment_date: date,
    time_slot: SLOT,
    visit_type: "Follow-Up",
    status: "scheduled",
    booking_status: "booked",
    created_at: new Date(Date.now() - 5 * 86400000),
    updated_at: new Date(Date.now() - 5 * 86400000),
    ...extra,
  });

const floorVisit = async (patient, { appointment = null, doctor = banshali } = {}) =>
  (
    await insertRow("giniflow_visits", {
      patient_id: patient.id,
      visit_date: days.today,
      appointment_id: appointment,
      assigned_doctor_id: doctor.id,
      current_status: "with_doctor",
    })
  ).id;

const plan = (visit, date) =>
  query(`INSERT INTO giniflow_care_plans (visit_id, next_visit_date) VALUES ($1, $2::date)`, [
    visit,
    date,
  ]);

const listed = async (patient, date) => {
  const res = await api.get(
    `/api/ghm-appointments?date=${date}&limit=100&page=1&q=${patient.file_no}`,
  );
  expect(res.status(), await res.text()).toBe(200);
  const { data, summary } = await res.json();
  expect(summary.total).toBe(data.length);
  return data;
};

const apptOf = (id) =>
  one(
    `SELECT status, booking_status, preferred_date::text AS preferred_date,
            own_follow_up_date::text AS follow_up FROM appointments WHERE id = $1`,
    [id],
  );

test.describe.serial("GHM: the latest follow-up date replaces the earlier one", () => {
  let walkIn;

  test.beforeAll(async () => {
    api = await apiAs("admin");
    days = { today: await dayAt(0), soon: await notSunday(3), next: await notSunday(61) };
    days.later = await notSunday(75);
    savedProfile = await one(`SELECT off_weekdays FROM doctor_profile WHERE doctor_id = $1`, [
      rahul.id,
    ]);
    await query(
      `INSERT INTO doctor_profile (doctor_id, off_weekdays) VALUES ($1, '{0}')
       ON CONFLICT (doctor_id) DO UPDATE SET off_weekdays = '{0}'`,
      [rahul.id],
    );
  });

  test.afterAll(async () => {
    if (savedProfile)
      await query(`UPDATE doctor_profile SET off_weekdays = $2 WHERE doctor_id = $1`, [
        rahul.id,
        savedProfile.off_weekdays,
      ]);
    else await query(`DELETE FROM doctor_profile WHERE doctor_id = $1`, [rahul.id]);
  });

  test("1. a reception walk-in moves from the old booking to the new date", async () => {
    const patient = await fresh();
    const old = await book(patient, days.soon);
    expect(await listed(patient, days.soon)).toHaveLength(1);

    const res = await api.post("/api/giniflow/stations/reception/walk-in", {
      data: { patientId: patient.id },
    });
    expect(res.status(), await res.text()).toBe(200);
    const { visitId } = await res.json();
    await query(
      `UPDATE giniflow_visits SET current_status = 'with_doctor', assigned_doctor_id = $2 WHERE id = $1`,
      [visitId, banshali.id],
    );
    await plan(visitId, days.next);
    walkIn = { patient, visitId, old };

    expect(await listed(patient, days.soon)).toHaveLength(1);
    expect((await apptOf(old.id)).status).toBe("scheduled");

    await finalizeConsult(visitId, banshali.id);

    expect(await listed(patient, days.soon)).toHaveLength(0);
    const due = await listed(patient, days.next);
    expect(due).toHaveLength(1);
    expect(due[0].booked_on).toBeNull();
    expect(await apptOf(old.id)).toMatchObject({
      status: "cancelled",
      booking_status: "cancelled",
    });
    const log = await one(
      `SELECT new_value, changed_by FROM appointment_change_log
        WHERE appointment_id = $1 AND field = 'booking_status'`,
      [old.id],
    );
    expect(log).toEqual({ new_value: "cancelled", changed_by: "New follow-up date given" });
  });

  test("2. the walk-in stays a walk-in and the floor sync leaves the visit alone", async () => {
    const before = await one(
      `SELECT current_status, appointment_id FROM giniflow_visits WHERE id = $1`,
      [walkIn.visitId],
    );
    expect(before).toEqual({ current_status: "rx_pending", appointment_id: null });
    await syncAppointmentsToFlow({ date: days.today, reuseRecent: false });
    const { rows } = await query(
      `SELECT id, current_status, appointment_id FROM giniflow_visits WHERE patient_id = $1`,
      [walkIn.patient.id],
    );
    expect(rows).toEqual([{ id: walkIn.visitId, ...before }]);
  });

  test("3. a booked visit replaces the later booking and keeps its own status", async () => {
    const patient = await fresh();
    const old = await book(patient, days.soon);
    const today = await book(patient, days.today, { status: "checkedin" });
    const visit = await floorVisit(patient, { appointment: today.id });
    await plan(visit, days.next);
    await finalizeConsult(visit, banshali.id);
    expect(await listed(patient, days.soon)).toHaveLength(0);
    expect((await listed(patient, days.next)).map((r) => r.id)).toEqual([today.id]);
    expect((await apptOf(old.id)).status).toBe("cancelled");
    expect(await apptOf(today.id)).toMatchObject({ status: "checkedin", follow_up: days.next });
  });

  test("4. an older preferred date and an older follow-up date both give way", async () => {
    const past = await dayAt(-30);
    for (const extra of [
      { preferred_date: days.soon, preferred_time_slot: SLOT },
      { follow_up_date: days.soon, booking_status: null },
    ]) {
      const patient = await fresh();
      const earlier = await book(patient, past, { status: "completed", ...extra });
      expect(await listed(patient, days.soon)).toHaveLength(1);
      const visit = await floorVisit(patient);
      await plan(visit, days.next);
      await finalizeConsult(visit, banshali.id);
      expect(await listed(patient, days.soon)).toHaveLength(0);
      expect(await listed(patient, days.next)).toHaveLength(1);
      expect((await apptOf(earlier.id)).preferred_date).toBeNull();
    }
  });

  test("5. another doctor's booking stays, with the last visit noted on it", async ({ page }) => {
    const patient = await fresh();
    const other = await book(patient, days.soon, { doctor: rahul });
    const visit = await floorVisit(patient);
    await plan(visit, days.next);
    await finalizeConsult(visit, banshali.id);
    expect((await apptOf(other.id)).status).toBe("scheduled");
    expect((await listed(patient, days.soon)).map((r) => r.id)).toEqual([other.id]);

    const lv = await (
      await api.post("/api/ghm-appointments/last-visit", { data: { patient_ids: [patient.id] } })
    ).json();
    expect(lv[patient.id]).toMatchObject({ date: days.today, nextDate: days.next });

    await loginAs(page, "admin");
    const rowOf = (p) => page.locator("tr", { hasText: p.file_no });
    const lookup = (p) => gotoReady(page, `/ghm?tab=lookup&q=${p.file_no}`, () => rowOf(p).first());
    await lookup(walkIn.patient);
    await expect(rowOf(walkIn.patient)).toHaveCount(1);
    await expect(rowOf(walkIn.patient)).toContainText("Next visit given:");
    await expect(rowOf(walkIn.patient)).not.toContainText("this booking is with");
    await page.screenshot({ path: "e2e/.artifacts/g43-walk-in.png" });

    const dayTab = `/ghm?tab=fu3&date=${days.soon}&calls=all`;
    await gotoReady(page, dayTab, () => rowOf(patient).first());
    await expect(rowOf(walkIn.patient)).toHaveCount(0);
    const noted = rowOf(patient).filter({ hasText: "this booking is with" });
    await expect(noted).toHaveCount(1);
    await expect(noted).toContainText("Next visit given:");
    await expect(noted).toContainText("Dr E2E Rahul");
    await noted.getByText("this booking is with").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "e2e/.artifacts/g43-other-doctor.png" });
  });

  test("6. a booking already on the new date is kept", async () => {
    const patient = await fresh();
    const booked = await book(patient, days.next);
    const visit = await floorVisit(patient);
    await plan(visit, days.next);
    await finalizeConsult(visit, banshali.id);
    expect((await apptOf(booked.id)).status).toBe("scheduled");
    expect((await listed(patient, days.next)).map((r) => r.id)).toEqual([booked.id]);
  });

  test("7. a date saved before the consultation is finalized changes nothing", async () => {
    const patient = await fresh();
    const old = await book(patient, days.soon);
    const visit = await floorVisit(patient);
    await saveCarePlan(visit, { nextVisitDate: days.next });
    expect((await apptOf(old.id)).status).toBe("scheduled");
    expect(await listed(patient, days.next)).toHaveLength(0);
  });

  test("8. a later change follows the new date and keeps plans made after the visit", async () => {
    const patient = await fresh();
    const moved = await book(patient, await notSunday(5));
    const visit = await floorVisit(patient);
    await plan(visit, days.soon);
    await query(`UPDATE appointments SET appointment_date = $2 WHERE id = $1`, [
      moved.id,
      days.soon,
    ]);
    await finalizeConsult(visit, banshali.id);
    expect((await apptOf(moved.id)).status).toBe("scheduled");

    const target = await notSunday(20);
    const patched = await api.patch(`/api/ghm-appointments/${moved.id}`, {
      data: { appointment_date: target },
    });
    expect(patched.status(), await patched.text()).toBe(200);
    await saveVisitDates(visit, { nextVisitDate: days.later });
    expect((await apptOf(moved.id)).status).toBe("scheduled");
    expect(await listed(patient, days.later)).toHaveLength(1);
    expect(await listed(patient, days.soon)).toHaveLength(0);

    await saveCarePlan(visit, { nextVisitDate: days.next });
    expect(await listed(patient, days.next)).toHaveLength(1);
    expect(await listed(patient, days.later)).toHaveLength(0);
  });

  test("9. a doctor's closed Sunday moves the follow-up to Monday", async () => {
    const { sunday } = await one(
      `SELECT (${IST} + 63 - EXTRACT(DOW FROM ${IST})::int)::text AS sunday`,
    );
    const monday = (await one(`SELECT ($1::date + 1)::text AS d`, [sunday])).d;
    const patient = await fresh();
    const visit = await floorVisit(patient, { doctor: rahul });
    await plan(visit, sunday);
    await finalizeConsult(visit, rahul.id);
    expect(await listed(patient, sunday)).toHaveLength(0);
    expect(await listed(patient, monday)).toHaveLength(1);
  });

  test("10. two doctors on one visit each keep their own date", async () => {
    const patient = await fresh();
    const chief = await book(patient, days.today, { status: "checkedin" });
    const sd = await book(patient, days.today, { status: "checkedin", doctor: rahul });
    const visit = await floorVisit(patient, { appointment: sd.id, doctor: rahul });
    await query(`DELETE FROM giniflow_visit_consults WHERE visit_id = $1`, [visit]);
    for (const [side, doctor, appointment, date] of [
      ["chief", banshali, chief, days.next],
      ["sd", rahul, sd, days.later],
    ]) {
      const { id: consultation } = await insertRow("consultations", {
        patient_id: patient.id,
        visit_date: days.today,
        visit_type: "OPD",
        con_doctor_id: doctor.id,
        status: "completed",
      });
      const { id: consult } = await insertRow("giniflow_visit_consults", {
        visit_id: visit,
        side,
        doctor_id: doctor.id,
        appointment_id: appointment.id,
        status: "done",
        consultation_id: consultation,
        finalized_source: "scribe",
        finalized_at: new Date(),
      });
      await insertRow("giniflow_care_plans", {
        visit_id: visit,
        consult_id: consult,
        next_visit_date: date,
      });
    }
    const { followLatestPlan } = await import("../../server/services/giniflow/ghmFollowUp.js");
    const { withTransaction } = await import("../helpers/db.mjs");
    for (const side of ["chief", "sd"])
      await withTransaction((client) => followLatestPlan(client, visit, side));
    expect((await listed(patient, days.next)).map((r) => r.id)).toEqual([chief.id]);
    expect((await listed(patient, days.later)).map((r) => r.id)).toEqual([sd.id]);
  });

  test("11. the backfill writes nothing on a dry run and nothing twice", async () => {
    const patient = await fresh();
    const old = await book(patient, days.soon);
    const visit = await floorVisit(patient);
    await finalizeConsult(visit, banshali.id);
    await plan(visit, days.next);
    const run = (...args) =>
      execFileSync(
        process.execPath,
        [path.join(repoRoot, "server/scripts/backfill-ghm-latest-follow-up.mjs"), ...args],
        { env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL }, encoding: "utf8" },
      );
    expect(run()).toContain(`booking #${old.id} on ${days.soon} replaced by ${days.next}`);
    expect((await apptOf(old.id)).status).toBe("scheduled");
    expect(await listed(patient, days.next)).toHaveLength(0);
    run("--apply");
    expect((await apptOf(old.id)).status).toBe("cancelled");
    expect(await listed(patient, days.next)).toHaveLength(1);
    expect(run("--apply")).toContain(
      "0 walk-in row(s) added, 0 follow-up date(s) saved, 0 older booking(s) cancelled, 0 older preferred date(s) cleared",
    );
  });
});
