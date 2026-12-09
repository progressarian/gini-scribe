import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const METFORMIN = "G139 Metformin";
const TELMA = "G139 Telma";
let ids;
let made;

const base = () => `/api/giniflow/stations/doctor/${made.visit}`;
const url = () => `/giniflow/station/doctor/${made.visit}`;
const med = async (name) =>
  (
    await query(
      `SELECT dose, instructions, when_to_take::text AS when_to_take, is_active FROM medications
        WHERE patient_id = $1 AND name = $2 ORDER BY is_active DESC, id DESC LIMIT 1`,
      [made.patient, name],
    )
  ).rows[0];

test.describe.serial("G139 the consultant edits medicines straight after finalizing", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Stay", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO medications (patient_id, name, dose, frequency, instructions, when_to_take,
                                is_active, change_type)
       VALUES ($1, $2, '500 mg', 'BD', 'Old instruction', '{With milk}', true, 'continued')`,
      [made.patient, METFORMIN],
    );
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const rx = await import("../../server/services/giniflow/prescription.js");
    const { saveCarePlan } = await import("../../server/services/giniflow/doctorStation.js");
    await rx.seedDraftFromRegimen(made.visit, db);
    await rx.addItem(
      made.visit,
      {
        medicineName: TELMA,
        pharmacyMatch: TELMA,
        dose: "40 mg",
        frequency: "OD",
        changeType: "new",
      },
      db,
    );
    await saveCarePlan(made.visit, { nextVisitInterval: "1 month" }, null, db);
    await query(
      `UPDATE giniflow_care_plans SET next_visit_date = $2::date + 30 WHERE visit_id = $1`,
      [made.visit, ids.day],
    );
  });

  test.afterAll(async () => {
    if (made) {
      await query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1`, [made.visit]);
      await query(`DELETE FROM documents WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM consultations WHERE patient_id = $1`, [made.patient]);
    }
    await tearDown(ids);
  });

  test("1. on screen: finalizing stays on the patient with Edit medicines at the top", async ({
    page,
  }) => {
    await loginAs(page, "banshali");
    const open = () => page.getByRole("button", { name: "Finalize →" });
    await gotoReady(page, url(), open);
    await open().click();
    await page.getByRole("button", { name: "Yes — finalize" }).click();

    const bar = page.getByRole("region", { name: "Finalized prescription" });
    await expect(bar).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/giniflow/station/doctor/${made.visit}$`));
    await expect(bar.getByRole("button", { name: "✎ Edit medicines" })).toBeInViewport();
    await expect(page.locator("#s-rx")).toContainText("Medicines on the patient's chart");
    await expect(page.locator("#s-rx")).toContainText(TELMA);
    await page.locator("#s-certificate").scrollIntoViewIfNeeded();
    await expect(bar.getByRole("button", { name: "✎ Edit medicines" })).toBeInViewport();
  });

  test("2. on screen: edit, save, and the new prescription opens for printing", async ({
    page,
  }) => {
    await page.route("**/api/giniflow/stations/rx/*/print*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/pdf",
        body: "%PDF-1.4\n%%EOF",
      }),
    );
    await loginAs(page, "banshali");
    const edit = () => page.getByRole("button", { name: "✎ Edit medicines" });
    await gotoReady(page, url(), edit);
    await edit().click();
    await expect(page.getByText("✎ Editing after finalize")).toBeInViewport();
    await expect(
      page.locator("#s-rx").getByRole("button", { name: "+ Add medicine" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Save changes →" }).click();
    await page
      .getByRole("alertdialog", { name: "Save prescription changes" })
      .getByRole("button", { name: "Save changes" })
      .click();
    await expect(page.locator(".pdf-modal")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/giniflow/station/doctor/${made.visit}$`));
  });

  test("3. a cleared instruction stays cleared, and the old copy is never printed", async () => {
    await query(
      `INSERT INTO documents (patient_id, consultation_id, doc_type, title, file_name,
                              storage_path, source, created_at)
       SELECT $1, m.consultation_id, 'prescription', 'Old copy', 'old.pdf', 'patients/old.pdf',
              'visit', NOW() - interval '1 hour'
         FROM medications m WHERE m.patient_id = $1 AND m.name = $2 AND m.is_active`,
      [made.patient, TELMA],
    );
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const rx = await import("../../server/services/giniflow/prescription.js");
    const doctor = await apiAs("banshali");
    expect((await doctor.post(`${base()}/edit`)).status()).toBe(200);
    const { rows } = await query(
      `SELECT id FROM giniflow_rx_items WHERE visit_id = $1 AND medicine_name = $2`,
      [made.visit, METFORMIN],
    );
    await rx.removeItem(rows[0].id, db);
    await rx.addItem(
      made.visit,
      {
        medicineName: METFORMIN,
        pharmacyMatch: METFORMIN,
        dose: "850 mg",
        frequency: "OD",
        changeType: "changed",
      },
      db,
    );
    const saved = await doctor.post(`${base()}/edit/save`, { data: {} });
    expect(saved.status(), await saved.text()).toBe(200);
    expect(await med(METFORMIN)).toMatchObject({
      dose: "850 mg",
      instructions: null,
      when_to_take: '{"With milk"}',
      is_active: true,
    });
    const print = await doctor.get(`/api/giniflow/stations/rx/${made.visit}/print`);
    expect(print.status()).toBe(409);
    expect((await print.json()).reason).toBe("stale");
  });

  test("4. an earlier prescription is found by search, only by the doctor who saw the patient", async ({
    page,
  }) => {
    await query(`UPDATE giniflow_visits SET visit_date = visit_date - 1 WHERE id = $1`, [
      made.visit,
    ]);
    const search = async (role, q = tag) => {
      const api = await apiAs(role);
      return api.get(`/api/giniflow/stations/doctor/past-prescriptions?q=${encodeURIComponent(q)}`);
    };
    const found = async (role) =>
      (await (await search(role)).json()).patients.map((p) => p.visitId);

    expect(await found("banshali")).toEqual([made.visit]);
    expect(await found("admin")).toEqual([made.visit]);
    expect(await found("rahul")).toEqual([]);
    expect((await search("banshali", "a")).status()).toBe(400);
    expect((await search("reception")).status()).toBe(403);
    expect((await (await search("banshali", "%%")).json()).patients).toEqual([]);

    await query(`UPDATE patients SET is_blocked = true WHERE id = $1`, [made.patient]);
    expect(await found("banshali")).toEqual([]);
    await query(`UPDATE patients SET is_blocked = false WHERE id = $1`, [made.patient]);

    await loginAs(page, "banshali");
    const box = () => page.getByRole("searchbox", { name: "Search today's patients" });
    await gotoReady(page, "/giniflow/station/doctor", box);
    await box().fill(`Stay ${tag}`);
    const results = page.getByRole("region", { name: /Earlier prescriptions/ });
    await results.getByRole("link", { name: new RegExp(`P4 Stay ${tag}`) }).click();
    await expect(page).toHaveURL(new RegExp(`/giniflow/station/doctor/${made.visit}$`));
    await expect(page.getByRole("region", { name: "Finalized prescription" })).toContainText(
      "Only today's consultations can be edited",
    );
  });
});
