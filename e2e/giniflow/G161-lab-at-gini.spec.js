import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
let made;

const labRow = async () =>
  (
    await query(
      `SELECT lab_at_gini, lab_test_date::text AS lab_test_date
         FROM giniflow_care_plans WHERE visit_id = $1`,
      [made.visit],
    )
  ).rows[0];

const plusDays = (n) => {
  const d = new Date(Date.now() + 330 * 60000);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const carePlan = (extra) => ({ treatment: "G161", goals: [], ...extra });

test.describe.serial("G161 lab tests at Gini on the follow-up", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "LabAtGini", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_vitals' WHERE id = $1`, [
      made.visit,
    ]);
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const rx = await import("../../server/services/giniflow/prescription.js");
    await rx.addItem(
      made.visit,
      {
        medicineName: "G161 Glycomet",
        pharmacyMatch: "G161 Glycomet",
        dose: "500 mg",
        frequency: "BD",
        changeType: "new",
        proposedBy: CONSULTANTS.banshali.id,
      },
      db,
    );
  });

  test.afterAll(async () => {
    if (made) {
      await query(`DELETE FROM giniflow_care_plans WHERE visit_id = $1`, [made.visit]);
      await query(`DELETE FROM documents WHERE patient_id = $1`, [made.patient]).catch(() => {});
      await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM consultations WHERE patient_id = $1`, [made.patient]);
    }
    await tearDown(ids);
  });

  test("1. an untouched lab question counts as No and raises nothing at finalize", async () => {
    const { finalizePreview } = await import("../../server/services/giniflow/finalize.js");
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const preview = await finalizePreview(made.visit, db);
    expect(preview.labAtGini).toBeNull();
    expect(preview.labPlanProblem).toBeNull();
  });

  test("2. Yes without a date saves but still blocks Finalize", async () => {
    const doctor = await apiAs("banshali");
    const saved = await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({ labAtGini: true, labTestDate: null }),
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    expect(await labRow()).toEqual({ lab_at_gini: true, lab_test_date: null });

    const res = await doctor.post(`/api/giniflow/stations/doctor/${made.visit}/finalize`, {
      data: { confirm: true },
    });
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toMatch(/lab test date/i);
    await doctor.dispose();
  });

  test("3. No clears the date, a later save without the field keeps the answer", async () => {
    const doctor = await apiAs("banshali");
    await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({ labAtGini: true, labTestDate: plusDays(10) }),
    });
    expect(await labRow()).toEqual({ lab_at_gini: true, lab_test_date: plusDays(10) });

    await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({ labAtGini: false, labTestDate: plusDays(10) }),
    });
    expect(await labRow()).toEqual({ lab_at_gini: false, lab_test_date: null });

    await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({}),
    });
    expect(await labRow()).toEqual({ lab_at_gini: false, lab_test_date: null });
    await doctor.dispose();
  });

  test("4. Yes with a date finalizes and the date reaches the prescription", async () => {
    const doctor = await apiAs("banshali");
    const date = plusDays(12);
    await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({ labAtGini: true, labTestDate: date }),
    });
    const res = await doctor.post(`/api/giniflow/stations/doctor/${made.visit}/finalize`, {
      data: { confirm: true },
    });
    expect(res.status(), await res.text()).toBe(200);

    const { appointmentNextVisit } =
      await import("../../server/services/giniflow/visitNextVisit.js");
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const { rows } = await query(`SELECT appointment_id FROM giniflow_visits WHERE id = $1`, [
      made.visit,
    ]);
    const next = await appointmentNextVisit(rows[0].appointment_id, db);
    expect(next.labAtGini).toBe(true);
    expect(next.labTestDate).toBe(date);

    const { buildPrescriptionHtml } =
      await import("../../server/templates/prescriptionTemplate.js");
    const html = await buildPrescriptionHtml({
      patient: { name: "G161" },
      labPlan: { labAtGini: next.labAtGini, labTestDate: next.labTestDate },
    });
    const [y, m, d] = date.split("-");
    expect(html).toContain(`<b>Lab tests at Gini:</b> on ${d}-${m}-${y}`);
    await doctor.dispose();
  });

  test("5. the visit follow-up PATCH defaults to No, needs a date for Yes and keeps other follow-up fields", async () => {
    await query(
      `INSERT INTO consultations (patient_id, visit_date, con_data)
       VALUES ($1, CURRENT_DATE, $2::jsonb)`,
      [made.patient, JSON.stringify({ follow_up: { tests_to_bring: ["HbA1c"] } })],
    );
    const api = await apiAs("admin");
    const noDate = await api.patch(`/api/visit/${made.patient}/followup`, {
      data: { date: plusDays(30), labAtGini: true },
    });
    expect(noDate.status()).toBe(400);

    const defaultNo = await api.patch(`/api/visit/${made.patient}/followup`, {
      data: { date: plusDays(30) },
    });
    expect(defaultNo.ok(), await defaultNo.text()).toBeTruthy();
    expect((await defaultNo.json()).con_data.follow_up.lab_at_gini).toBe(false);

    const ok = await api.patch(`/api/visit/${made.patient}/followup`, {
      data: { date: plusDays(30), labAtGini: true, labTestDate: plusDays(25) },
    });
    expect(ok.ok(), await ok.text()).toBeTruthy();
    const { rows } = await query(
      `SELECT con_data->'follow_up' AS fu FROM consultations
        WHERE patient_id = $1 ORDER BY visit_date DESC, created_at DESC LIMIT 1`,
      [made.patient],
    );
    expect(rows[0].fu).toMatchObject({
      date: plusDays(30),
      lab_at_gini: true,
      tests_due_date: plusDays(25),
      tests_to_bring: ["HbA1c"],
    });
    await api.dispose();
  });

  test("6. Yes defaults the lab date to a week before the next visit, never a Sunday", async () => {
    const { defaultLabDate } = await import("../../shared/followUp.js");
    expect(defaultLabDate("2027-01-20", "2026-12-09")).toBe("2027-01-13");
    expect(defaultLabDate("2027-01-24", "2026-12-09")).toBe("2027-01-16");
    expect(defaultLabDate("2026-12-12", "2026-12-09")).toBe("2026-12-09");
    expect(defaultLabDate("2026-12-19", "2026-12-13")).toBe("2026-12-14");
    expect(defaultLabDate("", "2026-12-09")).toBe("");
  });
});
