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
  ["LB10 Glucose", "mg/dL", "767"],
  ["LB10 Urea", "mg/dL", "418"],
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
    idempotencyKey: `lb10-${Math.random().toString(36).slice(2, 12)}`,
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
    `DELETE FROM lab_analyzer_qc_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB10%')`,
  );
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB10%')`,
  );
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB10%')`,
  );
  await query(`DELETE FROM lab_sample_aliases WHERE barcode LIKE '%P\\_9910%'`);
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB10'`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB10%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB10%'`);
  await query(
    `DELETE FROM lab_results WHERE patient_id IN (SELECT id FROM patients WHERE name LIKE 'LB10%')`,
  );
  await query(
    `DELETE FROM giniflow_lab_orders WHERE visit_id IN (SELECT v.id FROM giniflow_visits v JOIN patients p ON p.id = v.patient_id WHERE p.name LIKE 'LB10%')`,
  );
  await query(
    `DELETE FROM giniflow_visits WHERE patient_id IN (SELECT id FROM patients WHERE name LIKE 'LB10%')`,
  );
  await query(`DELETE FROM patients WHERE name LIKE 'LB10%'`);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB10%'`);
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB10%'`);
};

test.describe.serial("LB10 values that must not be verified blindly", () => {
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
         VALUES ($1, $2, $3, $4, 'LB10')`,
        [model, code, testId, unit],
      );
    }
    const key = generateBridgeKey();
    const lab = await one(
      `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, last_heartbeat_at)
       VALUES ('LB10 Lab PC', $1, $2, now()) RETURNING id`,
      [key.prefix, key.hash],
    );
    ids.key = key.key;
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers
           (bridge_id, model_id, name, transport, port, baud, data_bits, parity, stop_bits, mode,
            link_state)
         VALUES ($1, $2, 'LB10 c311', 'serial', 'COM8', 9600, 8, 'none', 1, 'results_only',
                 'connected')
         RETURNING id`,
        [lab.id, model],
      )
    ).id;
    const one1 = await patient("LB10 Patient", "P_991001");
    ids.order = await order(one1.visit, ["LB10 Glucose", "LB10 Urea"]);
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'sample_received' WHERE id = $1`, [
      ids.order,
    ]);
  });

  test.afterAll(cleanUp);

  test("1. a different unit, an empty value and an alarm are caught", async () => {
    await upload("P_991001-S", [
      ["767", "5.4", { unit: "mmol/L" }],
      ["418", null, { numeric: null }],
    ]);
    const tube = await tubeFor("P_991001-S");
    const glucose = tube.results.find((r) => r.testName === "LB10 Glucose");
    const urea = tube.results.find((r) => r.testName === "LB10 Urea");
    expect(glucose.blocked).toMatch(/sent the unit mmol\/L but the code list says mg\/dL/);
    expect(glucose.analyzerUnit).toBe("mmol/L");
    expect(urea.blocked).toMatch(/sent no value/);
    for (const r of [glucose, urea]) {
      const out = await review("lab_admin", "post", "/verify", { ids: [r.id] });
      expect(out.status).toBe(409);
    }
    await review("lab_admin", "post", "/reject", {
      ids: [glucose.id, urea.id],
      reason: "LB10 wrong unit and empty value",
    });
  });

  test("2. an alarmed value needs a reason, which is kept", async () => {
    await upload("P_991001-S", [["767", "250", { alarms: ["Samp.S"] }]]);
    const tube = await tubeFor("P_991001-S");
    const glucose = tube.results.find((r) => r.testName === "LB10 Glucose");
    expect(glucose.blocked).toBeNull();
    expect(glucose.alarm).toMatch(/Samp\.S/);
    const bare = await review("lab_admin", "post", "/verify", { ids: [glucose.id] });
    expect(bare.status).toBe(409);
    expect(bare.body.code).toBe("needs_reason");
    const short = await review("lab_admin", "post", "/verify", {
      ids: [glucose.id],
      overrideReason: "ok",
    });
    expect(short.status).toBe(400);
    const done = await review("lab_admin", "post", "/verify", {
      ids: [glucose.id],
      overrideReason: "Rerun gave the same value",
    });
    expect(done.status).toBe(200);
    expect(done.body.verified).toBe(1);
    const saved = await one(
      `SELECT status, override_reason FROM lab_analyzer_results WHERE id = $1`,
      [glucose.id],
    );
    expect(saved).toEqual({ status: "verified", override_reason: "Rerun gave the same value" });
    const audit = await one(
      `SELECT action FROM lab_catalog_audit WHERE entity = 'analyzer_result' AND entity_id = $1`,
      [String(glucose.id)],
    );
    expect(audit.action).toBe("verify_anyway");
  });

  test("3. the bench shows whether QC ran today", async () => {
    const before = (await review("lab_admin", "get", "/status")).body.find(
      (a) => a.id === ids.analyzer,
    );
    expect(before.qcToday).toBe(0);
    const { body } = await bridge("post", "/results", {
      idempotencyKey: `lb10-qc-${Date.now()}`,
      analyzerId: ids.analyzer,
      sample: {
        sampleId: "PCCC1",
        qc: true,
        results: [{ code: "767", value: "100", numeric: 100 }],
      },
    });
    await processIntake(body.intakeId);
    const after = (await review("lab_admin", "get", "/status")).body.find(
      (a) => a.id === ids.analyzer,
    );
    expect(after.qcToday).toBe(1);
  });

  test("4. a cell count in another unit is accepted only when the multiplier fits", async () => {
    const model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-c311'`)).id;
    const addTest = async (name, unit, formula = null) =>
      (
        await one(
          `INSERT INTO lab_test_catalog (name, unit, input_type, formula)
           VALUES ($1, $2, 'numeric', $3) RETURNING id`,
          [name, unit, formula],
        )
      ).id;
    const addReport = async (name, testIds) => {
      const { id } = await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [
        name,
      ]);
      for (const testId of testIds) {
        await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
          id,
          testId,
        ]);
      }
      await query(
        `INSERT INTO lab_report_sample_types SELECT $1, id FROM lab_sample_types WHERE suffix = 'S'`,
        [id],
      );
    };
    const tlc = await addTest("LB10 TLC", "/mm3");
    const neut = await addTest("LB10 Neutrophil", "%");
    const lymph = await addTest("LB10 Lymphocyte", "%");
    const total = await addTest("LB10 DLC 100", null, `#${neut} + #${lymph}`);
    await addReport("LB10 CBC", [tlc, neut, lymph, total]);
    for (const [code, testId, unit, factor] of [
      ["9101", tlc, "/mm3", 1],
      ["9102", neut, "%", 1],
      ["9103", lymph, "%", 1],
    ]) {
      await query(
        `INSERT INTO lab_analyzer_test_map
           (model_id, host_code, lab_test_catalog_id, unit, value_factor, notes)
         VALUES ($1, $2, $3, $4, $5, 'LB10')`,
        [model, code, testId, unit, factor],
      );
    }
    const second = await patient("LB10 Count", "P_991002");
    ids.countPatient = second.id;
    ids.countOrder = await order(second.visit, ["LB10 CBC", "LB10 Glucose"]);
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'sample_received' WHERE id = $1`, [
      ids.countOrder,
    ]);
    const send = () =>
      upload("P_991002-S", [
        ["9101", "5.58", { unit: "10*3/uL" }],
        ["9102", "60.5", { unit: "%" }],
        ["9103", "39.5", { unit: "%" }],
      ]);
    const count = async () =>
      (await tubeFor("P_991002-S")).results.find((r) => r.testName === "LB10 TLC");

    await send();
    expect((await count()).blocked).toMatch(/sent the unit 10\*3\/uL/);

    await query(
      `UPDATE lab_analyzer_test_map SET value_factor = 1000 WHERE notes = 'LB10' AND host_code = '9101'`,
    );
    await send();
    const fixed = await count();
    expect(fixed.blocked).toBeNull();
    expect(Number(fixed.value)).toBe(5580);
  });

  test("5. a formula is worked out when its own test is complete, and again after a rerun", async () => {
    const verifyAll = async () => {
      const tube = await tubeFor("P_991002-S");
      return review("lab_admin", "post", "/verify", { ids: tube.results.map((r) => r.id) });
    };
    const savedValues = async () =>
      Object.fromEntries(
        (
          await query(
            `SELECT test_name, result::float AS result FROM lab_results WHERE patient_id = $1`,
            [ids.countPatient],
          )
        ).rows.map((r) => [r.test_name, r.result]),
      );
    const tube = await tubeFor("P_991002-S");
    const partial = await review("lab_admin", "post", "/verify", {
      ids: tube.results.filter((r) => r.testName !== "LB10 Lymphocyte").map((r) => r.id),
    });
    expect(partial.status).toBe(200);
    expect(await savedValues()).toEqual({ "LB10 TLC": 5580, "LB10 Neutrophil": 60.5 });

    const done = await verifyAll();
    expect(done.status).toBe(200);
    expect(done.body.completed).toEqual([]);
    expect((await savedValues())["LB10 DLC 100"]).toBe(100);

    await upload("P_991002-S", [["9102", "58.5", { unit: "%", rerun: true }]]);
    expect((await verifyAll()).status).toBe(200);
    expect((await savedValues())["LB10 DLC 100"]).toBe(98);
  });

  test("6. a value typed by hand over an analyzer error is verified with a reason", async () => {
    await upload("P_991001-S", [
      ["767", "260", { flag: "A", rerun: true }],
      ["418", null, { numeric: null, flag: "A", alarms: ["72"] }],
    ]);
    const find = async (name) =>
      (await tubeFor("P_991001-S")).results.find((r) => r.testName === name);
    const verify = (id, overrideReason) =>
      review("lab_admin", "post", "/verify", {
        ids: [id],
        ...(overrideReason && { overrideReason }),
      });
    const typeByHand = (id, value, was) =>
      review("lab_admin", "post", `/results/${id}/value`, {
        value,
        was,
        reason: "Read from the analyzer printout",
      });
    const glucose = await find("LB10 Glucose");
    const urea = await find("LB10 Urea");
    expect(glucose.blocked).toMatch(/reported an error/);
    expect(urea.blocked).toMatch(/sent no value/);
    expect((await verify(glucose.id, "Rerun gave the same value")).status).toBe(409);
    expect((await verify(urea.id, "Rerun gave the same value")).status).toBe(409);

    expect((await typeByHand(glucose.id, "261", "260")).status).toBe(200);
    expect((await typeByHand(urea.id, "31", "")).status).toBe(200);
    const typedGlucose = await find("LB10 Glucose");
    const typedUrea = await find("LB10 Urea");
    expect(typedGlucose).toMatchObject({ value: "261", blocked: null });
    expect(typedGlucose.alarm).toMatch(/typed by hand/);
    expect(typedUrea).toMatchObject({ value: "31", blocked: null });
    expect(typedUrea.alarm).toMatch(/Analyzer alarm 72/);

    for (const id of [glucose.id, urea.id]) {
      const bare = await verify(id);
      expect(bare.status).toBe(409);
      expect(bare.body.code).toBe("needs_reason");
      const done = await verify(id, "Run again on the backup analyzer");
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body.verified).toBe(1);
    }
    const saved = await query(
      `SELECT c.name, r.status, r.override_reason
         FROM lab_analyzer_results r JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
        WHERE r.id = ANY($1::bigint[]) ORDER BY c.name`,
      [[glucose.id, urea.id]],
    );
    expect(saved.rows).toEqual([
      {
        name: "LB10 Glucose",
        status: "verified",
        override_reason: "Run again on the backup analyzer",
      },
      {
        name: "LB10 Urea",
        status: "verified",
        override_reason: "Run again on the backup analyzer",
      },
    ]);
    const onRecord = await query(
      `SELECT test_name, result::float AS result FROM lab_results
        WHERE patient_id = (SELECT id FROM patients WHERE file_no = 'P_991001') ORDER BY test_name`,
    );
    expect(onRecord.rows).toEqual([
      { test_name: "LB10 Glucose", result: 261 },
      { test_name: "LB10 Urea", result: 31 },
    ]);
  });
});
