import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { pickOption } from "../helpers/pickers.mjs";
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
    await query(`INSERT INTO lab_report_catalog (name) VALUES ('LL02 Alpha Panel')`);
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
    await expect(page).toHaveURL(/\/settings\/lab\/labels$/);
    await expect(page.getByRole("link", { name: "Lab", exact: true })).toBeVisible();
    const side = page.getByRole("navigation", { name: "Lab settings" });
    await expect(page.getByRole("heading", { name: "Label layout" })).toBeVisible();
    await page.getByRole("button", { name: "Show preview" }).click();
    await expect(page.getByTitle("Label preview")).toBeVisible();

    await side.getByRole("link", { name: "Sample types" }).click();
    const add = page.getByRole("form", { name: "Add sample type" });
    await add.getByLabel("Sample name").fill("LL02 Citrate");
    await add.getByLabel("Barcode suffix").fill("ct");
    await add.getByLabel("Tube colour", { exact: true }).fill("Light blue top");
    await add.getByLabel("Tube colour code").fill("8ab4f8");
    await expect(add.getByLabel("Tube colour code")).toHaveValue("#8AB4F8");
    await expect(add.getByLabel("Pick the tube colour")).toHaveValue("#8ab4f8");
    await add.getByRole("button", { name: "+ Add sample type" }).click();
    await expect(page.getByRole("cell", { name: "LL02 Citrate", exact: true })).toBeVisible();
    await expect(
      page.getByRole("row", { name: /LL02 Citrate/ }).getByText("#8AB4F8"),
    ).toBeVisible();

    await add.getByLabel("Sample name").fill("LL02 Clash");
    await add.getByLabel("Barcode suffix").fill("S");
    await add.getByRole("button", { name: "+ Add sample type" }).click();
    await expect(add.getByRole("alert")).toContainText("already used");

    await side.getByRole("link", { name: "Reports → sample type" }).click();
    await page.getByLabel("Search reports").fill("LL02");
    await expect(page.getByRole("checkbox", { name: "LL02 Lipid Profile: Serum" })).toBeChecked();

    const matrix = page.getByRole("table", { name: "Sample type for each report" });
    const order = () => matrix.getByRole("rowheader").allTextContents();
    expect(await order()).toEqual(["LL02 Alpha Panel", "LL02 Lipid Profile"]);
    const alphaSerum = page.getByRole("checkbox", { name: "LL02 Alpha Panel: Serum" });
    await alphaSerum.check();
    await expect(alphaSerum).toBeChecked();
    await page.screenshot({ path: "e2e/.artifacts/LL02-reports.png", fullPage: true });
    expect(await order()).toEqual(["LL02 Alpha Panel", "LL02 Lipid Profile"]);
    await alphaSerum.uncheck();
    await expect(alphaSerum).not.toBeChecked();
    expect(await order()).toEqual(["LL02 Alpha Panel", "LL02 Lipid Profile"]);

    await page.getByLabel("Only reports without a sample type").check();
    await expect(page.getByRole("status").filter({ hasText: "Showing" })).toBeVisible();
    await alphaSerum.check();
    await expect(alphaSerum).toBeChecked();
    await expect(matrix.getByRole("rowheader", { name: /LL02 Alpha Panel/ })).toBeVisible();
    await alphaSerum.uncheck();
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
    await expect(dialog).toContainText(patient.file_no);
    await expect(dialog).not.toContainText("Health ID");
    await expect(dialog.getByRole("checkbox", { name: "Print Serum" })).toBeChecked();
    await expect(dialog.getByLabel("Use this tube next time")).toBeChecked();
    await pickOption(dialog, "LL02 Unmapped Test", "Urine (U)");
    await expect(dialog.getByRole("checkbox", { name: "Print Urine" })).toBeVisible();
    await expect(dialog.getByRole("status")).toContainText("could not be saved for next time");

    await expect(dialog.getByText("Change a tube or machine")).toHaveCount(0);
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

  test("3. printing again from the detail panel needs no reason and is logged as a reprint", async ({
    page,
  }) => {
    await loginAs(page, "lab");
    await page.goto("/giniflow/station/lab");
    await page.getByText(patient.name).first().click();
    await page.getByRole("button", { name: "Print labels" }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Print sample labels" });
    await expect(dialog.getByText("Printed 1×").first()).toBeVisible();
    const print = dialog.getByRole("button", { name: /^Print \d+ labels?$/ });
    await expect(dialog.getByText("Reason for reprinting")).toHaveCount(0);
    await expect(print).toBeEnabled();
    await print.click();
    await expect(dialog).toBeHidden();
    const reprint = await one(
      `SELECT count(*)::int AS n FROM lab_label_prints p
         JOIN giniflow_lab_samples s ON s.id = p.sample_id
        WHERE s.lab_order_id = $1 AND p.is_reprint AND p.reason = 'Not given'`,
      [ids.order],
    );
    expect(reprint.n).toBe(2);
  });

  test("4. a tube with 0 stickers is skipped and the other tubes still print", async ({ page }) => {
    await loginAs(page, "lab");
    await page.goto("/giniflow/station/lab");
    await page.getByText(patient.name).first().click();
    await page.getByRole("button", { name: "Print labels" }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Print sample labels" });
    const serum = dialog.getByLabel("Stickers for Serum");
    const urine = dialog.getByLabel("Stickers for Urine");
    const urineChecked = dialog.getByRole("checkbox", { name: "Print Urine" });
    const printButton = dialog.getByRole("button", { name: /^Print( \d+ labels?)?$/ });
    await serum.fill("1");
    await urine.fill("0");
    await expect(urineChecked).not.toBeChecked();
    await expect(dialog.getByText("stickers for each tube")).toHaveCount(0);

    await urineChecked.check();
    await expect(urine).toHaveValue("1");
    await urine.fill("");
    await expect(dialog.getByText("stickers for each tube")).toBeVisible();
    await expect(printButton).toBeDisabled();
    await urine.fill("0");
    await serum.fill("0");
    await expect(printButton).toBeDisabled();
    await serum.fill("1");

    const printsBySuffix = async () =>
      (
        await query(
          `SELECT t.suffix, count(*)::int AS prints FROM lab_label_prints p
             JOIN giniflow_lab_samples s ON s.id = p.sample_id
             JOIN lab_sample_types t ON t.id = s.sample_type_id
            WHERE s.lab_order_id = $1 GROUP BY t.suffix`,
          [ids.order],
        )
      ).rows.reduce((all, row) => ({ ...all, [row.suffix]: row.prints }), {});
    const before = await printsBySuffix();
    await dialog.getByRole("button", { name: "Print 1 label", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(await printsBySuffix()).toEqual({ ...before, S: before.S + 1 });
  });
});
