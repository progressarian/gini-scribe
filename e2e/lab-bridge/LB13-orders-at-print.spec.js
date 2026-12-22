import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, request } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { Bridge } from "../../lab-bridge/src/bridge/bridge.js";
import { checkLocalConfig } from "../../lab-bridge/src/bridge/localConfig.js";
import { ScribeClient } from "../../lab-bridge/src/bridge/scribeClient.js";
import { SimulatedAnalyzer } from "../../lab-bridge/src/sim/analyzer.js";
import { Cable } from "../../lab-bridge/src/sim/cable.js";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");

const FAST = { noResponseMs: 150, busyRetryMs: 20, contentionRetryMs: 15, receiveTimeoutMs: 150 };
const patient = PATIENTS.general;
const TESTS = {
  "LB13 Glucose": "717",
  "LB13 Creatinine": "690",
  "LB13 Amylase": "570",
  "LB13 HDL": "454",
  "LB13 LDL": "552",
  "LB13 Triglyceride": "781",
  "LB13 Cholesterol": "798",
  "LB13 VLDL": "963",
  "LB13 Iron": "661",
  "LB13 UIBC": "779",
  "LB13 TIBC": "961",
  "LB13 Sodium": "989",
  "LB13 Potassium": "990",
  "LB13 Chloride": "991",
};
const ids = {};
let lab = null;

const as = async (role, method, path, data) => {
  const api = await apiAs(role);
  const response = await api[method](`/api${path}`, data === undefined ? {} : { data });
  const type = response.headers()["content-type"] || "";
  return {
    status: response.status(),
    type,
    body: type.includes("json") ? await response.json() : null,
  };
};

const prepare = async (order) =>
  (await as("lab", "post", `/giniflow/stations/lab/labels/order/${order}/prepare`)).body;

const print = async (sample) => {
  const response = await as("lab", "post", "/giniflow/stations/lab/labels/print", {
    samples: [{ id: sample.id, copies: 1 }],
  });
  expect(response.status).toBe(200);
  expect(response.type).toContain("pdf");
};

const addTests = (order, names) =>
  query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) SELECT $1, unnest($2::text[])`,
    [order, names],
  );

async function newTube(...names) {
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, kind, urgency, payment_status, sample_status)
     VALUES ($1, 'lab', 'today', 'paid', 'paid') RETURNING id`,
    [ids.visit],
  );
  await addTests(id, names);
  return { order: id, sample: (await prepare(id)).samples[0] };
}

const sendsOf = async (accession) =>
  (
    await query(`SELECT * FROM lab_analyzer_order_sends WHERE accession_no = $1 ORDER BY id`, [
      accession,
    ])
  ).rows;

const received = (accession) =>
  lab.machine.batchOrders
    .filter((order) => order.sampleId === accession)
    .map((order) => order.tests.map((x) => x.code).sort());

async function startLabPc({ connected = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "gini-lb13-"));
  const cable = new Cable();
  const machine = connected
    ? new SimulatedAnalyzer(cable.b, { model: "c311", timers: FAST })
    : { batchOrders: [] };
  const local = checkLocalConfig(
    { scribeUrl: API_URL, bridgeKey: ids.key, allowedPorts: ["COM4"], dataDir: dir, mode: "full" },
    join(dir, "config.json"),
  );
  const quiet = () => {};
  const bridge = new Bridge({
    local,
    client: new ScribeClient({ ...local, timeoutMs: 5000 }),
    log: { info: quiet, warn: quiet, error: quiet },
    version: "0.7.0",
    lineOptions: {
      protocol: { timers: FAST },
      finishWaitMs: 500,
      open: async () => ({ stream: cable.a, close: quiet }),
    },
  });
  await bridge.start();
  lab = {
    bridge,
    machine,
    stop: async () => {
      await bridge.stop();
      rmSync(dir, { recursive: true, force: true });
      lab = null;
    },
  };
}

const cleanUp = async () => {
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB13%')`,
  );
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB13'`);
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB13%')`,
  );
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB13%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB13%'`);
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM giniflow_test_catalog WHERE test_name LIKE 'LB13%'`);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB13%'`);
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB13%'`);
};

