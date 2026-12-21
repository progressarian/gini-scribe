import { test, expect, request } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");

const patient = PATIENTS.general;
const ids = { tests: {}, orders: [] };
const TESTS = ["LB12 Glucose", "LB12 TSH", "LB12 Shared", "LB12 Manual"];

const as = async (role, method, path, data) => {
  const api = await apiAs(role);
  const response = await api[method](`/api${path}`, data === undefined ? {} : { data });
  return { status: response.status(), body: await response.json().catch(() => null) };
};

async function bridgeGet(path) {
  const api = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { "x-bridge-key": ids.key },
  });
  const body = await (await api.get(`/api/lab-bridge${path}`)).json();
  await api.dispose();
  return body;
}

const scan = async (accession, analyzer) =>
  (await bridgeGet(`/orders/${accession}?analyzer=${analyzer}`)).tests.map((t) => t.code);

const label = (order, path = "prepare", data) =>
  as("lab", "post", `/giniflow/stations/lab/labels/order/${order}/${path}`, data);

const setRule = (name, modelIds, role = "lab_admin") =>
  as(role, "put", `/lab-analyzers/test-machines/${ids.tests[name]}`, { modelIds });

async function newTube(...names) {
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, kind) VALUES ($1, 'lab') RETURNING id`,
    [ids.visit],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) SELECT $1, unnest($2::text[])`,
    [id, names],
  );
  const plan = (await label(id)).body;
  return { order: id, plan, accession: plan.samples[0].accessionNo };
}

const scansOf = async (accession, count) => {
  await expect
    .poll(async () =>
      Number(
        (
          await one(
            `SELECT count(*) AS n FROM lab_analyzer_order_requests WHERE accession_no = $1`,
            [accession],
          )
        ).n,
      ),
    )
    .toBe(count);
  return (
    await query(`SELECT * FROM lab_analyzer_order_requests WHERE accession_no = $1 ORDER BY id`, [
      accession,
    ])
  ).rows;
};

const cleanUp = async () => {
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB12'`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB12%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB12%'`);
  await query(`DELETE FROM lab_case_test_machines WHERE test_name LIKE 'LB12%'`);
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM giniflow_test_catalog WHERE test_name LIKE 'LB12%'`);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB12%'`);
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB12%'`);
};

