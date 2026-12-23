import { test, expect, request } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { processIntake } = await import("../../server/services/labBridge/process.js");

const patient = PATIENTS.general;
const ids = {};

async function upload(entries) {
  const api = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { "x-bridge-key": ids.key },
  });
  const response = await api.post("/api/lab-bridge/results", {
    data: {
      idempotencyKey: `lb05-${Math.random().toString(36).slice(2, 12)}`,
      analyzerId: ids.analyzer,
      sample: {
        sampleId: ids.accession,
        qc: false,
        results: entries.map(([code, value]) => ({
          code,
          value,
          numeric: Number(value),
          alarms: [],
        })),
      },
    },
  });
  const body = await response.json();
  await api.dispose();
  await processIntake(body.intakeId);
}

const cleanUp = async () => {
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB05%')`,
  );
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB05%')`,
  );
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB05'`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB05%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB05%'`);
  await query(`DELETE FROM lab_results WHERE patient_id = $1 AND test_name LIKE 'LB05%'`, [
    patient.id,
  ]);
  if (ids.order) await query(`DELETE FROM giniflow_lab_orders WHERE id = $1`, [ids.order]);
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB05%'`);
  await query(
    `DELETE FROM lab_test_ranges WHERE test_id IN (SELECT id FROM lab_test_catalog WHERE name LIKE 'LB05%')`,
  );
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB05%'`);
};

