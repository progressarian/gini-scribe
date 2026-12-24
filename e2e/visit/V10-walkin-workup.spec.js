import { test, expect } from "@playwright/test";
import { query, one } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const rx = await import("../../server/services/prescriptionAutoSave.js");

const flagged = CONSULTANTS.banshali;
const unflagged = CONSULTANTS.rahul;
const patients = [];

const walkIn = async ({ doctor = flagged, type = "NEW_WALK", daysAgo = 0 } = {}) => {
  const patient = await buildPatient();
  patients.push(patient.id);
  const visit = await one(
    `INSERT INTO giniflow_visits (patient_id, visit_date, visit_type_id, assigned_doctor_id, current_status)
     VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date - $2::int, $3, $4, 'checked_in')
     RETURNING id`,
    [patient.id, daysAgo, type, doctor.id],
  );
  return { patient: patient.id, visit: visit.id };
};

const bookToday = async (patientId) =>
  (
    await one(
      `INSERT INTO appointments (patient_id, appointment_date, doctor_name, visit_type, status)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, $2, 'New Patient', 'checkedin')
       RETURNING id`,
      [patientId, flagged.name],
    )
  ).id;

test.describe.serial("V10 History & Examination for a walk-in with no appointment", () => {
  let api;
  const read = async (v, extra = "") =>
    (await api.get(`/api/visit/${v.patient}/workup?visit_id=${v.visit}${extra}`)).json();
  const save = (v, data) =>
    api.put(`/api/visit/${v.patient}/workup`, { data: { visit_id: v.visit, ...data } });

  test.beforeAll(async () => {
    await query(`UPDATE doctors SET new_patient_workup = (id = $1) WHERE id = ANY($2)`, [
      flagged.id,
      [flagged.id, unflagged.id],
    ]);
    api = await apiAs("banshali");
  });

  test.afterAll(async () => {
    await query(`DELETE FROM new_patient_workups WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM giniflow_visits WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [patients]);
    await query(`UPDATE doctors SET new_patient_workup = false WHERE id = $1`, [flagged.id]);
    await api?.dispose();
  });

  test("1. the form opens, saves and prints without an appointment", async () => {
    const v = await walkIn();
    expect(await read(v)).toMatchObject({ applies: true, editable: true, workup: null });
    expect((await save(v, { history: { complaints: "Thirst" } })).status()).toBe(200);
    expect((await read(v)).workup.history.complaints).toBe("Thirst");
    for (const opts of [{ visitId: v.visit }, {}]) {
      const out = await rx.withAppointmentRxContext(v.patient, null, {}, opts);
      expect(out.workup.history.complaints).toBe("Thirst");
    }
  });

  test("2. an appointment linked later keeps the same record", async () => {
    const v = await walkIn();
    const first = await (await save(v, { history: { complaints: "Thirst" } })).json();
    const appointment = await bookToday(v.patient);
    await query(`UPDATE giniflow_visits SET appointment_id = $2 WHERE id = $1`, [
      v.visit,
      appointment,
    ]);
    expect((await read(v, `&appointment_id=${appointment}`)).workup.history.complaints).toBe(
      "Thirst",
    );
    const byAppointment = await (
      await api.get(`/api/visit/${v.patient}/workup?appointment_id=${appointment}`)
    ).json();
    expect(byAppointment.workup.history.complaints).toBe("Thirst");

    const second = await save(v, {
      appointment_id: appointment,
      expected_updated_at: first.workup.version,
      history: { complaints: "Thirst, weight loss" },
    });
    expect(second.status()).toBe(200);
    const { rows } = await query(
      `SELECT appointment_id, giniflow_visit_id, history FROM new_patient_workups WHERE patient_id = $1`,
      [v.patient],
    );
    expect(rows).toEqual([
      {
        appointment_id: appointment,
        giniflow_visit_id: v.visit,
        history: { complaints: "Thirst, weight loss" },
      },
    ]);
  });

  test("3. an unflagged doctor, a past visit and a returning patient are refused", async () => {
    const returning = await walkIn({ type: "FU_WALK" });
    await query(
      `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 30, 'exited')`,
      [returning.patient],
    );
    const cases = [
      [await walkIn({ doctor: unflagged }), "doesn't use"],
      [await walkIn({ daysAgo: 1 }), "day of the visit"],
      [returning, "first visit"],
    ];
    for (const [v, reason] of cases) {
      const res = await save(v, { history: { complaints: "x" } });
      expect(res.status()).toBe(409);
      expect((await res.json()).error).toContain(reason);
    }
  });

  test("4. another patient's visit, and no visit at all, are refused", async () => {
    const a = await walkIn();
    const b = await walkIn();
    expect((await save({ patient: a.patient, visit: b.visit }, {})).status()).toBe(404);
    const none = await api.put(`/api/visit/${a.patient}/workup`, { data: { history: {} } });
    expect(none.status()).toBe(400);
  });

  test("5. a stale save is refused", async () => {
    const v = await walkIn();
    await save(v, { history: { complaints: "One" } });
    const stale = await save(v, { history: { complaints: "Two" } });
    expect(stale.status()).toBe(409);
    expect((await stale.json()).code).toBe("workup_stale");
  });
});
