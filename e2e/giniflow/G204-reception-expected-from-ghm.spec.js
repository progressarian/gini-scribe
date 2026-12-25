import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { syncAppointmentsToFlow } =
  await import("../../server/services/giniflow/appointmentSync.js");
const { getArrivals, openExpected, searchWalkInPatients, markArrived, markNoShow, undoArrival } =
  await import("../../server/services/giniflow/receptionStation.js");

const db = getPool();
const patients = [];
let admin;
let day;
let lastWeek;
let nextWeek;

const freshPatient = async () => {
  const patient = await buildPatient();
  patients.push(patient);
  return patient;
};

const book = (patient, over = {}) => {
  const row = {
    date: day,
    slot: "10 AM to 11 AM",
    status: "scheduled",
    booking: "booked",
    preferredDate: null,
    preferredSlot: null,
    ...over,
  };
  return one(
    `INSERT INTO appointments
       (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
        status, visit_type, booking_status, preferred_date, preferred_time_slot)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, 'Follow-Up', $9, $10::date, $11)
     RETURNING id`,
    [
      patient.id,
      patient.file_no,
      patient.name,
      patient.phone,
      CONSULTANTS.banshali.name,
      row.date,
      row.slot,
      row.status,
      row.booking,
      row.preferredDate,
      row.preferredSlot,
    ],
  );
};

const sync = () => syncAppointmentsToFlow({ date: day, db, reuseRecent: false });
const visitOf = (patient) =>
  one(
    `SELECT id, current_status, appointment_id, to_char(appointment_time, 'HH24:MI') AS time
       FROM giniflow_visits WHERE patient_id = $1 AND visit_date = $2::date`,
    [patient.id, day],
  );
const expectedRow = async (patient) =>
  (await getArrivals(day, "", new Date(), db)).expected.find((a) => a.patientId === patient.id);
const onPage = async (patient) => {
  const list = await getArrivals(day, "", new Date(), db);
  return [...list.expected, ...list.onFloor, ...list.notComing].some(
    (a) => a.patientId === patient.id,
  );
};
const expectedIds = async () =>
  (await getArrivals(day, "", new Date(), db)).expected.map((a) => a.patientId);

