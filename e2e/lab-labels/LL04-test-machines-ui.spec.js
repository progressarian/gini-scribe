import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { pickOption } from "../helpers/pickers.mjs";
import { PATIENTS } from "../fixtures/data.mjs";

const patient = PATIENTS.general;
const ids = { tests: {} };
const TESTS = ["LL04 Glucose", "LL04 ESR", "LL04 Iron", "LL04 Zinc"];
const UNLINKED = "LL04 Copper";

const ruleOf = async (name) =>
  (await one(`SELECT model_ids FROM lab_test_machines WHERE test_id = $1`, [ids.tests[name]]))
    ?.model_ids ?? null;

const cleanUp = async () => {
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LL04'`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LL04%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LL04%'`);
  await query(`DELETE FROM lab_case_test_machines WHERE test_name LIKE 'LL04%'`);
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM giniflow_test_catalog WHERE test_name LIKE 'LL04%'`);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LL04%'`);
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LL04%'`);
};

test.describe.serial("LL04 machine per test: settings, collection and scans", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const model = await one(`SELECT id, name FROM lab_analyzer_models WHERE code = 'cobas-c311'`);
    ids.model = model.id;
    ids.machine = model.name;
    const bridge = await one(`INSERT INTO lab_bridges (name) VALUES ('LL04 Lab PC') RETURNING id`);
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, baud, data_bits, parity, stop_bits, mode)
         VALUES ($1, $2, 'LL04 c311', 'serial', 'COM4', 9600, 8, 'none', 1, 'host_query') RETURNING id`,
        [bridge.id, model.id],
      )
    ).id;
    const serum = await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`);
    for (const name of TESTS) {
      const param = await one(`INSERT INTO lab_test_catalog (name) VALUES ($1) RETURNING id`, [
        name,
      ]);
      const report = await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [
        name,
      ]);
      await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
        report.id,
        param.id,
      ]);
      await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report.id, serum.id]);
      ids.tests[name] = (
        await one(
          `INSERT INTO giniflow_test_catalog (test_name, price, lab_report_id) VALUES ($1, 10, $2) RETURNING id`,
          [name, report.id],
        )
      ).id;
      if (name === "LL04 Glucose") {
        await query(
          `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes)
           VALUES ($1, '717', $2, 'LL04')`,
          [model.id, param.id],
        );
      }
    }
    ids.tests[UNLINKED] = (
      await one(
        `INSERT INTO giniflow_test_catalog (test_name, price) VALUES ($1, 10) RETURNING id`,
        [UNLINKED],
      )
    ).id;
    await query(`INSERT INTO lab_test_machines (test_id, model_ids) VALUES ($1, $2)`, [
      ids.tests[UNLINKED],
      [model.id],
    ]);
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
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) SELECT $1, unnest($2::text[])`,
      [ids.order, [...TESTS, UNLINKED]],
    );
  });

  test.afterAll(cleanUp);

  test("1. admin sees the machine from the codes, and sets or clears a machine", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await page.goto("/settings/lab/test-machines");
    await page.getByLabel("Search tests").fill("LL04");
    const matrix = page.getByRole("table", { name: "Machine for each test" });
    const row = (name) => matrix.getByRole("row").filter({ hasText: name });
    await expect(row("LL04 Glucose")).toContainText(
      `${ids.machine}Automatic, from its analyzer code`,
    );
    await expect(row("LL04 ESR")).toContainText("Not setStaff choose at collection");
    await expect(row(UNLINKED)).toContainText(
      `No result report is linked, so this test cannot be sent to ${ids.machine}.`,
    );
    await expect(row(UNLINKED).getByRole("link", { name: "Link a report" })).toHaveAttribute(
      "href",
      `/settings/tests/${ids.tests[UNLINKED]}`,
    );

    const esrMachine = page.getByRole("checkbox", { name: `LL04 ESR: ${ids.machine}` });
    const esrNone = page.getByRole("checkbox", { name: "LL04 ESR: No machine" });
    await esrMachine.check();
    await expect(row("LL04 ESR")).toContainText(`No code on ${ids.machine}`);
    await expect(row("LL04 ESR")).toContainText(`${ids.machine}Chosen here`);
    expect(await ruleOf("LL04 ESR")).toEqual([ids.model]);
    await page.screenshot({ path: "e2e/.artifacts/LL04-settings-chosen.png", fullPage: true });
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
    await expect(row("LL04 ESR").getByRole("cell").nth(1)).toHaveAttribute(
      "data-label",
      ids.machine,
    );
    await page.screenshot({ path: "e2e/.artifacts/LL04-settings-390.png", fullPage: true });
    await page.setViewportSize(size);
    await esrNone.check();
    await expect(esrMachine).not.toBeChecked();
    await expect(row("LL04 ESR")).toContainText("Run by hand");
    await expect.poll(() => ruleOf("LL04 ESR")).toEqual([]);
    await esrNone.uncheck();
    await expect.poll(() => ruleOf("LL04 ESR")).toBeNull();
    await page.screenshot({ path: "e2e/.artifacts/LL04-settings.png", fullPage: true });
  });

  test("2. collection asks for the missing machines, keeps one, and can print with one skipped", async ({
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
    await expect(dialog).toContainText(`LL04 Glucose (${ids.machine})`);
    const missing = dialog.getByRole("group", { name: "Tests without a machine" });
    await expect(missing.getByRole("listitem")).toHaveCount(3);
    await page.screenshot({ path: "e2e/.artifacts/LL04-dialog.png" });
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.screenshot({ path: "e2e/.artifacts/LL04-dialog-390.png" });
    await page.setViewportSize(size);
    await missing.getByRole("button", { name: /^LL04 ESR/ }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: "e2e/.artifacts/LL04-dialog-open.png" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await pickOption(missing, "LL04 ESR", "No machine – run by hand");
    await expect(dialog.getByRole("status")).toContainText(
      "LL04 ESR is run by hand, and will next time too",
    );
    expect(await ruleOf("LL04 ESR")).toEqual([]);
    await expect(missing.getByRole("listitem")).toHaveCount(2);
    await expect(dialog).toContainText("LL04 Zinc (machine not chosen)");

    await missing
      .getByRole("listitem")
      .filter({ hasText: "LL04 Iron" })
      .getByLabel("Use this machine next time")
      .uncheck();
    await pickOption(missing, "LL04 Iron", ids.machine);
    await expect(dialog).toContainText(`LL04 Iron (${ids.machine})`);
    await expect(dialog).toContainText(`No analyzer code for LL04 Iron on ${ids.machine}`);
    expect(await ruleOf("LL04 Iron")).toBeNull();
    await expect(dialog).toContainText(
      `No result report is linked for ${UNLINKED} on ${ids.machine}`,
    );
    await expect(dialog).not.toContainText(`No analyzer code for ${UNLINKED}`);
    await dialog.screenshot({ path: "e2e/.artifacts/LL04-dialog-warnings.png" });
    await expect(missing.getByRole("listitem")).toHaveCount(1);

    const print = dialog.getByRole("button", { name: "Print 1 label" });
    await expect(print).toBeInViewport();
    await print.click();
    await expect(dialog).toBeHidden();
  });

  test("3. the Scans view shows what was sent and warns about a repeat", async ({ page }) => {
    const tube = await one(
      `SELECT id, accession_no FROM giniflow_lab_samples WHERE lab_order_id = $1`,
      [ids.order],
    );
    await query(
      `INSERT INTO lab_analyzer_order_requests
         (analyzer_id, accession_no, sample_id, found, host_codes, test_names, unrouted_tests, is_repeat)
       VALUES ($1, $2, $3, TRUE, '{717}', '{LL04 Glucose}', '{LL04 Zinc}', FALSE),
              ($1, $2, $3, TRUE, '{717}', '{LL04 Glucose}', '{}', TRUE),
              ($1, 'LL04-NOPE', NULL, FALSE, '{}', '{}', '{}', FALSE)`,
      [ids.analyzer, tube.accession_no, tube.id],
    );
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab?view=analyzer");
    await page.getByRole("tab", { name: "Scans" }).click();
    const table = page.getByRole("table", { name: "Barcode scans" });
    await expect(table.getByRole("row").filter({ hasText: "Scanned again" })).toContainText(
      "already sent to LL04 c311",
    );
    await expect(table.getByRole("row").filter({ hasText: "LL04-NOPE" })).toContainText(
      "No order found",
    );
    await expect(table).toContainText("Machine not chosen: LL04 Zinc");
    await expect(table).toContainText(patient.name);
    await page.screenshot({ path: "e2e/.artifacts/LL04-scans.png", fullPage: true });
  });
});
