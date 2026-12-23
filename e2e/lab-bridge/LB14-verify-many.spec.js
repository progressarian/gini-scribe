import { test, expect, request } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { processIntake } = await import("../../server/services/labBridge/process.js");

const ids = { patients: {}, orders: {} };
const REVIEW_PAGE = "/giniflow/station/lab/processing?view=analyzer";
const MINE = `(SELECT id FROM patients WHERE name LIKE 'LB14%')`;
const MACHINES = `(SELECT id FROM lab_analyzers WHERE name LIKE 'LB14%')`;

async function upload(sampleId, entries) {
  const api = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { "x-bridge-key": ids.key },
  });
  const response = await api.post("/api/lab-bridge/results", {
    data: {
      idempotencyKey: `lb14-${Math.random().toString(36).slice(2, 12)}`,
      analyzerId: ids.analyzer,
      sample: {
        sampleId,
        qc: false,
        reportedAt: "2026-01-05T17:43:00",
        results: entries.map(([code, value, more = {}]) => ({
          code,
          value,
          numeric: Number(value),
          completedAt: "2026-01-05T17:43:00",
          alarms: [],
          ...more,
        })),
      },
    },
  });
  const body = await response.json();
  await api.dispose();
  await processIntake(body.intakeId);
}

async function pendingTube(barcode) {
  const api = await apiAs("lab_admin");
  const body = await (await api.get("/api/lab-analyzer-review/pending")).json();
  await api.dispose();
  return body.tubes.find((tube) => tube.accession === barcode);
}

async function addTest(name, unit, { formula = null, code = null, range = null } = {}) {
  const { id } = await one(
    `INSERT INTO lab_test_catalog (name, unit, input_type, formula)
     VALUES ($1, $2, 'numeric', $3) RETURNING id`,
    [name, unit, formula],
  );
  if (range) {
    await query(`INSERT INTO lab_test_ranges (test_id, min_value, max_value) VALUES ($1, $2, $3)`, [
      id,
      ...range,
    ]);
  }
  if (code) {
    await query(
      `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, unit, notes)
       VALUES ($1, $2, $3, $4, 'LB14')`,
      [ids.model, code, id, unit],
    );
  }
  return id;
}

async function addPatient(name, fileNo, payment = "paid") {
  const { id } = await one(
    `INSERT INTO patients (name, file_no, sex, age) VALUES ($1, $2, 'Female', 50) RETURNING id`,
    [name, fileNo],
  );
  const visit = await one(
    `INSERT INTO giniflow_visits (patient_id, visit_date)
     VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date) RETURNING id`,
    [id],
  );
  const order = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, kind, payment_status, sample_status)
     VALUES ($1, 'lab', $2, 'sample_received') RETURNING id`,
    [visit.id, payment],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, 'LB14 Panel')`,
    [order.id],
  );
  ids.patients[name] = id;
  ids.orders[name] = order.id;
}

const savedFor = async (name) =>
  Object.fromEntries(
    (
      await query(
        `SELECT test_name, result::float AS result FROM lab_results WHERE patient_id = $1`,
        [ids.patients[name]],
      )
    ).rows.map((row) => [row.test_name, row.result]),
  );

const cleanUp = async () => {
  await query(`DELETE FROM lab_analyzer_results WHERE analyzer_id IN ${MACHINES}`);
  await query(`DELETE FROM lab_bridge_intake WHERE analyzer_id IN ${MACHINES}`);
  await query(`DELETE FROM lab_sample_aliases WHERE barcode LIKE '%P\\_9914%'`);
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB14'`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB14%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB14%'`);
  await query(`DELETE FROM lab_results WHERE patient_id IN ${MINE}`);
  await query(
    `DELETE FROM giniflow_lab_orders
      WHERE visit_id IN (SELECT id FROM giniflow_visits WHERE patient_id IN ${MINE})`,
  );
  await query(`DELETE FROM giniflow_visits WHERE patient_id IN ${MINE}`);
  await query(`DELETE FROM patients WHERE name LIKE 'LB14%'`);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB14%'`);
  await query(
    `DELETE FROM lab_test_ranges
      WHERE test_id IN (SELECT id FROM lab_test_catalog WHERE name LIKE 'LB14%')`,
  );
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB14%'`);
};

