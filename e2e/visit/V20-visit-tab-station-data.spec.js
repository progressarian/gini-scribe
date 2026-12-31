import { test, expect } from "@playwright/test";
import { query, registerEnumArrayParsers } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

const tag = newTag();
const made = {};
let ids;

const chartMedicine = async (patientId, name, extra = {}) =>
  (
    await query(
      `INSERT INTO medications (patient_id, name, dose, frequency, timing, when_to_take,
                                external_doctor, is_active)
       VALUES ($1, $2, $3, $4, $5, $6::when_to_take_pill[], $7, true) RETURNING id`,
      [
        patientId,
        `${name} ${tag}`,
        extra.dose ?? "1 tab",
        extra.frequency ?? "OD",
        extra.timing ?? null,
        extra.when ? [extra.when] : null,
        extra.external ?? null,
      ],
    )
  ).rows[0].id;

const draftMedicine = (visitId, name, changeType, extra = {}) =>
  query(
    `INSERT INTO giniflow_rx_items (visit_id, medicine_name, dose, frequency, timing_categories,
                                    change_type, source_medication_id, approval_status, stop_reason,
                                    sort_order)
     VALUES ($1, $2, $3, 'OD', $4, $5, $6, $7, $8, $9)`,
    [
      visitId,
      `${name} ${tag}`,
      extra.dose ?? "1 tab",
      ["after_breakfast"],
      changeType,
      extra.source ?? null,
      extra.approval ?? null,
      extra.reason ?? null,
      extra.order ?? 1,
    ],
  );

async function call(method, url, data) {
  const api = await apiAs("admin");
  const response = await api[method](url, data ? { data } : undefined);
  const result = { status: response.status(), body: await response.json() };
  await api.dispose();
  return result;
}

const visitUrl = (who, path = "") =>
  `/api/visit/${who.patient}${path}?appointment_id=${who.appointment}`;

const openVisit = async (page, who) => {
  await loginAs(page, "admin");
  const medicines = page.getByRole("region", { name: "Prescription" });
  await gotoReady(
    page,
    `/visit?patient=${who.patient}&appt=${who.appointment}&tab=visit`,
    () => medicines,
    { timeout: 30000 },
  );
  return medicines;
};

const dayFromNow = (days) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(Date.now() + days * 86400000),
  );