test.describe.serial("LB05 processing room: analyzer results tab", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`)).id;
    const serum = (await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`)).id;
    const tests = {};
    for (const name of ["LB05 TSH", "LB05 Prolactin"]) {
      tests[name] = (
        await one(
          `INSERT INTO lab_test_catalog (name, unit, input_type) VALUES ($1, 'x', 'numeric') RETURNING id`,
          [name],
        )
      ).id;
      const report = await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [
        name,
      ]);
      await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
        report.id,
        tests[name],
      ]);
      await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report.id, serum]);
    }
    await query(
      `INSERT INTO lab_test_ranges (test_id, min_value, max_value, max_critical) VALUES ($1, 0.27, 4.2, 50)`,
      [tests["LB05 TSH"]],
    );
    await query(
      `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes)
       VALUES ($1, '820', $2, 'LB05'), ($1, '131', $3, 'LB05')`,
      [model, tests["LB05 TSH"], tests["LB05 Prolactin"]],
    );
    const key = generateBridgeKey();
    const bridge = await one(
      `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, last_heartbeat_at)
       VALUES ('LB05 Lab PC', $1, $2, now()) RETURNING id`,
      [key.prefix, key.hash],
    );
    ids.key = key.key;
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, mode, link_state, last_seen_at)
         VALUES ($1, $2, 'LB05 e411', 'tcp-server', '5105', 'results_only', 'connected', now()) RETURNING id`,
        [bridge.id, model],
      )
    ).id;
    const existing = await query(
      `SELECT id FROM giniflow_visits WHERE patient_id = $1 AND visit_date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
      [patient.id],
    );
    const visit =
      existing.rows[0]?.id ||
      (ids.visit = (
        await one(
          `INSERT INTO giniflow_visits (patient_id, visit_date) VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date) RETURNING id`,
          [patient.id],
        )
      ).id);
    ids.order = (
      await one(
        `INSERT INTO giniflow_lab_orders (visit_id, kind, payment_status) VALUES ($1, 'lab', 'paid') RETURNING id`,
        [visit],
      )
    ).id;
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, 'LB05 TSH'), ($1, 'LB05 Prolactin')`,
      [ids.order],
    );
    const lab = await apiAs("lab");
    const plan = await (
      await lab.post(`/api/giniflow/stations/lab/labels/order/${ids.order}/prepare`)
    ).json();
    await lab.dispose();
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'sample_received' WHERE id = $1`, [
      ids.order,
    ]);
    ids.accession = plan.samples.find((s) => s.sampleType.suffix === "S").accessionNo;
    await upload([
      ["820", "61.0"],
      ["131", "12.5"],
    ]);
  });

  test.afterAll(cleanUp);

  test("1. the tab shows the patient, the tube, a critical flag, and settings show the analyzer link", async ({
    page,
  }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab?view=analyzer");
    await expect(page.getByRole("tab", { name: /Analyzer results/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const tube = page.getByRole("region", { name: `Tube ${ids.accession} for ${patient.name}` });
    await expect(tube).toContainText(`File ${patient.file_no}`);
    await expect(tube).not.toContainText("Health ID");
    const tsh = tube.getByRole("row", { name: /LB05 TSH/ });
    await expect(tsh).toContainText("61.0");
    await expect(tsh).toContainText("Critical high");
    await expect(page.getByRole("list", { name: "Analyzer connections" })).toHaveCount(0);
    await page.goto("/settings/lab/analyzers");
    await expect(page.getByRole("list", { name: "Analyzer connections" })).toContainText(
      "LB05 e411",
    );
    await expect(page.getByRole("list", { name: "Analyzer connections" })).toContainText(
      "Connected",
    );
  });

  test("1b. the collection room has no analyzer tab and old links open the processing room", async ({
    page,
  }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab/collection?view=analyzer");
    await expect(page.getByRole("tab", { name: "Today's queue" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByRole("tab", { name: /Analyzer results/ })).toHaveCount(0);
    await page.goto("/giniflow/station/lab?view=analyzer");
    await expect(page).toHaveURL(/\/giniflow\/station\/lab\/processing\?view=analyzer/);
  });

  test("1c. the edit popup shows the patient without the Health ID and keeps details behind the info icon", async ({
    page,
  }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab/processing?view=analyzer");
    const tube = page.getByRole("region", { name: `Tube ${ids.accession} for ${patient.name}` });
    await tube.getByRole("button", { name: "Edit LB05 Prolactin" }).click();
    const popup = page.getByRole("dialog");
    await expect(popup).toContainText(patient.name);
    await expect(popup).toContainText(`File ${patient.file_no}`);
    await expect(popup).toContainText(`Tube ${ids.accession}`);
    await expect(popup).not.toContainText("Health ID");
    await popup.getByRole("button", { name: "About this result" }).hover();
    await expect(page.getByRole("tooltip")).toContainText("your name are saved");
    await expect(page.getByRole("tooltip")).toContainText("Analyzer");
    await popup.getByLabel("New value (required)").hover();
    const save = popup.getByRole("button", { name: "Save value" });
    await expect(save).toBeDisabled();
    await popup.getByLabel("New value (required)").fill("abc");
    await expect(popup.getByRole("alert")).toContainText("Enter a number");
    await popup.getByLabel("New value (required)").fill("12.5");
    await popup.getByLabel("Reason (required)").fill("Read from the analyzer screen");
    await expect(popup.getByRole("status")).toContainText("different from the current one");
    await expect(save).toBeDisabled();
    await popup.getByLabel("New value (required)").fill("14.2");
    await save.click();
    await expect(popup).toHaveCount(0);
    await expect(tube.getByRole("row", { name: /LB05 Prolactin/ })).toContainText("14.2");
  });

  test("2. rejecting needs a reason; verifying names the patient and writes the record", async ({
    page,
  }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab?view=analyzer");
    const tube = page.getByRole("region", { name: `Tube ${ids.accession} for ${patient.name}` });
    await tube.getByLabel("Select LB05 Prolactin").check();
    await tube.getByRole("button", { name: "Reject selected" }).click();
    const reject = page.getByRole("button", { name: "Reject", exact: true });
    await expect(reject).toBeDisabled();
    await page.getByLabel("Reason (required)").fill("Lipaemic sample");
    await reject.click();
    await expect(tube.getByRole("row", { name: /LB05 Prolactin/ })).toHaveCount(0);

    await tube.getByLabel("Select LB05 TSH").check();
    await tube.getByRole("button", { name: "Verify 1 selected" }).click();
    await expect(page.getByText(`Verify 1 result for ${patient.name}?`)).toBeVisible();
    await expect(page.getByText(`Health ID ${patient.health_id}`).last()).toBeVisible();
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(tube).toHaveCount(0);
    const saved = await one(
      `SELECT result::text AS result, flag, is_critical FROM lab_results WHERE patient_id = $1 AND test_name = 'LB05 TSH'`,
      [patient.id],
    );
    expect(saved).toEqual({ result: "61", flag: "H", is_critical: true });
  });
});
