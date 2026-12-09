import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";

const patient = PATIENTS.general;
const ids = {};

const cleanUp = async () => {
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LL02%'`);
  await query(`DELETE FROM lab_sample_types WHERE name LIKE 'LL02%'`);
};

test.describe.serial("LL02 sample labels: settings screen and collection-room dialog", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const serum = await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`);
    const report = await one(
      `INSERT INTO lab_report_catalog (name) VALUES ('LL02 Lipid Profile') RETURNING id`,
    );
    await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report.id, serum.id]);
    ids.visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'checked_in') RETURNING id`,
        [patient.id],
      )
    ).id;
    await query(`INSERT INTO giniflow_visit_events (visit_id, status) VALUES ($1, 'checked_in')`, [
      ids.visit,
    ]);
    ids.order = (
      await one(
        `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, sample_status, kind)
         VALUES ($1, 'today', 'paid', 'paid', 'lab') RETURNING id`,
        [ids.visit],
      )
    ).id;
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name)
       VALUES ($1, 'LL02 Lipid Profile'), ($1, 'LL02 Unmapped Test')`,
      [ids.order],
    );
  });

  test.afterAll(cleanUp);

  test("1. admin sees the Sample labels tab, previews the label and adds a sample type", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await page.goto("/settings/lab-labels");
    await expect(page.getByRole("link", { name: "Sample labels" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Label layout" })).toBeVisible();
    await page.getByRole("button", { name: "Show preview" }).click();
    await expect(page.getByTitle("Label preview")).toBeVisible();

    const add = page.getByRole("form", { name: "Add sample type" });
    await add.getByLabel("Sample name").fill("LL02 Citrate");
    await add.getByLabel("Barcode suffix").fill("ct");
    await add.getByRole("button", { name: "+ Add sample type" }).click();
    await expect(page.getByRole("cell", { name: "LL02 Citrate", exact: true })).toBeVisible();

    await add.getByLabel("Sample name").fill("LL02 Clash");
    await add.getByLabel("Barcode suffix").fill("S");
    await add.getByRole("button", { name: "+ Add sample type" }).click();
    await expect(add.getByRole("alert")).toContainText("already used");

    await page.getByLabel("Search reports").fill("LL02");
    await expect(page.getByRole("checkbox", { name: "LL02 Lipid Profile: Serum" })).toBeChecked();
  });

  test("2. Start collection opens the label dialog and printing sends a PDF to the printer", async ({
    page,
  }) => {
    await loginAs(page, "lab");
    await page.goto("/giniflow/station/lab");
    await page.getByText(patient.name).first().click();
    await page
      .getByRole("button", { name: /Start collection/ })
      .last()
      .click();

    const dialog = page.getByRole("dialog").filter({ hasText: "Print sample labels" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(patient.health_id);
    await expect(dialog.getByRole("checkbox", { name: "Print Serum" })).toBeChecked();
    await dialog.getByLabel("LL02 Unmapped Test").selectOption({ label: "Urine (U)" });
    await expect(dialog.getByRole("checkbox", { name: "Print Urine" })).toBeVisible();
    await dialog.getByLabel("Stickers for Serum").fill("2");
    await dialog.getByRole("button", { name: "Print 3 labels" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.locator("iframe.pdf-print-frame")).toHaveAttribute("src", /^blob:/);
    const printed = await query(
      `SELECT t.suffix, p.copies FROM lab_label_prints p
         JOIN giniflow_lab_samples s ON s.id = p.sample_id
         JOIN lab_sample_types t ON t.id = s.sample_type_id
        WHERE s.lab_order_id = $1 ORDER BY t.suffix`,
      [ids.order],
    );
    expect(printed.rows).toEqual([
      { suffix: "S", copies: 2 },
      { suffix: "U", copies: 1 },
    ]);
  });

  test("3. printing again from the detail panel asks for a reprint reason", async ({ page }) => {
    await loginAs(page, "lab");
    await page.goto("/giniflow/station/lab");
    await page.getByText(patient.name).first().click();
    await page.getByRole("button", { name: "🏷 Print labels" }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Print sample labels" });
    await expect(dialog.getByText("Printed 1×").first()).toBeVisible();
    const print = dialog.getByRole("button", { name: /^Print \d+ labels?$/ });
    await expect(print).toBeDisabled();
    await dialog.getByLabel("Reason for reprinting").fill("Label smudged");
    await print.click();
    await expect(dialog).toBeHidden();
    const reprint = await one(
      `SELECT count(*)::int AS n FROM lab_label_prints p
         JOIN giniflow_lab_samples s ON s.id = p.sample_id
        WHERE s.lab_order_id = $1 AND p.is_reprint AND p.reason = 'Label smudged'`,
      [ids.order],
    );
    expect(reprint.n).toBe(2);
  });
});
