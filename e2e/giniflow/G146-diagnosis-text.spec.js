import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { openFreshCopy, readMigration, lockdownOf } from "../helpers/migration.mjs";
import { buildPrescriptionHtml } from "../../server/templates/prescriptionTemplate.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const TABLE = "patient_diagnosis_text_versions";
const WRITTEN = "TYPE 2 DIABETES\n  - on insulin since 2020\n\nCAD (stent to LAD)";
const tag = newTag();
const name = `P4 DxText ${tag}`;
let ids;
let made;

const url = () => `/api/patients/${made.patient}/diagnosis-text`;
const active = async () =>
  (
    await query(
      `SELECT label, status FROM diagnoses WHERE patient_id = $1 AND is_active ORDER BY id`,
      [made.patient],
    )
  ).rows;
const labels = async () => (await active()).map((row) => row.label);

test.describe.serial("G146 diagnoses are written as text and print as written", () => {
  const box = (page) => page.getByRole("textbox", { name: "Diagnoses" });
  const bar = (page) => page.locator(".mo-actions");

  const openStation = async (page) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () => page.getByText(name).first());
    await page.getByText(name).first().click();
  };

  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "DxText", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NOW() - interval '5 minutes')`,
      [made.visit],
    );
    await query(
      `INSERT INTO diagnoses (patient_id, diagnosis_id, label, status)
       VALUES ($1, 'type_2_diabetes', 'TYPE 2 DIABETES', 'Controlled'),
              ($1, 'neuropathy', 'NEUROPATHY', 'Present'),
              ($1, 'nephropathy', 'NEPHROPATHY', 'Absent')`,
      [made.patient],
    );
  });

  test.afterAll(async () => {
    await query(`DELETE FROM diagnosis_removal_history WHERE patient_id = $1`, [made.patient]);
    await query(`DELETE FROM diagnoses WHERE patient_id = $1`, [made.patient]);
    await tearDown(ids);
  });

  test("1. the box starts with the present diagnoses, one per line", async ({ page }) => {
    await openStation(page);
    await expect(box(page)).toHaveValue(/TYPE 2 DIABETES/);
    await expect(box(page)).toHaveValue(/NEUROPATHY/);
    await expect(box(page)).not.toHaveValue(/NEPHROPATHY/);
  });

  test("2. the typed format stays after Save and the list follows the lines", async ({ page }) => {
    await openStation(page);
    await box(page).fill(WRITTEN);
    await expect(page.getByText("Saving will remove from the diagnosis list")).toContainText(
      "NEUROPATHY",
    );
    await bar(page).getByRole("button", { name: "💾 Save" }).click();
    await expect(page.locator(".toast")).toContainText("Saved");
    await expect(box(page)).toHaveValue(WRITTEN);
    await page.reload();
    await expect(box(page)).toHaveValue(WRITTEN);

    expect(await active()).toEqual(
      expect.arrayContaining([
        { label: "TYPE 2 DIABETES", status: "Controlled" },
        { label: "on insulin since 2020", status: "Present" },
        { label: "CAD (stent to LAD)", status: "Present" },
      ]),
    );
    expect(await labels()).not.toContain("NEUROPATHY");
    const absent = await query(
      `SELECT is_active, status FROM diagnoses WHERE patient_id = $1 AND label = 'NEPHROPATHY'`,
      [made.patient],
    );
    expect(absent.rows[0]).toEqual({ is_active: true, status: "Absent" });
  });

  test("3. Preview saves what is still unsaved", async ({ page }) => {
    await openStation(page);
    await box(page).fill(`${WRITTEN}\nGout`);
    const preview = page.waitForResponse((r) => r.url().includes("prescription-preview.pdf"));
    await bar(page).getByRole("button", { name: "👁 Preview prescription" }).click();
    expect((await preview).ok()).toBe(true);
    expect(await labels()).toContain("Gout");
  });

  test("4. the doctor edits the same text", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => box(page));
    await expect(box(page)).toHaveValue(`${WRITTEN}\nGout`);
    await box(page).fill(WRITTEN);
    await page.getByRole("button", { name: "Save diagnoses" }).click();
    await expect(page.getByRole("button", { name: "Save diagnoses" })).toHaveCount(0);
    expect(await labels()).not.toContain("Gout");
  });

  test("5. a diagnosis added elsewhere is kept and pointed out", async ({ page }) => {
    await query(
      `INSERT INTO diagnoses (patient_id, diagnosis_id, label, status)
       VALUES ($1, 'asthma', 'ASTHMA', 'Present')`,
      [made.patient],
    );
    await openStation(page);
    await expect(page.getByText("On the patient's record but not in this text")).toContainText(
      "ASTHMA",
    );
    await page.getByRole("button", { name: "Add to text" }).click();
    await expect(box(page)).toHaveValue(`${WRITTEN}\nASTHMA`);
    expect(await labels()).toContain("ASTHMA");
  });

  test("6. outdated saves and roles without clinical write are refused", async () => {
    const admin = await apiAs("admin");
    const current = await (await admin.get(url())).json();
    const stale = await admin.put(url(), {
      data: { body: "Something else", baseText: current.text, baseVersionId: 0 },
    });
    expect(stale.status()).toBe(409);
    await admin.dispose();

    for (const role of ["nurse", "coordinator", "reception"]) {
      const api = await apiAs(role);
      expect((await api.get(url())).status(), role).toBe(200);
      const write = await api.put(url(), {
        data: { body: "No", baseText: "", baseVersionId: current.version.id },
      });
      expect(write.status(), role).toBe(403);
      await api.dispose();
    }
    const obt = await apiAs("obt_one");
    expect((await obt.get(url())).status()).toBe(403);
    await obt.dispose();
  });

  test("7. the prescription prints the text exactly as written", () => {
    const html = buildPrescriptionHtml({
      patient: { name: "T" },
      activeDx: [{ label: "OLD LIST", status: "Present" }],
      diagnosisText: WRITTEN,
      hideHistory: true,
    });
    expect(html).toContain(`<div class="rx-dx-text">${WRITTEN}</div>`);
    expect(html).not.toContain('class="rx-dx-list"');
  });

  test("8. the migration can run twice and the table is closed to outsiders", async () => {
    const copy = await openFreshCopy(readMigration("2027-02-13_patient_diagnosis_text.sql"));
    try {
      const { rls, publicGrants } = await lockdownOf(copy.client, [TABLE]);
      expect(rls).toEqual([{ relname: TABLE, relrowsecurity: true, relforcerowsecurity: true }]);
      expect(publicGrants).toEqual([]);
    } finally {
      await copy.close();
    }
  });
});