test.describe.serial("V20 the Visit tab shows what the MO station holds", () => {
  test.beforeAll(async () => {
    await registerEnumArrayParsers();
    ids = await setUp(tag);
    made.draft = await extraVisit(ids, "VisitDraft", { healthray: false });
    made.chart = await extraVisit(ids, "VisitChart", { healthray: false });
    const { patient, visit } = made.draft;
    const kept = await chartMedicine(patient, "Kept", { dose: "5 mg" });
    const ended = await chartMedicine(patient, "Ended");
    await chartMedicine(patient, "Outside", { external: "Dr Cardio" });
    await draftMedicine(visit, "Kept", "changed", { dose: "10 mg", source: kept, order: 1 });
    await draftMedicine(visit, "Fresh", "new", { order: 2 });
    await draftMedicine(visit, "Asked", "new", { approval: "pending", order: 3 });
    await draftMedicine(visit, "Ended", "stopped", { source: ended, reason: "Rash", order: 4 });
    await chartMedicine(made.chart.patient, "Sipped", { timing: "6 AM with a sip of water" });
    await query(
      `INSERT INTO diagnoses (patient_id, diagnosis_id, label, status, is_active)
       VALUES ($1, 'v20_dx', $2, 'Present', true)`,
      [patient, `Diabetes ${tag}`],
    );
    await query(
      `INSERT INTO lab_results (patient_id, test_name, canonical_name, result, unit, test_date)
       SELECT $1, 'HbA1c', 'HbA1c', v.result, '%', CURRENT_DATE - v.ago
         FROM (VALUES (9.1, 200), (7.4, 100), (8.2, 10)) v(result, ago)`,
      [patient],
    );
  });

  test.afterAll(async () => {
    const patients = [made.draft?.patient, made.chart?.patient].filter(Boolean);
    const visits = [made.draft?.visit, made.chart?.visit].filter(Boolean);
    await query(`DELETE FROM giniflow_rx_items WHERE visit_id = ANY($1::uuid[])`, [visits]);
    await query(`DELETE FROM giniflow_care_plans WHERE visit_id = ANY($1::uuid[])`, [visits]);
    await query(`DELETE FROM patient_follow_up_notes WHERE patient_id = ANY($1::int[])`, [
      patients,
    ]);
    for (const table of ["medications", "diagnoses", "lab_results"])
      await query(`DELETE FROM ${table} WHERE patient_id = ANY($1::int[])`, [patients]);
    await tearDown(ids);
  });

  test("1. the page and the MO station get the same prescription", async () => {
    const page = await call("get", visitUrl(made.draft, "/prescription"));
    const station = await call("get", `/api/giniflow/stations/mo/${made.draft.visit}/prescription`);
    expect(page.status).toBe(200);
    expect(page.body).toEqual(station.body);
    expect(page.body.items).toHaveLength(4);
  });

  test("2. another patient's appointment is refused", async () => {
    const url = `/api/visit/${made.draft.patient}/prescription?appointment_id=${made.chart.appointment}`;
    expect((await call("get", url)).status).toBe(404);
  });

  test("3. next visit, lab plan and follow-up note save to the station's tables", async () => {
    const date = dayFromNow(15);
    const labDate = dayFromNow(12);
    const appointment_id = made.draft.appointment;
    const saved = await call("patch", `/api/visit/${made.draft.patient}/followup`, {
      date,
      labAtGini: true,
      labTestDate: labDate,
      appointment_id,
    });
    expect(saved.status).toBe(200);
    const note = await call("patch", `/api/visit/${made.draft.patient}/follow-up-with`, {
      text: "Come fasting",
      appointment_id,
    });
    expect(note.status).toBe(200);

    const { rows } = await query(
      `SELECT cp.next_visit_date::text AS next, cp.lab_test_date::text AS lab, n.note
         FROM giniflow_care_plans cp
         JOIN giniflow_visits v ON v.id = cp.visit_id
         JOIN patient_follow_up_notes n ON n.patient_id = v.patient_id
        WHERE v.id = $1`,
      [made.draft.visit],
    );
    expect(rows[0]).toEqual({
      next: saved.body.follow_up.date,
      lab: labDate,
      note: "Come fasting",
    });
    const { body } = await call("get", visitUrl(made.draft));
    expect(body.floor_plan.follow_up.date).toBe(rows[0].next);
    expect(body.floor_plan.follow_up_with).toBe("Come fasting");

    await call("patch", `/api/visit/${made.draft.patient}/follow-up-with`, {
      text: "",
      appointment_id,
    });
    expect((await call("get", visitUrl(made.draft))).body.floor_plan.follow_up_with).toBe("");
  });

  test("4. medicines read like the MO table: no categories, no edit buttons", async ({ page }) => {
    const medicines = await openVisit(page, made.draft);
    const row = (name) => medicines.locator(".rx-row").filter({ hasText: `${name} ${tag}` });
    await expect(row("Kept")).toContainText("10 mg OD");
    await expect(row("Kept").getByText("Changed", { exact: true })).toBeVisible();
    await expect(row("Fresh")).toContainText("Added this visit");
    await expect(row("Asked")).toContainText("Proposed by");
    await expect(row("Ended")).toContainText("Rash");
    await expect(row("Outside")).toContainText("Dr Cardio");
    await expect(medicines.getByRole("button")).toHaveCount(0);
    await expect(page.locator(".med-group-header")).toHaveCount(0);
    const regimen = page.getByText("Current Regimen").locator("..");
    await expect(regimen).toContainText(`Fresh ${tag}`);
    await expect(regimen).not.toContainText(`Ended ${tag}`);
    const sidebar = page.locator(".smed-nm");
    await expect(sidebar.filter({ hasText: `Fresh ${tag}` })).toHaveCount(1);
    await expect(sidebar.filter({ hasText: `Asked ${tag}` })).toHaveCount(0);
    await expect(sidebar.filter({ hasText: `Ended ${tag}` })).toHaveCount(0);
  });

  test("5. diagnoses use the MO text box and the graph lines are curved", async ({ page }) => {
    const medicines = await openVisit(page, made.draft);
    const box = page.getByRole("textbox", { name: "Diagnoses", exact: true });
    await expect(box).toHaveValue(new RegExp(`Diabetes ${tag}`));
    await expect(box).not.toBeEditable();
    await expect(page.locator('#biomarkers path[d*="C"][fill="none"]').first()).toBeAttached();
    if (process.env.E2E_SHOTS) {
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/visit-graph.png` });
      await medicines.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/visit-medicines.png` });
    }
  });

  test("6. with no open prescription the chart's medicines are listed", async ({ page }) => {
    const medicines = await openVisit(page, made.chart);
    await expect(medicines.getByText("1 medicine", { exact: true })).toBeVisible();
    await expect(medicines.locator(".rx-row")).toContainText("6 AM with a sip of water");
  });
});
