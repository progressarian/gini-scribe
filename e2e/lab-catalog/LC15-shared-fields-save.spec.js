import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { getPool, one, query } from "../helpers/db.mjs";
import { pdfText } from "../helpers/pdf.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { approveOnScreen } from "../helpers/labResults.mjs";

process.env.SUPABASE_URL ||= "http://storage.invalid";
process.env.SUPABASE_SERVICE_KEY ||= "e2e";
const { getResults, saveResults } = await import("../../server/services/giniflow/labResults.js");
const { typedOrderReport } = await import("../../server/services/giniflow/labTypedReport.js");
const { issueLabReport, labReportState } =
  await import("../../server/services/lab/labReportIssue.js");
const { publicReport } = await import("../../server/services/patientApp/publicReport.js");

const FIELDS = [
  { id: 991501, name: "LC15 Glucose", unit: "mg/dL", type: "numeric" },
  { id: 991502, name: "Insulin Fasting", unit: "uIU/mL", type: "numeric" },
  { id: 991503, name: "Fasting Insulin", unit: "uIU/mL", type: "numeric" },
  { id: 991504, name: "Homa -B", type: "numeric", formula: "360 * #991502 / (#991501 - 63)" },
  { id: 991505, name: "HOMA - IR", type: "numeric", formula: "#991501 * #991502 / 405" },
  { id: 991506, name: "LC15 Colour", type: "text" },
  { id: 991507, name: "LC15 Colour", type: "text" },
];
const REPORTS = [
  { id: 991001, name: "LC15 Fasting Insulin", fields: [991503] },
  { id: 991002, name: "LC15 HOMA-B", fields: [991501, 991502, 991504] },
  { id: 991003, name: "LC15 HOMA-IR", fields: [991501, 991502, 991505] },
  { id: 991004, name: "LC15 Stool", fields: [991506] },
  { id: 991005, name: "LC15 Urine", fields: [991507] },
];
const ids = {};

const removeCatalog = async () => {
  await query(`DELETE FROM lab_report_catalog WHERE id = ANY($1)`, [REPORTS.map((r) => r.id)]);
  await query(`DELETE FROM lab_test_catalog WHERE id = ANY($1)`, [FIELDS.map((f) => f.id)]);
};

const savedValues = async () =>
  Object.fromEntries(
    (await getResults(ids.order, getPool())).map((r) => [
      `${r.panelName} / ${r.testName}`,
      r.value == null ? r.valueText : Number(r.value),
    ]),
  );

const rowFor = (id, value, panelName) => {
  const field = FIELDS.find((f) => f.id === id);
  return { testId: String(id), testName: field.name, value, unit: field.unit, panelName };
};

const openForm = async (page) => {
  await loginAs(page, "admin");
  await page.goto("/giniflow/station/lab/processing");
  await page.getByText(PATIENTS.general.name).first().click();
  await expect(page.getByRole("button", { name: /^LC15 HOMA-B \d/ })).toBeVisible();
};

const section = (page, name) =>
  page
    .locator(".lr-sec")
    .filter({ has: page.getByRole("button", { name: new RegExp(`^${name} `) }) });

