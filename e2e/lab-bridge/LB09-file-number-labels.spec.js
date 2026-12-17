import { test, expect, request } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { processIntake } = await import("../../server/services/labBridge/process.js");

const ids = { patients: {}, orders: [], visits: [] };
const TESTS = [
  ["LB09 Glucose", "mg/dL", "767"],
  ["LB09 Urea", "mg/dL", "418"],
];

async function bridge(method, path, data) {
  const api = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { "x-bridge-key": ids.key },
  });
  const response = await api[method](`/api/lab-bridge${path}`, data ? { data } : {});
  const body = await response.json().catch(() => null);
  await api.dispose();
  return { status: response.status(), body };
}

async function upload(sampleId, entries) {
  const { body } = await bridge("post", "/results", {
    idempotencyKey: `lb09-${Math.random().toString(36).slice(2, 12)}`,
    analyzerId: ids.analyzer,
    sample: {
      sampleId,
      qc: false,
      reportedAt: `${new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)}T10:00:00`,
      results: entries.map(([code, value, more = {}]) => ({
        code,
        value,
        numeric: Number(value),
        unit: "mg/dL",
        rerun: false,
        alarms: [],
        ...more,
      })),
    },
  });
  return processIntake(body.intakeId);
}

async function review(role, method, path, data) {
  const api = await apiAs(role);
  const response = await api[method](`/api/lab-analyzer-review${path}`, data ? { data } : {});
  const body = await response.json();
  await api.dispose();
  return { status: response.status(), body };
}

const tubeFor = async (barcode) =>
  (await review("lab_admin", "get", "/pending")).body.tubes.find((t) => t.accession === barcode);

async function patient(name, fileNo) {
  const id = (
    await one(
      `INSERT INTO patients (name, file_no, sex, age) VALUES ($1, $2, 'Female', 50) RETURNING id`,
      [name, fileNo],
    )
  ).id;
  const visit = (
    await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date)
       VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date) RETURNING id`,
      [id],
    )
  ).id;
  ids.visits.push(visit);
  return { id, visit };
}

async function order(visit, testNames) {
  const id = (
    await one(
      `INSERT INTO giniflow_lab_orders (visit_id, kind, payment_status) VALUES ($1, 'lab', 'paid') RETURNING id`,
      [visit],
    )
  ).id;
  for (const name of testNames) {
    await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
      id,
      name,
    ]);
  }
  ids.orders.push(id);
  return id;
}

const cleanUp = async () => {
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB09%')`,
  );
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB09%')`,
  );
  await query(`DELETE FROM lab_sample_aliases WHERE barcode LIKE '%P\\_9909%'`);
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB09'`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB09%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB09%'`);
  await query(
    `DELETE FROM lab_results WHERE patient_id IN (SELECT id FROM patients WHERE name LIKE 'LB09%')`,
  );
  await query(
    `DELETE FROM giniflow_lab_orders WHERE visit_id IN (SELECT v.id FROM giniflow_visits v JOIN patients p ON p.id = v.patient_id WHERE p.name LIKE 'LB09%')`,
  );
  await query(
    `DELETE FROM giniflow_visits WHERE patient_id IN (SELECT id FROM patients WHERE name LIKE 'LB09%')`,
  );
  await query(`DELETE FROM patients WHERE name LIKE 'LB09%'`);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB09%'`);
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB09%'`);
};