test.describe.serial("G204 reception Expected follows the GHM Confirmed list", () => {
  test.beforeAll(async () => {
    admin = await apiAs("admin");
    const dates = await one(
      `SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS today,
              ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 7)::text AS week_ago,
              skip_sunday((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 7)::text AS next_week`,
    );
    day = dates.today;
    lastWeek = dates.week_ago;
    nextWeek = dates.next_week;
  });

  test.afterAll(async () => {
    const ids = patients.map((p) => p.id);
    await query(
      `DELETE FROM bill_lines WHERE bill_id IN (SELECT id FROM bills WHERE patient_id = ANY($1))`,
      [ids],
    );
    await query(`DELETE FROM bills WHERE patient_id = ANY($1)`, [ids]);
    await query(
      `DELETE FROM giniflow_visit_events WHERE visit_id IN
         (SELECT id FROM giniflow_visits WHERE patient_id = ANY($1))`,
      [ids],
    );
    await query(`DELETE FROM giniflow_visits WHERE patient_id = ANY($1)`, [ids]);
    await query(
      `DELETE FROM appointment_change_log WHERE appointment_id IN
         (SELECT id FROM appointments WHERE patient_id = ANY($1))`,
      [ids],
    );
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [ids]);
    await admin.dispose();
  });

  test("1. the list matches the GHM pill and creates no visit", async () => {
    const confirmed = await freshPatient();
    const unmarked = await freshPatient();
    const noSlot = await freshPatient();
    const cancelled = await freshPatient();
    await book(confirmed);
    await book(unmarked, { booking: null });
    await book(noSlot, { slot: null });
    await book(cancelled, { booking: "cancelled" });
    await sync();
    for (const patient of [confirmed, unmarked, noSlot, cancelled])
      expect(await visitOf(patient)).toBeFalsy();

    const res = await admin.get("/api/ghm-appointments", {
      params: { date: day, bucket: "coming_today", export: "1" },
    });
    expect(res.ok()).toBeTruthy();
    const mine = new Set(patients.map((p) => p.id));
    const onSheet = (await res.json()).data.map((r) => r.patient_id).filter((id) => mine.has(id));
    const atDesk = (await expectedIds()).filter((id) => mine.has(id));
    expect(atDesk.sort()).toEqual(onSheet.sort());
    expect(atDesk).toEqual([confirmed.id]);
  });

  test("2. marking a booking confirmed adds the patient; unmarking hides them", async () => {
    const patient = await freshPatient();
    const { id } = await book(patient, { booking: null });
    await sync();
    expect(await expectedIds()).not.toContain(patient.id);

    const mark = (booking_status) =>
      admin.patch(`/api/ghm-appointments/${id}`, { data: { booking_status } });
    expect((await mark("booked")).ok()).toBeTruthy();
    await sync();
    expect(await expectedIds()).toContain(patient.id);

    expect((await mark("not_connected")).ok()).toBeTruthy();
    expect(await expectedIds()).not.toContain(patient.id);
  });

  test("3. a hidden patient who turns up can still be checked in as a walk-in", async () => {
    const patient = await freshPatient();
    const { id } = await book(patient, { booking: null });
    await query(
      `INSERT INTO giniflow_visits (patient_id, visit_date, appointment_id, current_status)
       VALUES ($1, $2::date, $3, 'booked')`,
      [patient.id, day, id],
    );
    expect(await expectedIds()).not.toContain(patient.id);
    const [found] = await searchWalkInPatients(day, patient.file_no, "reception", db);
    expect(found).toMatchObject({ patientId: patient.id, status: null, visitId: null });
  });

  test("4. a changed slot moves the time on the list at once", async () => {
    const patient = await freshPatient();
    const { id } = await book(patient);
    expect(await expectedRow(patient)).toMatchObject({ slot: "10:00", visitId: null });
    const res = await admin.patch(`/api/ghm-appointments/${id}`, {
      data: { time_slot: "3 PM to 3:30 PM" },
    });
    expect(res.ok()).toBeTruthy();
    expect(await expectedRow(patient)).toMatchObject({ slot: "15:00", visitId: null });
  });

  test("5. a cancelled or rescheduled booking leaves the page, with or without a visit", async () => {
    for (const opened of [false, true])
      for (const change of [
        { booking_status: "cancelled" },
        { status: "cancelled" },
        { preferred_date: nextWeek },
      ]) {
        const patient = await freshPatient();
        const { id } = await book(patient);
        if (opened) await openExpected(id, db);
        expect(await expectedIds()).toContain(patient.id);
        const res = await admin.patch(`/api/ghm-appointments/${id}`, { data: change });
        expect(res.ok()).toBeTruthy();
        expect(await onPage(patient)).toBe(false);
        await sync();
        expect(await onPage(patient)).toBe(false);
        await expect(openExpected(id, db)).rejects.toMatchObject({ status: 409 });
      }
  });

  test("5b. a booking cancelled and confirmed again comes back, once", async () => {
    const patient = await freshPatient();
    const { id } = await book(patient);
    await openExpected(id, db);
    await query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [id]);
    await sync();
    expect((await visitOf(patient)).current_status).toBe("cancelled");
    await query(`UPDATE appointments SET status = 'scheduled' WHERE id = $1`, [id]);
    await sync();
    await sync();
    expect((await visitOf(patient)).current_status).toBe("booked");
    expect(await expectedIds()).toContain(patient.id);
    const { n } = await one(
      `SELECT count(*)::int AS n FROM giniflow_visit_events e JOIN giniflow_visits v ON v.id = e.visit_id
        WHERE v.patient_id = $1 AND e.status = 'booked'`,
      [patient.id],
    );
    expect(n).toBe(1);
  });

  test("6. a follow-up confirmed for today on an older visit's row is expected, not a walk-in", async () => {
    const patient = await freshPatient();
    const { id } = await book(patient, { date: lastWeek, status: "completed" });
    await query(
      `UPDATE appointments SET booking_status = 'booked', preferred_date = $2::date,
              preferred_time_slot = '12 PM to 1 PM' WHERE id = $1`,
      [id, day],
    );
    expect(await expectedRow(patient)).toMatchObject({ slot: "12:00", walkIn: false });
    expect(await openExpected(id, db)).toMatchObject({ slot: "12:00", walkIn: false });
  });

  test("6b. opening a booking twice makes one visit, linked to it", async () => {
    const patient = await freshPatient();
    const { id } = await book(patient);
    const [first, second] = await Promise.all([openExpected(id, db), openExpected(id, db)]);
    expect(second.visitId).toBe(first.visitId);
    expect(await visitOf(patient)).toMatchObject({
      id: first.visitId,
      appointment_id: id,
      time: "10:00",
    });
    expect((await expectedIds()).filter((p) => p === patient.id)).toHaveLength(1);
  });

  test("7. patients already on the floor stay, whatever the booking says", async () => {
    const patient = await freshPatient();
    const { id } = await book(patient);
    await openExpected(id, db);
    const visit = await visitOf(patient);
    await markNoShow(visit.id, null, db);
    await query(
      `UPDATE appointments SET status = 'scheduled', booking_status = NULL WHERE id = $1`,
      [id],
    );
    await undoArrival(visit.id, null, db);
    expect(await expectedIds()).toContain(patient.id);
    await markArrived(visit.id, null, db);
    const { onFloor } = await getArrivals(day, "", new Date(), db);
    expect(onFloor.map((a) => a.patientId)).toContain(patient.id);
  });

  test("8. the reception screen lists the confirmed patient and not the unconfirmed one", async ({
    page,
  }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    const rows = page.locator(".ar-col").first().locator(".ar-row");
    await expect(rows.filter({ hasText: patients[0].name })).toHaveCount(1);
    await expect(rows.filter({ hasText: patients[1].name })).toHaveCount(0);
    expect(await visitOf(patients[0])).toBeFalsy();
    const opened = page.waitForResponse((r) => /reception\/expected\/\d+\/open$/.test(r.url()));
    await rows
      .filter({ hasText: patients[0].name })
      .getByRole("button", { name: "Arrived" })
      .click();
    const reply = await opened;
    expect(reply.status(), await reply.text()).toBe(200);
    await expect(page.getByRole("dialog", { name: "Check in" })).toBeVisible();
    expect(await visitOf(patients[0])).toMatchObject({ current_status: "booked" });
  });

  test("9. a finished patient moves from On the floor to Done, and the tiles count both", async ({
    page,
  }) => {
    const inside = await freshPatient();
    const finished = await freshPatient();
    for (const [patient, status] of [
      [inside, "checked_in"],
      [finished, "exited"],
    ])
      await query(
        `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
         VALUES ($1, $2::date, $3)`,
        [patient.id, day, status],
      );
    const { counts } = await getArrivals(day, "", new Date(), db);
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    const section = (title) => page.getByRole("region", { name: new RegExp(`^${title}`) });
    await expect(section("On the floor").getByText(inside.name)).toBeVisible();
    await expect(section("On the floor").getByText(finished.name)).toHaveCount(0);
    await expect(section("Done").getByText(finished.name)).toBeVisible();
    await expect(section("Done").getByText(inside.name)).toHaveCount(0);

    const tiles = page.getByRole("group", { name: "Filter arrivals by status" });
    await expect(tiles.getByRole("button", { name: /Done/ })).toContainText(
      String(counts.onFloorLeft),
    );
    await expect(tiles.getByRole("button", { name: /On the floor/ })).toContainText(
      String(counts.onFloor - counts.onFloorLeft),
    );
    await page.screenshot({ path: "e2e/.artifacts/G204-reception.png", fullPage: true });
    await tiles.getByRole("button", { name: /Done/ }).click();
    await expect(section("On the floor")).toHaveCount(0);
    await expect(section("Done").getByText(finished.name)).toBeVisible();
  });
});
