import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { getPool, one, query } from "../helpers/db.mjs";
import { pdfText } from "../helpers/pdf.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { LAB_REPORTS, removeLabCatalog, seedLabCatalog } from "../fixtures/labCatalog.mjs";

process.env.SUPABASE_URL ||= "http://storage.invalid";
process.env.SUPABASE_SERVICE_KEY ||= "e2e";
const { saveResults } = await import("../../server/services/giniflow/labResults.js");
const { printChoices, typedOrderReport } =
  await import("../../server/services/giniflow/labTypedReport.js");
const { issueLabReport, labReportState } =
  await import("../../server/services/lab/labReportIssue.js");

const RFT = LAB_REPORTS[2];
const FIELD = { categoryA: 990601, categoryB: 990602, sub: 990603, child: 990604, plain: 990605 };
const ids = {};

const removeHeadings = () =>
  query(`DELETE FROM lab_test_catalog WHERE id = ANY($1::bigint[])`, [Object.values(FIELD)]);

const openForm = async (page) => {
  await loginAs(page, "admin");
  await page.goto("/giniflow/station/lab/processing");
  await page.getByText(PATIENTS.general.name).first().click();
  await expect(page.getByRole("button", { name: /^RFT \d/ })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
};

test.describe.serial("LC16 headings inside a test open and close", () => {
  test.beforeAll(async () => {
    await removeHeadings();
    await seedLabCatalog(query);
    await query(
      `INSERT INTO lab_test_catalog (id, parent_test_id, sequence, name, unit, input_type, source)
       VALUES ($1, NULL, NULL, 'LC16 Dept · LC16 Kidney', NULL, 'group', 'manual'),
              ($2, NULL, NULL, 'LC16 Extras', NULL, 'group', 'manual'),
              ($3, NULL, NULL, 'LC16 Sub Heading', NULL, 'group', 'manual'),
              ($4, $3, 1, 'LC16 Child', 'mg/dl', 'numeric', 'manual'),
              ($5, NULL, NULL, 'LC16 Plain', 'mg/dl', 'numeric', 'manual')`,
      [FIELD.categoryA, FIELD.categoryB, FIELD.sub, FIELD.child, FIELD.plain],
    );
    await query(
      `INSERT INTO lab_report_tests (report_id, test_id, sequence, is_required)
       VALUES ($1, $2, 0, FALSE), ($1, $3, 100, FALSE), ($1, $4, 101, FALSE), ($1, $5, 102, TRUE)`,
      [RFT.id, FIELD.categoryA, FIELD.categoryB, FIELD.sub, FIELD.plain],
    );
    await query(
      `DELETE FROM giniflow_visits WHERE patient_id = $1
          AND visit_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
      [PATIENTS.general.id],
    );
    ids.visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'checked_in') RETURNING id`,
        [PATIENTS.general.id],
      )
    ).id;
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [ids.visit],
    );
    ids.order = (
      await one(
        `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total, amount_paid,
                                          sample_status, kind)
         VALUES ($1, 'today', 'paid', 300, 300, 'processing', 'lab') RETURNING id`,
        [ids.visit],
      )
    ).id;
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price, status)
       VALUES ($1, 'RFT', 300, 'processing')`,
      [ids.order],
    );
  });
  test.afterAll(async () => {
    await query(`DELETE FROM lab_results WHERE lab_order_id = $1`, [ids.order]);
    await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
    await removeHeadings();
    await removeLabCatalog(query);
  });

  test("every heading starts open and a category title is told apart from a sub-heading", async ({
    page,
  }) => {
    await openForm(page);
    const kidney = page.getByRole("button", { name: /LC16 Kidney/ });
    const extras = page.getByRole("button", { name: /^LC16 Extras/ });
    const sub = page.getByRole("button", { name: /^LC16 Sub Heading/ });
    for (const heading of [kidney, extras, sub]) {
      await expect(heading).toHaveAttribute("aria-expanded", "true");
    }
    await expect(kidney.locator(".lr-group__tag")).toHaveText("LC16 Dept");
    await expect(kidney.locator(".lr-group__name")).toHaveText("LC16 Kidney");
    await expect(kidney).toContainText("0 of 5 filled");
    await expect(extras.locator(".lr-group__tag")).toHaveCount(0);
    await expect(sub).toContainText("0 of 1 filled");
    const indent = (locator) =>
      locator.evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingLeft));
    const nameOf = (label) =>
      page.locator(".lr-row").filter({ hasText: label }).locator(".lr-name");
    expect(await indent(nameOf("Creatinine, Serum"))).toBe(16);
    expect(await indent(nameOf("LC16 Child"))).toBe(32);
    expect(await indent(nameOf("LC16 Plain"))).toBe(16);
    expect(await indent(page.locator(".lr-group").filter({ hasText: "LC16 Sub Heading" }))).toBe(
      16,
    );
    await expect(page.locator(".lr-group--category")).toHaveCount(2);
    await expect(page.locator(".lr-group").filter({ hasText: "LC16 Sub Heading" })).not.toHaveClass(
      /lr-group--category/,
    );
    await expect(page.getByLabel("Creatinine, Serum result")).toBeVisible();
    await expect(page.getByLabel("LC16 Child result")).toBeVisible();
    await expect(page.getByLabel("LC16 Plain result")).toBeVisible();
    if (process.env.E2E_SHOTS)
      await page
        .locator(".lr-sec")
        .first()
        .screenshot({ path: `${process.env.E2E_SHOTS}/headings-open.png` });
  });

  test("closing a category hides only its own rows and keeps what was typed", async ({ page }) => {
    await openForm(page);
    const kidney = page.getByRole("button", { name: /LC16 Kidney/ });
    await page.getByLabel("Creatinine, Serum result").fill("1.1");
    await kidney.click();
    await expect(kidney).toHaveAttribute("aria-expanded", "false");
    await expect(kidney).toContainText("1 of 5 filled");
    await expect(page.getByLabel("Creatinine, Serum result")).toHaveCount(0);
    await expect(page.getByLabel("Blood Urea Nitrogen result")).toHaveCount(0);
    await expect(page.getByLabel("LC16 Child result")).toBeVisible();
    await expect(page.getByRole("button", { name: /^RFT \d/ })).toContainText("1 of 7 filled");
    if (process.env.E2E_SHOTS)
      await page
        .locator(".lr-sec")
        .first()
        .screenshot({ path: `${process.env.E2E_SHOTS}/headings-closed.png` });
    await kidney.click();
    await expect(page.getByLabel("Creatinine, Serum result")).toHaveValue("1.1");
  });

  test("a sub-heading closes its nested rows; its category closes the sub-heading too", async ({
    page,
  }) => {
    await openForm(page);
    const sub = page.getByRole("button", { name: /^LC16 Sub Heading/ });
    const extras = page.getByRole("button", { name: /^LC16 Extras/ });
    await sub.click();
    await expect(sub).toContainText("0 of 1 filled");
    await expect(page.getByLabel("LC16 Child result")).toHaveCount(0);
    await expect(page.getByLabel("LC16 Plain result")).toBeVisible();
    await sub.click();
    await expect(page.getByLabel("LC16 Child result")).toBeVisible();
    await extras.click();
    await expect(sub).toHaveCount(0);
    await expect(page.getByLabel("LC16 Child result")).toHaveCount(0);
    await expect(page.getByLabel("LC16 Plain result")).toHaveCount(0);
    await expect(page.getByLabel("Creatinine, Serum result")).toBeVisible();
  });

  test("one control closes and opens every group of the test", async ({ page }) => {
    await openForm(page);
    const kidney = page.getByRole("button", { name: /LC16 Kidney/ });
    const extras = page.getByRole("button", { name: /^LC16 Extras/ });
    const sub = page.getByRole("button", { name: /^LC16 Sub Heading/ });
    await expect(page.getByText("3 groups", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close all groups" }).click();
    await expect(kidney).toHaveAttribute("aria-expanded", "false");
    await expect(extras).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".lr-row")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^RFT \d/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await extras.click();
    await expect(sub).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByLabel("LC16 Child result")).toBeVisible();
    await page.getByRole("button", { name: "Open all groups" }).click();
    await expect(page.getByLabel("Creatinine, Serum result")).toBeVisible();
    await expect(page.getByLabel("LC16 Plain result")).toBeVisible();
    await expect(page.getByRole("button", { name: "Close all groups" })).toBeVisible();
  });

  test("a value saved while its category is closed is still saved", async ({ page }) => {
    await openForm(page);
    await page.getByLabel("Creatinine, Serum result").fill("0.9");
    await page.getByRole("button", { name: /LC16 Kidney/ }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("1 value not approved")).toBeVisible();
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(PATIENTS.general.name).first().click();
    await expect(page.getByRole("button", { name: /LC16 Kidney/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(page.getByLabel("Creatinine, Serum result")).toHaveValue("0.9");
  });

  test("one print can leave out the sub category names, before and after the report is issued", async ({
    page,
  }) => {
    const target = { orderId: ids.order };
    const value = (testId, testName) => ({
      testId: String(testId),
      testName,
      value: 5,
      unit: "mg/dl",
      panelName: "RFT",
    });
    await saveResults(
      ids.order,
      { rows: [value(FIELD.child, "LC16 Child"), value(FIELD.plain, "LC16 Plain")] },
      getPool(),
    );
    const { settings } = await printChoices(target, getPool());
    expect(settings).toMatchObject({ subcategories: true, subcategoryLines: true });
    const paper = async (change = {}) =>
      pdfText(
        (
          await typedOrderReport(
            ids.order,
            { tests: ["RFT"], settings: { ...settings, ...change } },
            getPool(),
          )
        ).pdf,
      );
    const expectSwitch = async () => {
      expect(await paper()).toMatch(/LC16 Extras[\s\S]*LC16 Sub Heading[\s\S]*LC16 Child/);
      expect(await paper({ subcategories: false })).not.toMatch(/LC16 Extras|LC16 Sub Heading/);
    };
    await expectSwitch();

    await loginAs(page, "admin");
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(PATIENTS.general.name).first().click();
    await page.getByRole("button", { name: "Print", exact: true }).click();
    const print = page.getByRole("dialog", { name: "Print report" });
    const names = print.getByLabel("Sub category names");
    const line = print.getByLabel("Line below sub category");
    await expect(names).toBeChecked();
    await expect(line).toBeChecked();
    const sent = page.waitForRequest(
      (request) => request.postDataJSON()?.settings?.subcategories === false,
    );
    await names.uncheck();
    await sent;
    await expect(line).toBeDisabled();
    await expect(print.locator("canvas.pdf-js-page").first()).toBeVisible();

    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) =>
      String(url).includes("/storage/v1/object/")
        ? new Response("{}", { status: 200 })
        : realFetch(url, init);
    try {
      const { fingerprint } = await labReportState(target, getPool());
      await issueLabReport(target, { fingerprint }, getPool());
      await expectSwitch();
    } finally {
      globalThis.fetch = realFetch;
      const { rows } = await query(
        `DELETE FROM lab_reports WHERE lab_order_id = $1 RETURNING document_id`,
        [ids.order],
      );
      const documents = rows.map((row) => row.document_id);
      await query(`DELETE FROM report_share_links WHERE document_id = ANY($1::int[])`, [documents]);
      await query(`DELETE FROM documents WHERE id = ANY($1::int[])`, [documents]);
    }
  });
});