test.describe.serial("LB14 calculated tests and verifying several patients", () => {
  test.beforeAll(async () => {
    await cleanUp();
    ids.model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-c311'`)).id;
    const neut = await addTest("LB14 Neutrophil", "%", { code: "9141", range: [40, 80] });
    const lymph = await addTest("LB14 Lymphocyte", "%", { code: "9142", range: [20, 40] });
    const total = await addTest("LB14 DLC 100", null, {
      formula: `#${neut} + #${lymph}`,
      range: [99, 101],
    });
    const report = await one(
      `INSERT INTO lab_report_catalog (name) VALUES ('LB14 Panel') RETURNING id`,
    );
    for (const [index, testId] of [neut, lymph, total].entries()) {
      await query(
        `INSERT INTO lab_report_tests (report_id, test_id, sequence) VALUES ($1, $2, $3)`,
        [report.id, testId, index + 1],
      );
    }
    await query(
      `INSERT INTO lab_report_sample_types SELECT $1, id FROM lab_sample_types WHERE suffix = 'S'`,
      [report.id],
    );
    const key = generateBridgeKey();
    const lab = await one(
      `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, last_heartbeat_at)
       VALUES ('LB14 Lab PC', $1, $2, now()) RETURNING id`,
      [key.prefix, key.hash],
    );
    ids.key = key.key;
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, mode, link_state)
         VALUES ($1, $2, 'LB14 c311', 'tcp-server', '5114', 'results_only', 'connected')
         RETURNING id`,
        [lab.id, ids.model],
      )
    ).id;
    await addPatient("LB14 Asha", "P_991401");
    await addPatient("LB14 Bina", "P_991402");
    await addPatient("LB14 Charu", "P_991403");
  });

  test.afterAll(cleanUp);

  test("1. a calculated test names what it waits for, then shows its value and range", async () => {
    await upload("P_991401-S", [["9141", "60.5"]]);
    const [waiting] = (await pendingTube("P_991401-S")).calculated;
    expect(waiting).toMatchObject({ value: null, missing: ["LB14 Lymphocyte"], flag: null });

    await upload("P_991401-S", [["9142", "35.5"]]);
    const tube = await pendingTube("P_991401-S");
    expect(tube.calculated).toHaveLength(1);
    expect(tube.calculated[0]).toMatchObject({
      testName: "LB14 DLC 100",
      value: 96,
      flag: "L",
      refRange: "99 - 101",
      formula: "LB14 Neutrophil + LB14 Lymphocyte",
      missing: [],
    });
    expect(tube.results[0].measuredAt).toBe("2026-01-05T12:13:00.000Z");
  });

  test("2. the card shows the calculated row, formula and code tips, and the compact view stays on", async ({
    page,
  }) => {
    await upload("P_991402-S", [
      ["9141", "60"],
      ["9142", "40"],
    ]);
    await upload("P_991403-S", [
      ["9141", "55", { alarms: ["Samp.S"] }],
      ["9142", "45"],
    ]);
    await loginAs(page, "lab_admin");
    await page.goto(REVIEW_PAGE);
    const asha = page.getByRole("region", { name: "Tube P_991401-S for LB14 Asha" });
    const total = asha.getByRole("row", { name: /LB14 DLC 100/ });
    await expect(total).toContainText("96");
    await expect(total).toContainText("Low");
    await expect(total.getByRole("checkbox")).toHaveCount(0);
    await total.getByRole("button", { name: "About LB14 DLC 100" }).hover();
    await expect(page.getByRole("tooltip")).toContainText("LB14 Neutrophil + LB14 Lymphocyte");
    await expect(asha).not.toContainText("9141");
    await asha.getByRole("button", { name: "About LB14 Neutrophil" }).hover();
    await expect(page.getByRole("tooltip")).toContainText("9141");
    await expect(page.getByRole("tooltip")).toContainText("LB14 c311");
    await expect(asha.getByRole("columnheader", { name: "Analyzer" })).toHaveCount(0);
    await page.screenshot({ path: "e2e/.artifacts/lb14-normal.png", fullPage: true });

    await page.getByLabel("Compact view").check();
    await expect(asha.getByRole("table")).toHaveCount(0);
    await expect(asha).toContainText("LB14 Asha");
    await expect(asha).toContainText("P_991401");
    await expect(asha).not.toContainText("60.5");
    await page.reload();
    await expect(page.getByLabel("Compact view")).toBeChecked();
    const charu = page.getByRole("region", { name: "Tube P_991403-S for LB14 Charu" });
    await expect(charu).toContainText("1 not ready");
    await charu.getByLabel("Select LB14 Charu, tube P_991403-S").check();
    await expect(page.getByRole("status").first()).toContainText("1 result for 1 patient selected");
    await page.screenshot({ path: "e2e/.artifacts/lb14-compact.png", fullPage: true });
    await asha.getByRole("button", { name: /^Show values for LB14 Asha/ }).click();
    await expect(asha.getByRole("button", { name: "Edit LB14 Neutrophil" })).toBeVisible();
    await asha.getByRole("button", { name: /^Hide values for LB14 Asha/ }).click();
    await expect(asha.getByRole("table")).toHaveCount(0);
  });

  test("3. verify all ready takes every patient, leaves alarmed values and keeps the ones that fail", async ({
    page,
  }) => {
    await query(`UPDATE giniflow_lab_orders SET payment_status = 'pending' WHERE id = $1`, [
      ids.orders["LB14 Bina"],
    ]);
    await loginAs(page, "lab_admin");
    await page.goto(REVIEW_PAGE);
    const bar = page.getByRole("group", { name: "Verify several patients" });
    await expect(bar).toContainText("1 result not ready");

    const charu = page.getByRole("region", { name: "Tube P_991403-S for LB14 Charu" });
    await charu.getByLabel("Select LB14 Neutrophil").check();
    await expect(bar.getByRole("status")).toContainText("cannot be verified together");
    await expect(bar.getByRole("button", { name: /^Verify/ })).toBeDisabled();
    await charu.getByLabel("Select LB14 Neutrophil").uncheck();

    await page.getByLabel("Select every result on tube P_991401-S").check();
    await page.getByLabel("Select every result on tube P_991402-S").check();
    await expect(bar.getByRole("status")).toContainText("4 results for 2 patients selected");
    await page.getByLabel(/^Select all ready/).check();
    await expect(bar.getByRole("status")).toContainText("5 results for 3 patients selected");
    await page.getByLabel(/^Select all ready/).uncheck();

    await bar.getByRole("button", { name: "Verify all ready (5)" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Verify 5 results for 3 patients?");
    for (const name of ["LB14 Asha", "LB14 Bina", "LB14 Charu"]) {
      await expect(dialog).toContainText(name);
    }
    await page.screenshot({ path: "e2e/.artifacts/lb14-dialog.png" });
    await dialog.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(dialog).toContainText("Payment is not cleared for this order");
    await expect(dialog).toContainText("Verify 2 results for LB14 Bina?");
    expect(await savedFor("LB14 Asha")).toEqual({
      "LB14 Neutrophil": 60.5,
      "LB14 Lymphocyte": 35.5,
      "LB14 DLC 100": 96,
    });
    expect(await savedFor("LB14 Bina")).toEqual({});
    expect(await savedFor("LB14 Charu")).toEqual({ "LB14 Lymphocyte": 45 });

    await query(`UPDATE giniflow_lab_orders SET payment_status = 'paid' WHERE id = $1`, [
      ids.orders["LB14 Bina"],
    ]);
    await dialog.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect((await savedFor("LB14 Bina"))["LB14 DLC 100"]).toBe(100);
    await expect(charu.getByRole("row", { name: /LB14 DLC 100/ })).toContainText("100");
    await expect(charu.getByLabel("Select LB14 Neutrophil")).toBeVisible();
  });

  test("4. results that could not be matched are ticked and rejected together", async ({
    page,
  }) => {
    for (const barcode of ["LB14-LOST1", "LB14-LOST2"]) {
      await upload(barcode, [
        ["9141", "50"],
        ["9142", "30"],
      ]);
    }
    await loginAs(page, "lab_admin");
    await page.goto(REVIEW_PAGE);
    const list = page.getByRole("region", { name: "Results Scribe could not match" });
    await expect(list.getByRole("button", { name: "Reject selected" })).toBeDisabled();
    await expect(list.getByRole("columnheader", { name: "Analyzer" })).toHaveCount(0);
    await list
      .getByRole("button", { name: /^About .*(9141|Neutrophil)/ })
      .first()
      .hover();
    await expect(page.getByRole("tooltip")).toContainText("LB14 c311");
    await list.getByLabel("Select every result that could not be matched").check();
    await list.getByLabel("Select code 9142 on tube LB14-LOST2").uncheck();
    await list.getByRole("button", { name: "Reject 3 selected" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Reject 3 results on 2 tubes?");
    const reject = dialog.getByRole("button", { name: "Reject", exact: true });
    await expect(reject).toBeDisabled();
    await dialog.getByLabel("Reason (required)").fill("LB14 old barcodes");
    await page.screenshot({ path: "e2e/.artifacts/lb14-unmatched.png" });
    await reject.click();
    await expect(dialog).toHaveCount(0);
    const { rows } = await query(
      `SELECT accession_no, host_code, status, rejected_reason FROM lab_analyzer_results
        WHERE accession_no LIKE 'LB14-LOST%' ORDER BY accession_no, host_code`,
    );
    const gone = { status: "rejected", rejected_reason: "LB14 old barcodes" };
    expect(rows).toEqual([
      { accession_no: "LB14-LOST1", host_code: "9141", ...gone },
      { accession_no: "LB14-LOST1", host_code: "9142", ...gone },
      { accession_no: "LB14-LOST2", host_code: "9141", ...gone },
      { accession_no: "LB14-LOST2", host_code: "9142", status: "unmatched", rejected_reason: null },
    ]);
  });
});