test.describe
  .serial("LB09 tubes labelled outside Scribe: file number, case number, link by hand", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-c311'`)).id;
    const serum = (await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`)).id;
    for (const [name, unit, code] of TESTS) {
      const testId = (
        await one(
          `INSERT INTO lab_test_catalog (name, unit, input_type) VALUES ($1, $2, 'numeric') RETURNING id`,
          [name, unit],
        )
      ).id;
      const report = await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [
        name,
      ]);
      await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
        report.id,
        testId,
      ]);
      await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report.id, serum]);
      await query(
        `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, unit, notes)
         VALUES ($1, $2, $3, $4, 'LB09')`,
        [model, code, testId, unit],
      );
    }
    const key = generateBridgeKey();
    const lab = await one(
      `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, last_heartbeat_at)
       VALUES ('LB09 Lab PC', $1, $2, now()) RETURNING id`,
      [key.prefix, key.hash],
    );
    ids.key = key.key;
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers
           (bridge_id, model_id, name, transport, port, baud, data_bits, parity, stop_bits, mode)
         VALUES ($1, $2, 'LB09 c311', 'serial', 'COM9', 9600, 8, 'none', 1, 'host_query')
         RETURNING id`,
        [lab.id, model],
      )
    ).id;
    const single = await patient("LB09 One Order", "P_990901");
    ids.patients.single = single.id;
    ids.singleOrder = await order(single.visit, ["LB09 Glucose", "LB09 Urea"]);
    const busy = await patient("LB09 Two Orders", "P_990902");
    ids.patients.busy = busy.id;
    ids.busyOrders = [
      await order(busy.visit, ["LB09 Glucose"]),
      await order(busy.visit, ["LB09 Glucose", "LB09 Urea"]),
    ];
    await patient("LB09 Twin A", "P_990903");
    await patient("LB09 Twin B", "p_990903");
  });

  test.afterAll(cleanUp);

  test("1. a P_ label with one open order is matched to that patient and remembered", async () => {
    const lookup = await bridge("get", `/orders/P_990901-S?analyzer=${ids.analyzer}`);
    expect(lookup.status).toBe(200);
    expect(lookup.body).toMatchObject({ found: true, reply: "order" });
    expect(lookup.body.tests.map((t) => t.code).sort()).toEqual(["418", "767"]);

    await upload("P_990901-S", [
      ["767", "98"],
      ["418", "31"],
    ]);
    const tube = await tubeFor("P_990901-S");
    expect(tube.patient).toMatchObject({ name: "LB09 One Order", fileNo: "P_990901" });
    expect(tube.labOrderId).toBe(ids.singleOrder);
    expect(tube.matchMethod).toBe("file_no");
    expect(tube.results.map((r) => [r.testName, r.value, r.blocked]).sort()).toEqual([
      ["LB09 Glucose", "98", null],
      ["LB09 Urea", "31", null],
    ]);
    const alias = await one(`SELECT method FROM lab_sample_aliases WHERE barcode = 'P_990901-S'`);
    expect(alias.method).toBe("file_no");
  });

  test("2. a rerun of the same tube goes to the same tube through the saved link", async () => {
    await upload("P_990901-S", [["767", "101", { rerun: true }]]);
    const tube = await tubeFor("P_990901-S");
    const glucose = tube.results.find((r) => r.testName === "LB09 Glucose");
    expect(glucose).toMatchObject({ value: "101", earlierRuns: 1 });
  });

  test("3. a patient with two open orders for the test is not guessed", async () => {
    await upload("P_990902", [["767", "120"]]);
    const tube = await tubeFor("P_990902");
    expect(tube.patient).toBeNull();
    expect(tube.results[0].reason).toMatch(/2 open lab orders/);
    const lookup = await bridge("get", `/orders/P_990902?analyzer=${ids.analyzer}`);
    expect(lookup.body).toMatchObject({ found: false, tests: [] });
  });

  test("4. a file number shared by two patients or unknown is not guessed", async () => {
    await upload("P_990903-S", [["767", "88"]]);
    expect((await tubeFor("P_990903-S")).results[0].reason).toMatch(/more than one patient/);
    await upload("XX-P_990999", [["767", "77"]]);
    expect((await tubeFor("XX-P_990999")).results[0].reason).toMatch(
      /No patient has file number P_990999/,
    );
    await upload("ABC123", [["767", "66"]]);
    expect((await tubeFor("ABC123")).results[0].reason).toMatch(/Link it to a patient by hand/);
  });
  test("5. a lab admin links a tube by hand; it goes to review with the badge", async () => {
    const lab = await review("lab", "post", "/link", {
      barcode: "P_990902",
      orderId: ids.busyOrders[1],
    });
    expect(lab.status).toBe(403);
    const search = await review("lab_admin", "get", "/link-candidates?q=P_990902");
    const found = search.body.patients.find((p) => p.fileNo === "P_990902");
    expect(found.orders.map((o) => o.ref).sort()).toEqual([...ids.busyOrders].sort());
    const linked = await review("lab_admin", "post", "/link", {
      barcode: "P_990902",
      orderId: ids.busyOrders[1],
    });
    expect(linked.status).toBe(200);
    expect(linked.body.resolved).toBe(1);
    const tube = await tubeFor("P_990902");
    expect(tube.patient.name).toBe("LB09 Two Orders");
    expect(tube.labOrderId).toBe(ids.busyOrders[1]);
    expect(tube.matchMethod).toBe("manual");
    const again = await review("lab_admin", "post", "/link", {
      barcode: "P_990902",
      orderId: ids.busyOrders[0],
    });
    expect(again.status).toBe(409);
    const audit = await one(
      `SELECT action FROM lab_catalog_audit WHERE entity = 'sample_alias' AND entity_id = 'P_990902'`,
    );
    expect(audit.action).toBe("link");
  });

  test("6. linking from the lab station screen", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab?view=analyzer");
    const unmatched = page.getByRole("table", { name: "Unmatched results" });
    const row = unmatched.getByRole("row", { name: /ABC123/ });
    await row.getByRole("button", { name: "Link to patient" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Link tube ABC123 to a patient")).toBeVisible();
    await dialog
      .getByPlaceholder("Search by patient name, file no, Health ID or phone")
      .fill("LB09 One");
    await dialog.getByRole("radio").first().check();
    await expect(dialog.getByRole("status")).toContainText("LB09 One Order");
    await dialog.getByRole("button", { name: "Link tube" }).click();
    await expect(dialog).toHaveCount(0);
    const tube = page.getByRole("region", { name: "Tube ABC123 for LB09 One Order" });
    await expect(tube.getByText("Linked by hand")).toBeVisible();
    await expect(tube.getByText("File P_990901", { exact: false })).toBeVisible();
  });
});