test.describe.serial("LB12 which machine runs each test", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const key = generateBridgeKey();
    ids.key = key.key;
    const bridge = await one(
      `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, key_issued_at)
       VALUES ('LB12 Lab PC', $1, $2, now()) RETURNING id`,
      [key.prefix, key.hash],
    );
    for (const [slot, code, port] of [
      ["e411", "cobas-e411", "COM3"],
      ["c311", "cobas-c311", "COM4"],
    ]) {
      const model = await one(`SELECT id FROM lab_analyzer_models WHERE code = $1`, [code]);
      const analyzer = await one(
        `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, baud, data_bits, parity, stop_bits, mode)
         VALUES ($1, $2, $3, 'serial', $4, 9600, 8, 'none', 1, 'host_query') RETURNING id`,
        [bridge.id, model.id, `LB12 ${slot}`, port],
      );
      ids[slot] = { model: model.id, analyzer: analyzer.id };
    }
    const serum = await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`);
    const codes = {
      "LB12 Glucose": [[ids.c311.model, "717"]],
      "LB12 TSH": [[ids.e411.model, "820"]],
      "LB12 Shared": [
        [ids.c311.model, "501"],
        [ids.e411.model, "502"],
      ],
      "LB12 Manual": [],
    };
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
      for (const [model, code] of codes[name]) {
        await query(
          `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes)
           VALUES ($1, $2, $3, 'LB12')`,
          [model, code, param.id],
        );
      }
    }
    ids.visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date) VALUES ($1, CURRENT_DATE) RETURNING id`,
        [patient.id],
      )
    ).id;
  });

  test.afterAll(cleanUp);

  test("1. one tube goes to both machines and each is sent only its own tests", async () => {
    const { plan, accession } = await newTube(...TESTS);
    expect(plan.samples).toHaveLength(1);
    expect(plan.testMachines["LB12 Glucose"]).toMatchObject({
      modelIds: [ids.c311.model],
      source: "codes",
    });
    expect(plan.withoutMachine.sort()).toEqual(["LB12 Manual", "LB12 Shared"]);
    expect(await scan(accession, ids.c311.analyzer)).toEqual(["717"]);
    expect(await scan(accession, ids.e411.analyzer)).toEqual(["820"]);
    const scans = await scansOf(accession, 2);
    expect(scans.map((s) => s.is_repeat)).toEqual([false, false]);
    expect(scans[0].unrouted_tests.sort()).toEqual(["LB12 Manual", "LB12 Shared"]);
  });

  test("2. the machine admin sets wins over the codes, and No machine sends nothing", async () => {
    expect((await setRule("LB12 Shared", [ids.e411.model], "lab")).status).toBe(403);
    expect((await setRule("LB12 Shared", [999999])).status).toBe(400);
    expect((await setRule("LB12 Shared", [ids.e411.model])).body.modelIds).toEqual([
      ids.e411.model,
    ]);
    expect((await setRule("LB12 TSH", [])).body.modelIds).toEqual([]);
    const { plan, accession } = await newTube(...TESTS);
    expect(plan.withoutMachine).toEqual(["LB12 Manual"]);
    expect(plan.testMachines["LB12 TSH"]).toMatchObject({ modelIds: [], source: "admin" });
    expect(await scan(accession, ids.c311.analyzer)).toEqual(["717"]);
    expect(await scan(accession, ids.e411.analyzer)).toEqual(["502"]);
    await setRule("LB12 TSH", null);
    expect(await scan(accession, ids.e411.analyzer)).toEqual(["502", "820"]);
    const audit = await one(
      `SELECT after FROM lab_catalog_audit WHERE entity = 'test_machine' AND entity_id = $1 ORDER BY id LIMIT 1`,
      [ids.tests["LB12 Shared"]],
    );
    expect(audit.after).toEqual({ name: "LB12 Shared", modelIds: [ids.e411.model] });
  });

  test("3. a choice at collection wins for that case only, unless kept for next time", async () => {
    const first = await newTube("LB12 Shared", "LB12 Manual");
    const chosen = await label(first.order, "machine", {
      testName: "LB12 Shared",
      modelIds: [ids.c311.model],
    });
    expect(chosen.status).toBe(200);
    expect(chosen.body.testMachines["LB12 Shared"].source).toBe("case");
    expect(chosen.body.remembered).toBe(false);
    expect(await scan(first.accession, ids.c311.analyzer)).toEqual(["501"]);
    expect(await scan(first.accession, ids.e411.analyzer)).toEqual([]);
    const other = await newTube("LB12 Shared");
    expect(await scan(other.accession, ids.e411.analyzer)).toEqual(["502"]);

    const kept = await label(first.order, "machine", {
      testName: "LB12 Manual",
      modelIds: [],
      remember: true,
    });
    expect(kept.body).toMatchObject({ remembered: true, withoutMachine: [] });
    expect((await newTube("LB12 Manual")).plan.withoutMachine).toEqual([]);
    expect(
      (await label(first.order, "machine", { testName: "LB12 Not here", modelIds: [] })).status,
    ).toBe(404);
    await setRule("LB12 Manual", null);
  });

  test("4. the same tube on the same machine again is sent and marked, a quick retry is not", async () => {
    const { accession } = await newTube("LB12 Glucose", "LB12 TSH");
    await scan(accession, ids.c311.analyzer);
    await scansOf(accession, 1);
    expect(await scan(accession, ids.c311.analyzer)).toEqual(["717"]);
    expect((await scansOf(accession, 2))[1].is_repeat).toBe(false);
    await query(
      `UPDATE lab_analyzer_order_requests SET requested_at = now() - interval '10 minutes' WHERE accession_no = $1`,
      [accession],
    );
    expect(await scan(accession, ids.e411.analyzer)).toEqual(["820"]);
    expect((await scansOf(accession, 3))[2].is_repeat).toBe(false);
    expect(await scan(accession, ids.c311.analyzer)).toEqual(["717"]);
    expect((await scansOf(accession, 4))[3].is_repeat).toBe(true);
    ids.repeated = accession;
  });

  test("5. the saved copy on the lab PC gives the same answer as Scribe", async () => {
    const { order, accession } = await newTube(...TESTS);
    await label(order, "machine", { testName: "LB12 Shared", modelIds: [ids.c311.model] });
    const { orders } = await bridgeGet("/orders");
    const copy = orders.find((o) => o.accession === accession).byModel;
    expect(copy["cobas-c311"].map((t) => t.code)).toEqual(await scan(accession, ids.c311.analyzer));
    expect(copy["cobas-e411"].map((t) => t.code)).toEqual(await scan(accession, ids.e411.analyzer));
    expect(copy["cobas-c311"].map((t) => t.code)).toEqual(["501", "717"]);
  });
});
