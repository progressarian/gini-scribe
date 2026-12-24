import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const sync = await import("../../server/services/cron/healthraySync.js");
const { vitalsAsBiomarkers } = await import("../../server/services/opdBiomarkers.js");

const tag = String(Date.now()).slice(-7);
let patient;
let api;

const appointment = async (daysAgo, values = {}) => {
  const { day } = await one(`SELECT (CURRENT_DATE - $1::int)::text AS day`, [daysAgo]);
  return insertRow("appointments", {
    patient_id: patient.id,
    file_no: patient.file_no,
    patient_name: patient.name,
    doctor_name: "Dr E2E Banshali",
    appointment_date: day,
    status: "completed",
    visit_type: "OPD",
    ...values,
  });
};

const reload = (id) => one(`SELECT * FROM appointments WHERE id = $1`, [id]);

test.describe.serial("HR-02 vitals reach biomarkers and finished visits get a consultation", () => {
  test.beforeAll(async () => {
    patient = await buildPatient();
    api = await apiAs("admin");
  });

  test.afterAll(async () => {
    await api.dispose();
    await query(`UPDATE appointments SET consultation_id = NULL WHERE patient_id = $1`, [
      patient.id,
    ]);
    for (const table of ["vitals", "diagnoses", "consultations", "appointments"]) {
      await query(`DELETE FROM ${table} WHERE patient_id = $1`, [patient.id]);
    }
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
  });

  test("1. only the numeric vitals the OPD row shows are copied", () => {
    expect(
      vitalsAsBiomarkers({ weight: "71.5", waist: "", bpSys: 130, bpDia: null, height: 170 }),
    ).toEqual({ weight: 71.5, bpSys: 130 });
    expect(vitalsAsBiomarkers(null)).toEqual({});
  });

  test("2. saving vitals fills biomarkers and keeps the other values", async () => {
    const visit = await appointment(40, {
      status: "scheduled",
      biomarkers: JSON.stringify({ hba1c: 7.1, waist: 90, weight: 80 }),
    });
    const res = await api.post(`/api/appointments/${visit.id}/vitals`, {
      data: { weight: "71.5", waist: "", bpSys: "130", bpDia: "84" },
    });
    expect(res.status(), await res.text()).toBe(200);
    expect((await reload(visit.id)).biomarkers).toEqual({
      hba1c: 7.1,
      waist: 90,
      weight: 71.5,
      bpSys: 130,
      bpDia: 84,
    });
  });

  test("3. the sweep gives a recent finished visit its consultation, once", async () => {
    const diagnoses = JSON.stringify([{ id: "dm2", name: "Type 2 Diabetes", status: "Active" }]);
    const recent = await appointment(1, {
      healthray_id: `9${tag}1`,
      healthray_diagnoses: diagnoses,
    });
    const old = await appointment(30, {
      healthray_id: `9${tag}2`,
      healthray_diagnoses: diagnoses,
    });

    const first = await sync.runStuckStatusRecovery(5);
    expect(first).toMatchObject({ total: 1, fixed: 1, errors: 0 });
    const done = await reload(recent.id);
    expect(done.consultation_id).toBeTruthy();
    expect(done.status).toBe("completed");
    expect((await reload(old.id)).consultation_id).toBeNull();

    const second = await sync.runStuckStatusRecovery(5);
    expect(second.total).toBe(0);
  });
});