test.describe.serial("LB13 printing a label sends the order to the machine", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const key = generateBridgeKey();
    ids.key = key.key;
    ids.bridge = (
      await one(
        `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, key_issued_at)
         VALUES ('LB13 Lab PC', $1, $2, now()) RETURNING id`,
        [key.prefix, key.hash],
      )
    ).id;
    const model = await one(`SELECT id, name FROM lab_analyzer_models WHERE code = 'cobas-c311'`);
    ids.model = model.name;
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, baud, data_bits, parity, stop_bits, mode)
         VALUES ($1, $2, 'LB13 c311', 'serial', 'COM4', 9600, 8, 'none', 1, 'host_query') RETURNING id`,
        [ids.bridge, model.id],
      )
    ).id;
    const serum = await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`);
    for (const [name, code] of Object.entries(TESTS)) {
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
      await query(
        `INSERT INTO giniflow_test_catalog (test_name, price, lab_report_id) VALUES ($1, 10, $2)`,
        [name, report.id],
      );
      await query(
        `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes)
         VALUES ($1, $2, $3, 'LB13')`,
        [model.id, code, param.id],
      );
    }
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
  });

  test.afterAll(async () => {
    await lab?.stop();
    await cleanUp();
  });

  test("1. a lab PC with the older program changes nothing: labels print, no order waits", async () => {
    const { sample } = await newTube("LB13 Glucose");
    await print(sample);
    expect(await sendsOf(sample.accessionNo)).toEqual([]);
  });

  test("2. adding tests sends nothing; printing sends the order straight away", async () => {
    await startLabPc();
    await expect
      .poll(
        async () =>
          (await one(`SELECT heartbeat FROM lab_bridges WHERE id = $1`, [ids.bridge])).heartbeat
            ?.takesOrders,
      )
      .toEqual([ids.analyzer]);
    const { order, sample } = await newTube("LB13 Glucose", "LB13 Creatinine");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(received(sample.accessionNo)).toEqual([]);
    const started = Date.now();
    await print(sample);
    await expect
      .poll(() => received(sample.accessionNo), { intervals: [50] })
      .toEqual([["690", "717"]]);
    expect(Date.now() - started).toBeLessThan(3000);
    await expect.poll(async () => (await sendsOf(sample.accessionNo))[0].status).toBe("sent");
    Object.assign(ids, { order, sample });
  });

  test("2b. Scribe shows the machine as connected only once it has answered", async () => {
    const bench = async () =>
      (await as("lab_admin", "get", "/lab-analyzer-review/status")).body.find(
        (a) => a.id === ids.analyzer,
      );
    await expect.poll(async () => (await bench()).contact).toBe("talking");
    expect((await bench()).heardAt).toBeTruthy();
    expect((await bench()).lastOrderAt).toBeTruthy();
    const entry = lab.bridge.activity.entries.find((e) => e.tube === ids.sample.accessionNo);
    expect(entry.names.sort()).toEqual(["LB13 Creatinine", "LB13 Glucose"]);
    expect(entry.status).toBe("sent");
  });

  test("3. a reprint is not sent again; an added test goes only when the label is printed", async () => {
    await print(ids.sample);
    await addTests(ids.order, ["LB13 Amylase"]);
    await prepare(ids.order);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(received(ids.sample.accessionNo)).toHaveLength(1);
    await print(ids.sample);
    await expect
      .poll(() => received(ids.sample.accessionNo))
      .toEqual([
        ["690", "717"],
        ["570", "690", "717"],
      ]);
  });

  test("4. a test that already has a result is left out", async () => {
    await query(
      `WITH i AS (
         INSERT INTO lab_bridge_intake (bridge_id, analyzer_id, idempotency_key, payload)
         VALUES ($1, $2, 'lb13-result-1', '{}') RETURNING id)
       INSERT INTO lab_analyzer_results (intake_id, result_index, analyzer_id, accession_no, sample_id, host_code, map_id, lab_test_catalog_id, status)
       SELECT i.id, 0, $2, $3, $4, '717', m.id, m.lab_test_catalog_id, 'pending'
         FROM i, lab_analyzer_test_map m WHERE m.notes = 'LB13' AND m.host_code = '717'`,
      [ids.bridge, ids.analyzer, ids.sample.accessionNo, ids.sample.id],
    );
    await query(
      `UPDATE giniflow_lab_order_tests SET status = 'cancelled' WHERE lab_order_id = $1 AND test_name = 'LB13 Amylase'`,
      [ids.order],
    );
    await prepare(ids.order);
    await print(ids.sample);
    await expect.poll(() => received(ids.sample.accessionNo).at(-1)).toEqual(["690"]);
  });

  test("4b. a calculated test is never ordered; the tests it is worked out from are", async () => {
    const cases = [
      [
        ["LB13 HDL", "LB13 LDL", "LB13 Triglyceride", "LB13 Cholesterol", "LB13 VLDL"],
        ["454", "552", "781", "798"],
      ],
      [["LB13 VLDL"], ["781"]],
      [["LB13 TIBC"], ["661", "779"]],
      [
        ["LB13 Iron", "LB13 UIBC", "LB13 TIBC", "LB13 Glucose"],
        ["661", "717", "779"],
      ],
      [
        ["LB13 Sodium", "LB13 Potassium", "LB13 Chloride"],
        ["989", "990", "991"],
      ],
    ];
    for (const [names, codes] of cases) {
      const { sample } = await newTube(...names);
      await print(sample);
      await expect.poll(() => received(sample.accessionNo)).toEqual([codes]);
      expect((await sendsOf(sample.accessionNo))[0].test_names.sort()).toEqual([...names].sort());
    }
  });

  test("4c. an order that still holds a calculated code goes without it when sent again", async () => {
    const { sample } = await newTube("LB13 Triglyceride", "LB13 VLDL");
    await query(
      `INSERT INTO lab_analyzer_order_sends (analyzer_id, sample_id, accession_no, host_codes, status, sent_at)
       VALUES ($1, $2, $3, '{781,963}', 'sent', now())`,
      [ids.analyzer, sample.id, sample.accessionNo],
    );
    const [old] = await sendsOf(sample.accessionNo);
    const again = await as("lab_admin", "post", `/lab-analyzer-review/sends/${old.id}/again`);
    expect(again.status).toBe(200);
    await expect.poll(() => received(sample.accessionNo)).toEqual([["781"]]);
  });

  test("4d. the machine's calculated value still arrives for review", async () => {
    const { sample } = await newTube("LB13 Triglyceride", "LB13 VLDL");
    const { processIntake } = await import("../../server/services/labBridge/process.js");
    const intake = await one(
      `INSERT INTO lab_bridge_intake (bridge_id, analyzer_id, idempotency_key, payload)
       VALUES ($1, $2, 'lb13-calculated', $3) RETURNING id`,
      [
        ids.bridge,
        ids.analyzer,
        {
          sample: {
            sampleId: sample.accessionNo,
            results: [
              { code: "781", value: "55", numeric: 55 },
              { code: "963", value: "11", numeric: 11 },
            ],
          },
        },
      ],
    );
    await processIntake(intake.id);
    const { rows } = await query(
      `SELECT host_code, status, value_numeric::float AS value FROM lab_analyzer_results
        WHERE intake_id = $1 ORDER BY host_code`,
      [intake.id],
    );
    expect(rows).toEqual([
      { host_code: "781", status: "pending", value: 55 },
      { host_code: "963", status: "pending", value: 11 },
    ]);
  });

  test("4e. the codes page marks a calculated code as never ordered", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/settings/lab/codes");
    await page
      .getByRole("group", { name: "Analyzer model" })
      .getByRole("button", { name: /cobas c 311/ })
      .click();
    const row = (name) => page.getByRole("row").filter({ hasText: name });
    await expect(row("LB13 VLDL")).toContainText("never ordered");
    await expect(row("LB13 Sodium")).not.toContainText("never ordered");
    await page.screenshot({ path: "e2e/.artifacts/LB13-calculated-code.png" });
  });

  test("5. a machine that does not answer keeps the order waiting, and a cancelled order never goes", async () => {
    await lab.stop();
    await startLabPc({ connected: false });
    const { sample } = await newTube("LB13 Glucose");
    await print(sample);
    await expect
      .poll(async () => {
        const [send] = await sendsOf(sample.accessionNo);
        return [send.status, send.attempts, send.problem];
      })
      .toEqual(["waiting", 1, "no_answer"]);
    ids.waiting = sample;
    await expect
      .poll(async () => {
        const { body } = await as("lab_admin", "get", "/lab-analyzer-review/status");
        return body.find((a) => a.id === ids.analyzer).contact;
      })
      .toBe("silent");
    const other = await newTube("LB13 Glucose");
    await lab.stop();
    await print(other.sample);
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'cancelled' WHERE id = $1`, [
      other.order,
    ]);
    await startLabPc();
    await expect
      .poll(async () => (await sendsOf(other.sample.accessionNo))[0].status)
      .toBe("cancelled");
    expect(received(other.sample.accessionNo)).toEqual([]);
  });

  test("6. another lab PC can neither read nor close these orders", async () => {
    const key = generateBridgeKey();
    await query(
      `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, key_issued_at) VALUES ('LB13 Other PC', $1, $2, now())`,
      [key.prefix, key.hash],
    );
    const api = await request.newContext({
      baseURL: API_URL,
      extraHTTPHeaders: { "x-bridge-key": key.key },
    });
    await query(
      `UPDATE lab_analyzer_order_sends SET next_try_at = now() + interval '1 hour' WHERE accession_no = $1`,
      [ids.waiting.accessionNo],
    );
    expect(await (await api.get("/api/lab-bridge/print-orders")).json()).toEqual({ orders: [] });
    const [send] = await sendsOf(ids.waiting.accessionNo);
    const closed = await api.post(`/api/lab-bridge/print-orders/${send.id}`, {
      data: { sent: true, codes: send.host_codes },
    });
    expect(await closed.json()).toEqual({ recorded: false });
    const vague = await api.post(`/api/lab-bridge/print-orders/${send.id}`, {
      data: { sent: false, codes: send.host_codes },
    });
    expect(vague.status()).toBe(400);
    await api.dispose();
    const denied = await as("reception", "post", `/lab-analyzer-review/sends/${send.id}/again`);
    expect(denied.status).toBe(403);
  });

  test("7. staff see what was sent, why one is waiting, and can send it again", async ({
    page,
  }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab?view=analyzer");
    await page.getByRole("tab", { name: "Orders sent" }).click();
    const table = page.getByRole("table", { name: "Orders sent to machines" });
    const row = (tube) => table.getByRole("row").filter({ hasText: tube });
    await expect(row(ids.sample.accessionNo).first()).toContainText("Sent to machine");
    await expect(row(ids.sample.accessionNo).first()).toContainText(patient.name);
    const waiting = row(ids.waiting.accessionNo);
    await expect(waiting).toContainText("Waiting to send");
    await expect(waiting).toContainText(
      "The machine did not answer. Check that Host Communication is on",
    );
    await expect(row(ids.sample.accessionNo).last()).toContainText("1 of 2 results received");
    await expect(row("Tests cancelled").getByRole("button")).toHaveCount(0);
    await page.screenshot({ path: "e2e/.artifacts/LB13-orders-sent.png", fullPage: true });
    await waiting.getByRole("button", { name: /again/ }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Send this order again?" });
    await expect(dialog).toContainText(ids.waiting.accessionNo);
    await page.screenshot({ path: "e2e/.artifacts/LB13-send-again.png" });
    await dialog.getByRole("button", { name: "Send again" }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => received(ids.waiting.accessionNo)).toEqual([["717"]]);
    await expect(waiting).toContainText("Sent to machine", { timeout: 10000 });
    await page.goto("/settings/lab/analyzers");
    const machine = page.getByRole("list", { name: "Analyzer connections" });
    await expect(machine).toContainText("Machine connected", { timeout: 20000 });
    await machine.getByRole("button").filter({ hasText: "Machine connected" }).first().hover();
    await expect(page.getByRole("tooltip")).toContainText("Machine last answered");
    await page.screenshot({ path: "e2e/.artifacts/LB13-connected.png" });
  });

  test("8. the print dialog says which machine gets the order", async ({ page }) => {
    await query(`DELETE FROM lab_analyzer_results WHERE analyzer_id = $1`, [ids.analyzer]);
    await query(`DELETE FROM giniflow_lab_orders WHERE visit_id = $1`, [ids.visit]);
    const { sample } = await newTube("LB13 Glucose");
    await loginAs(page, "lab");
    await page.goto("/giniflow/station/lab");
    await page.getByText(patient.name).first().click();
    await page
      .getByRole("button", { name: /Start collection/ })
      .last()
      .click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Print sample labels" });
    await expect(dialog).toContainText(sample.accessionNo);
    await expect(dialog).toContainText(`Printing also sends these tests to ${ids.model}`);
    await page.screenshot({ path: "e2e/.artifacts/LB13-print-dialog.png" });
  });
});