test.describe.serial("LC15 every typed value is saved when tests share fields", () => {
  test.beforeAll(async () => {
    await removeCatalog();
    for (const f of FIELDS)
      await query(
        `INSERT INTO lab_test_catalog (id, name, unit, no_unit, input_type, formula, source)
         VALUES ($1, $2, $3, $4, $5, $6, 'manual')`,
        [f.id, f.name, f.unit ?? null, !f.unit, f.type, f.formula ?? null],
      );
    for (const r of REPORTS) {
      await query(
        `INSERT INTO lab_report_catalog (id, name, aliases, source) VALUES ($1, $2, '{}', 'manual')`,
        [r.id, r.name],
      );
      for (const [i, field] of r.fields.entries())
        await query(
          `INSERT INTO lab_report_tests (report_id, test_id, sequence, is_required)
           VALUES ($1, $2, $3, TRUE)`,
          [r.id, field, i + 1],
        );
    }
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
        `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                          amount_paid, sample_status, kind)
         VALUES ($1, 'today', 'paid', 900, 900, 'processing', 'lab') RETURNING id`,
        [ids.visit],
      )
    ).id;
    for (const { name } of REPORTS)
      await query(
        `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price, status)
         VALUES ($1, $2, 300, 'processing')`,
        [ids.order, name],
      );
  });

  test.afterAll(async () => {
    await query(`DELETE FROM lab_results WHERE lab_order_id = $1`, [ids.order]);
    await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
    await removeCatalog();
  });

  test("1. the server keeps two tests that share one standard name, on save and on save again", async () => {
    const rows = [
      rowFor(991503, 11, "LC15 Fasting Insulin"),
      rowFor(991502, 12, "LC15 HOMA-B"),
      rowFor(991506, "Brown", "LC15 Stool"),
      rowFor(991507, "Yellow", "LC15 Urine"),
    ];
    const expected = {
      "LC15 Fasting Insulin / Fasting Insulin": 11,
      "LC15 HOMA-B / Insulin Fasting": 12,
      "LC15 Stool / LC15 Colour": "Brown",
      "LC15 Urine / LC15 Colour": "Yellow",
    };
    for (let round = 0; round < 2; round++) {
      await saveResults(ids.order, { rows }, getPool());
      expect(await savedValues()).toEqual(expected);
    }
    await saveResults(ids.order, { rows: [rows[1]], complete: false }, getPool());
    expect(await savedValues()).toEqual(expected);
  });

  test("2. a refused value leaves the saved ones untouched", async () => {
    const before = await savedValues();
    await expect(
      saveResults(
        ids.order,
        { rows: [rowFor(991501, "abc", "LC15 HOMA-B")], cleared: ["Fasting Insulin"] },
        getPool(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(await savedValues()).toEqual(before);
    await query(`DELETE FROM lab_results WHERE lab_order_id = $1`, [ids.order]);
  });

  test("3. a shared field is typed once, everything saves, and reopening shows it all", async ({
    page,
  }) => {
    await openForm(page);
    const homaB = section(page, "LC15 HOMA-B");
    const homaIr = section(page, "LC15 HOMA-IR");
    await homaB.getByLabel("LC15 Glucose result").fill("100");
    await expect(homaIr.getByLabel("LC15 Glucose result")).toHaveValue("100");
    await homaIr.getByLabel("Insulin Fasting result").fill("10");
    await expect(homaB.getByLabel("Insulin Fasting result")).toHaveValue("10");
    await expect(homaB.getByLabel("Homa -B result")).toHaveValue("97.3");
    await expect(homaIr.getByLabel("HOMA - IR result")).toHaveValue("2.47");
    await page.getByLabel("Fasting Insulin result", { exact: true }).fill("10");
    await section(page, "LC15 Stool").getByLabel("LC15 Colour result").fill("Brown");
    await section(page, "LC15 Urine").getByLabel("LC15 Colour result").fill("Yellow");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "All values saved" })).toBeDisabled();
    expect(await savedValues()).toEqual({});
    await approveOnScreen(page);
    await expect(page.getByRole("button", { name: "All values saved" })).toBeDisabled();
    const expected = {
      "LC15 Fasting Insulin / Fasting Insulin": 10,
      "LC15 HOMA-B / LC15 Glucose": 100,
      "LC15 HOMA-B / Insulin Fasting": 10,
      "LC15 HOMA-B / Homa -B": 97.3,
      "LC15 HOMA-IR / HOMA - IR": 2.47,
      "LC15 Stool / LC15 Colour": "Brown",
      "LC15 Urine / LC15 Colour": "Yellow",
    };
    expect(await savedValues()).toEqual(expected);
    const { rows } = await query(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [
      ids.order,
    ]);
    expect(rows[0].sample_status).toBe("uploaded");
  });

  test("4. reopened, nothing is blank and nothing waits to be cleared", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/giniflow/station/lab/processing");
    await page
      .getByRole("button", { name: /^All/ })
      .first()
      .click()
      .catch(() => {});
    await page.getByText(PATIENTS.general.name).first().click();
    await expect(section(page, "LC15 HOMA-B")).toContainText("3 of 3 filled");
    await expect(section(page, "LC15 HOMA-IR")).toContainText("3 of 3 filled");
    await expect(section(page, "LC15 Fasting Insulin")).toContainText("1 of 1 filled");
    await expect(page.getByText("5 tests · 7 values filled")).toBeVisible();
    await expect(page.getByRole("button", { name: "All values saved" })).toBeDisabled();
    await expect(page.getByText(/Saving removes/)).toHaveCount(0);
    await expect(section(page, "LC15 Stool").getByLabel("LC15 Colour result")).toHaveValue("Brown");
    await expect(section(page, "LC15 Urine").getByLabel("LC15 Colour result")).toHaveValue(
      "Yellow",
    );
    if (process.env.E2E_SHOTS)
      await page.locator(".lr").screenshot({ path: `${process.env.E2E_SHOTS}/reopened.png` });
  });

  test("5. an edit and a clear each reach only their own value", async ({ page }) => {
    await openForm(page);
    const stool = section(page, "LC15 Stool");
    await section(page, "LC15 HOMA-IR").getByLabel("LC15 Glucose result").fill("120");
    await stool.getByRole("button", { name: "Clear LC15 Colour value" }).click();
    const before = await savedValues();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "All values saved" })).toBeDisabled();
    expect(await savedValues()).toEqual(before);
    await approveOnScreen(page);
    await expect(page.getByRole("button", { name: "All values saved" })).toBeDisabled();
    expect(await savedValues()).toEqual({
      "LC15 Fasting Insulin / Fasting Insulin": 10,
      "LC15 HOMA-B / LC15 Glucose": 120,
      "LC15 HOMA-B / Insulin Fasting": 10,
      "LC15 HOMA-B / Homa -B": 63.16,
      "LC15 HOMA-IR / HOMA - IR": 2.96,
      "LC15 Urine / LC15 Colour": "Yellow",
    });
  });

  test("6. adding a test that is already on the form does not make a second row", async ({
    page,
  }) => {
    await openForm(page);
    await page.getByPlaceholder("Add a test — start typing its name").fill("lc15 glucose");
    await page.getByRole("button", { name: /as typed/ }).click();
    await expect(page.getByLabel("LC15 Glucose result")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "All values saved" })).toBeDisabled();
  });

  test("7. the printed report puts the tests one after another on one page", async () => {
    const { pdf } = await typedOrderReport(ids.order, {}, getPool());
    const pages = (await pdfText(pdf)).split("\f").filter((p) => p.trim());
    expect(pages).toHaveLength(1);
    for (const name of ["LC15 Fasting Insulin", "LC15 HOMA-B", "LC15 HOMA-IR", "LC15 Urine"])
      expect(pages[0]).toContain(name);
  });

  test("8. a new value for a shared field saves and prints in one click", async ({ page }) => {
    await query(
      `UPDATE lab_results SET panel_name = 'LC15 HOMA-IR'
        WHERE lab_order_id = $1 AND test_name IN ('LC15 Glucose', 'Insulin Fasting')`,
      [ids.order],
    );
    await openForm(page);
    await expect(page.getByText("5 tests · 6 values filled")).toBeVisible();
    await section(page, "LC15 HOMA-B").getByLabel("LC15 Glucose result").fill("130");
    await page.getByRole("button", { name: "Save and print" }).click();
    const print = page.getByRole("dialog", { name: "Print report" });
    await expect(print.locator("canvas.pdf-js-page").first()).toBeVisible();
    await expect(print.getByRole("button", { name: /^Print \d+ tests?$/ })).toBeEnabled();
    await print.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("button", { name: "All values saved" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
    await expect(page.getByText("5 tests · 6 values filled")).toBeVisible();
    await expect(page.getByLabel("LC15 Glucose result")).toHaveCount(2);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByText("Leave without saving?")).toHaveCount(0);
    await expect(page.locator(".lab-pane")).toHaveCount(0);
    const { pdf } = await typedOrderReport(ids.order, { values: "all" }, getPool());
    const text = await pdfText(pdf);
    expect(text.match(/LC15 Glucose\s+130\b/g)).toHaveLength(2);
    expect(text.match(/Insulin Fasting\s+10\b/g)).toHaveLength(2);
  });

  test("9. the issued report and the QR page repeat shared values under every test", async () => {
    const realFetch = globalThis.fetch;
    const files = [];
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes("/storage/v1/object/")) return realFetch(url, init);
      files.push(Buffer.from(init.body));
      return new Response("{}", { status: 200 });
    };
    try {
      const target = { orderId: ids.order };
      const { fingerprint } = await labReportState(target, getPool());
      await issueLabReport(target, { fingerprint }, getPool());
      expect((await labReportState(target, getPool())).status).toBe("verified");
      expect((await pdfText(files.at(-1))).match(/LC15 Glucose/g)).toHaveLength(2);
      const { token } = await one(
        `SELECT l.token FROM report_share_links l JOIN lab_reports r USING (document_id)
          WHERE r.lab_order_id = $1 AND l.purpose = 'print_qr' AND l.revoked_at IS NULL LIMIT 1`,
        [ids.order],
      );
      const page = await publicReport(token, getPool());
      for (const name of ["LC15 HOMA-B", "LC15 HOMA-IR"]) {
        const section = page.report.sections.find((item) => item.name === name);
        expect(section.rows.map((row) => row.test_name)).toEqual(
          expect.arrayContaining(["LC15 Glucose", "Insulin Fasting"]),
        );
      }
      expect(page.values.filter((row) => row.test_name === "LC15 Glucose")).toHaveLength(1);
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
