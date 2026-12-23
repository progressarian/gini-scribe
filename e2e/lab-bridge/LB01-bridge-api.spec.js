import { test, expect, request } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { processIntake, reresolveUnmatched } =
  await import("../../server/services/labBridge/process.js");

const patient = PATIENTS.general;
const ids = {};

const bridgeApi = (key) =>
  request.newContext({ baseURL: API_URL, extraHTTPHeaders: key ? { "x-bridge-key": key } : {} });

async function call(key, method, path, data) {
  const api = await bridgeApi(key);
  const response = await api[method](`/api/lab-bridge${path}`, data === undefined ? {} : { data });
  const body = await response.json().catch(() => null);
  await api.dispose();
  return { status: response.status(), body };
}

const results = (sampleId, entries, extra = {}) => ({
  idempotencyKey: `lb01-${sampleId.replace(/[^A-Za-z0-9]/g, "")}-${Math.random().toString(36).slice(2, 10)}`,
  analyzerId: ids.analyzer,
  sample: {
    sampleId,
    qc: false,
    reportedAt: "2026-12-09T10:15:00",
    results: entries.map(([code, value, more = {}]) => ({
      code,
      value,
      numeric: value === null ? null : Number(value),
      unit: "x",
      flag: "N",
      rerun: false,
      alarms: [],
      ...more,
    })),
    ...extra,
  },
});

async function bridge(name) {
  const key = generateBridgeKey();
  const row = await one(
    `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, key_issued_at)
     VALUES ($1, $2, $3, now()) RETURNING id`,
    [name, key.prefix, key.hash],
  );
  return { id: row.id, key: key.key };
}

const cleanUp = async () => {
  await query(
    `DELETE FROM lab_analyzer_qc_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB01%')`,
  );
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB01%')`,
  );
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB01%')`,
  );
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB01'`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB01%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB01%'`);
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB01%'`);
  await query(
    `DELETE FROM lab_test_ranges WHERE test_id IN (SELECT id FROM lab_test_catalog WHERE name LIKE 'LB01%')`,
  );
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB01%'`);
};

test.describe.serial("LB01 lab bridge API: orders out, results in", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const e411 = await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`);
    ids.model = e411.id;
    const serum = await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`);
    ids.tsh = (
      await one(
        `INSERT INTO lab_test_catalog (name, unit) VALUES ('LB01 TSH', 'uIU/mL') RETURNING id`,
      )
    ).id;
    ids.t4 = (
      await one(
        `INSERT INTO lab_test_catalog (name, unit) VALUES ('LB01 T4', 'ug/dL') RETURNING id`,
      )
    ).id;
    ids.hbsag = (
      await one(`INSERT INTO lab_test_catalog (name) VALUES ('LB01 HBsAg') RETURNING id`)
    ).id;
    await query(
      `INSERT INTO lab_test_ranges (test_id, min_value, max_value, max_critical) VALUES ($1, 0.27, 4.2, 50)`,
      [ids.tsh],
    );
    for (const [name, testId] of [
      ["LB01 TSH", ids.tsh],
      ["LB01 T4", ids.t4],
    ]) {
      const report = await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [
        name,
      ]);
      await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
        report.id,
        testId,
      ]);
      await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report.id, serum.id]);
    }
    await query(
      `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes)
       VALUES ($1, '820', $2, 'LB01'), ($1, '21', $3, 'LB01')`,
      [ids.model, ids.tsh, ids.t4],
    );
    ids.lab = await bridge("LB01 Lab PC");
    ids.other = await bridge("LB01 Other PC");
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, baud, data_bits, parity, stop_bits, mode)
         VALUES ($1, $2, 'LB01 e411', 'serial', 'COM3', 9600, 8, 'none', 1, 'host_query') RETURNING id`,
        [ids.lab.id, ids.model],
      )
    ).id;
    ids.visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date) VALUES ($1, CURRENT_DATE) RETURNING id`,
        [patient.id],
      )
    ).id;
    ids.order = (
      await one(
        `INSERT INTO giniflow_lab_orders (visit_id, kind) VALUES ($1, 'lab') RETURNING id`,
        [ids.visit],
      )
    ).id;
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, 'LB01 TSH'), ($1, 'LB01 T4')`,
      [ids.order],
    );
    const lab = await apiAs("lab");
    const plan = await (
      await lab.post(`/api/giniflow/stations/lab/labels/order/${ids.order}/prepare`)
    ).json();
    ids.accession = plan.samples.find((s) => s.sampleType.suffix === "S").accessionNo;
  });

  test.afterAll(cleanUp);

  test("1. only a live bridge key gets in", async () => {
    expect((await call(null, "get", "/config")).status).toBe(401);
    expect((await call("glb_000000000000_" + "x".repeat(43), "get", "/config")).status).toBe(401);
    expect(
      (
        await call(
          ids.lab.key.replace(/.$/, (last) => (last === "Q" ? "A" : "Q")),
          "get",
          "/config",
        )
      ).status,
    ).toBe(401);
    const revoked = await bridge("LB01 Revoked PC");
    await query(`UPDATE lab_bridges SET key_revoked_at = now() WHERE id = $1`, [revoked.id]);
    expect((await call(revoked.key, "get", "/config")).status).toBe(401);
  });

  test("2. the bridge gets its own analyzers and the config version", async () => {
    const { status, body } = await call(ids.lab.key, "get", "/config");
    expect(status).toBe(200);
    expect(body.analyzers).toEqual([
      expect.objectContaining({
        id: ids.analyzer,
        mode: "host_query",
        model: expect.objectContaining({
          code: "cobas-e411",
          driver: "cobas",
          maxBarcodeLength: 22,
        }),
        line: expect.objectContaining({ transport: "serial", port: "COM3", baud: 9600 }),
      }),
    ]);
    expect((await call(ids.other.key, "get", "/config")).body.analyzers).toEqual([]);
  });

  test("3. a tube's tests come back as this analyzer's host codes, with no patient details", async () => {
    const { status, body } = await call(
      ids.lab.key,
      "get",
      `/orders/${ids.accession}?analyzer=${ids.analyzer}`,
    );
    expect(status).toBe(200);
    expect(body).toEqual({
      accession: ids.accession,
      found: true,
      cancelled: false,
      tests: [{ code: "21" }, { code: "820" }],
      names: expect.arrayContaining(["LB01 T4"]),
      reply: "order",
    });
    expect(JSON.stringify(body)).not.toContain(patient.name);
    expect(
      (await call(ids.lab.key, "get", `/orders/NOPE-S?analyzer=${ids.analyzer}`)).body,
    ).toEqual({
      accession: "NOPE-S",
      found: false,
      tests: [],
      reply: "no_order",
    });
    expect(
      (await call(ids.other.key, "get", `/orders/${ids.accession}?analyzer=${ids.analyzer}`))
        .status,
    ).toBe(404);
    expect((await call(ids.lab.key, "get", `/orders/${ids.accession}`)).status).toBe(400);
  });

  test("4. a test cancelled after the label was printed is not sent to the analyzer", async () => {
    await query(
      `UPDATE giniflow_lab_order_tests SET status = 'cancelled' WHERE lab_order_id = $1 AND test_name = 'LB01 T4'`,
      [ids.order],
    );
    const { body } = await call(
      ids.lab.key,
      "get",
      `/orders/${ids.accession}?analyzer=${ids.analyzer}`,
    );
    expect(body.tests).toEqual([{ code: "820" }]);
    await query(
      `UPDATE giniflow_lab_order_tests SET status = 'ordered' WHERE lab_order_id = $1 AND test_name = 'LB01 T4'`,
      [ids.order],
    );
    const before = (
      await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [ids.order])
    ).sample_status;
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'cancelled' WHERE id = $1`, [
      ids.order,
    ]);
    const cancelled = (
      await call(ids.lab.key, "get", `/orders/${ids.accession}?analyzer=${ids.analyzer}`)
    ).body;
    expect(cancelled).toMatchObject({ found: true, cancelled: true, tests: [], reply: "skip" });
    await query(`UPDATE giniflow_lab_orders SET sample_status = $2 WHERE id = $1`, [
      ids.order,
      before,
    ]);
  });

  test("5. results are accepted once, even when the bridge sends them twice", async () => {
    const payload = results(ids.accession, [
      ["820", "5.10"],
      ["21", "8.2"],
      ["999", "1.0"],
    ]);
    const first = await call(ids.lab.key, "post", "/results", payload);
    expect(first.status).toBe(202);
    expect(first.body.duplicate).toBe(false);
    const again = await call(ids.lab.key, "post", "/results", payload);
    expect(again.body).toMatchObject({ intakeId: first.body.intakeId, duplicate: true });
    expect(
      (await call(ids.lab.key, "post", "/results", { ...payload, analyzerId: "x" })).status,
    ).toBe(400);
    expect(
      (
        await call(ids.other.key, "post", "/results", {
          ...payload,
          idempotencyKey: "lb01-other-1",
        })
      ).status,
    ).toBe(404);
    ids.intake = first.body.intakeId;
  });

  test("6. processing maps codes, flags against the patient's range and keeps unknown codes for later", async () => {
    expect(await processIntake(ids.intake)).toEqual({ pending: 2, unmatched: 1 });
    expect(await processIntake(ids.intake)).toEqual({ skipped: true });
    const rows = await query(
      `SELECT host_code, value_text, range_flag, ref_range, status, unmatched_reason, map_id IS NOT NULL AS mapped,
              lab_order_id = $2 AS on_order, patient_id
         FROM lab_analyzer_results WHERE intake_id = $1 ORDER BY result_index`,
      [ids.intake, ids.order],
    );
    expect(rows.rows).toEqual([
      {
        host_code: "820",
        value_text: "5.10",
        range_flag: "H",
        ref_range: "0.27–4.2",
        status: "pending",
        unmatched_reason: null,
        mapped: true,
        on_order: true,
        patient_id: patient.id,
      },
      {
        host_code: "21",
        value_text: "8.2",
        range_flag: null,
        ref_range: null,
        status: "pending",
        unmatched_reason: null,
        mapped: true,
        on_order: true,
        patient_id: patient.id,
      },
      {
        host_code: "999",
        value_text: "1.0",
        range_flag: null,
        ref_range: null,
        status: "unmatched",
        unmatched_reason: "No active mapping for host code 999",
        mapped: false,
        on_order: true,
        patient_id: patient.id,
      },
    ]);
    const event = await one(
      `SELECT track, status, meta->>'results' AS n FROM giniflow_lab_order_events WHERE lab_order_id = $1 AND track = 'analyzer'`,
      [ids.order],
    );
    expect(event).toEqual({ track: "analyzer", status: "analyzer_result", n: "2" });
  });

  test("7. a rerun replaces the earlier pending result; a critical value is marked", async () => {
    const rerun = await call(
      ids.lab.key,
      "post",
      "/results",
      results(ids.accession, [["820", "61.0", { rerun: true }]]),
    );
    await processIntake(rerun.body.intakeId);
    const rows = await query(
      `SELECT value_text, status, is_rerun, range_flag, is_critical FROM lab_analyzer_results
        WHERE accession_no = $1 AND host_code = '820' ORDER BY id`,
      [ids.accession],
    );
    expect(rows.rows).toEqual([
      {
        value_text: "5.10",
        status: "superseded",
        is_rerun: false,
        range_flag: "H",
        is_critical: false,
      },
      {
        value_text: "61.0",
        status: "pending",
        is_rerun: true,
        range_flag: "HH",
        is_critical: true,
      },
    ]);
  });

  test("8. QC goes to its own table, never to the patient's results", async () => {
    const qc = await call(
      ids.lab.key,
      "post",
      "/results",
      results("PCCC1 LOT 7", [["820", "1.26"]], { qc: true }),
    );
    expect(qc.status).toBe(202);
    expect(await processIntake(qc.body.intakeId)).toEqual({ qc: 1 });
    expect(
      await one(
        `SELECT control_name, value_numeric::text AS v FROM lab_analyzer_qc_results WHERE intake_id = $1`,
        [qc.body.intakeId],
      ),
    ).toEqual({ control_name: "PCCC1 LOT 7", v: "1.26" });
    expect(
      (
        await one(`SELECT count(*)::int AS n FROM lab_analyzer_results WHERE intake_id = $1`, [
          qc.body.intakeId,
        ])
      ).n,
    ).toBe(0);
  });

  test("9. adding the missing mapping re-resolves the unmatched result without touching the others", async () => {
    await query(
      `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, qualitative, notes) VALUES ($1, '999', $2, TRUE, 'LB01')`,
      [ids.model, ids.hbsag],
    );
    expect(await reresolveUnmatched({ modelId: ids.model })).toEqual({ intakes: 1, resolved: 1 });
    const rows = await query(
      `SELECT host_code, status FROM lab_analyzer_results WHERE intake_id = $1 ORDER BY result_index`,
      [ids.intake],
    );
    expect(rows.rows).toEqual([
      { host_code: "820", status: "superseded" },
      { host_code: "21", status: "pending" },
      { host_code: "999", status: "pending" },
    ]);
    expect((await call(ids.lab.key, "get", "/config")).body.analyzers[0].qualitativeCodes).toEqual([
      "999",
    ]);
  });

  test("10. the heartbeat records link state and hands back the config version", async () => {
    await query(`UPDATE lab_bridges SET config_version = 7 WHERE id = $1`, [ids.lab.id]);
    const beat = await call(ids.lab.key, "post", "/heartbeat", {
      version: "0.1.0",
      drivers: ["cobas"],
      configVersion: 6,
      outbox: { pending: 3, dead: 0 },
      analyzers: [
        { id: ids.analyzer, linkState: "connected", lastMessageAt: "2026-12-09T10:15:00+05:30" },
      ],
    });
    expect(beat).toEqual({ status: 200, body: { configVersion: 7 } });
    expect(
      await one(
        `SELECT link_state, last_seen_at IS NOT NULL AS seen FROM lab_analyzers WHERE id = $1`,
        [ids.analyzer],
      ),
    ).toEqual({ link_state: "connected", seen: true });
    expect(
      await one(`SELECT version, supported_drivers FROM lab_bridges WHERE id = $1`, [ids.lab.id]),
    ).toEqual({ version: "0.1.0", supported_drivers: ["cobas"] });
  });

  test("11. the offline cache lists recent tubes with codes per analyzer model", async () => {
    const { body } = await call(ids.lab.key, "get", "/orders");
    const tube = body.orders.find((o) => o.accession === ids.accession);
    expect(tube.byModel).toEqual({ "cobas-e411": [{ code: "21" }, { code: "820" }] });
    expect(JSON.stringify(body)).not.toContain(patient.name);
  });

  test("12. a host code shared by several tests goes to the one ordered on the tube, never a guess", async () => {
    await query(
      `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes) VALUES ($1, '21', $2, 'LB01')`,
      [ids.model, ids.hbsag],
    );
    const shared = await call(
      ids.lab.key,
      "post",
      "/results",
      results(ids.accession, [["21", "9.1"]]),
    );
    await processIntake(shared.body.intakeId);
    expect(
      await one(
        `SELECT status, lab_test_catalog_id::text AS test FROM lab_analyzer_results WHERE intake_id = $1`,
        [shared.body.intakeId],
      ),
    ).toEqual({ status: "pending", test: String(ids.t4) });

    await query(
      `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes) VALUES ($1, '820', $2, 'LB01')`,
      [ids.model, ids.t4],
    );
    const both = await call(
      ids.lab.key,
      "post",
      "/results",
      results(ids.accession, [["820", "2.0"]]),
    );
    await processIntake(both.body.intakeId);
    expect(
      await one(`SELECT status, unmatched_reason FROM lab_analyzer_results WHERE intake_id = $1`, [
        both.body.intakeId,
      ]),
    ).toEqual({
      status: "unmatched",
      unmatched_reason: "Host code 820 matches 2 tests ordered on this tube",
    });
  });

  test("a result with an all-zero run time saves with the rest of its tube", async () => {
    const zero = "0000-00-00T00:00:00";
    for (const qc of [false, true]) {
      const { status, body } = await call(
        ids.lab.key,
        "post",
        "/results",
        results(
          "LB01-ZERO",
          [
            ["820", "2.10", { startedAt: "2026-12-22T18:15:51" }],
            ["21", "8.0", { startedAt: zero, completedAt: zero }],
          ],
          { qc, reportedAt: "2026-12-22T18:14:51" },
        ),
      );
      expect(status).toBe(202);
      await processIntake(body.intakeId);
      const { rows } = await query(
        `SELECT host_code, measured_at::text AS measured_at
           FROM ${qc ? "lab_analyzer_qc_results" : "lab_analyzer_results"}
          WHERE intake_id = $1 ORDER BY result_index`,
        [body.intakeId],
      );
      expect(rows).toEqual([
        { host_code: "820", measured_at: "2026-12-22 18:15:51" },
        { host_code: "21", measured_at: "2026-12-22 18:15:51" },
      ]);
    }
  });

  test("a tube with no usable run time takes its report time, then the time it arrived", async () => {
    const zero = "0000-00-00T00:00:00";
    for (const reportedAt of ["2026-12-22T18:14:51", zero, null]) {
      const { status, body } = await call(
        ids.lab.key,
        "post",
        "/results",
        results("LB01-NOTIME", [["820", "2.10", { startedAt: zero, completedAt: zero }]], {
          reportedAt,
        }),
      );
      expect(status).toBe(202);
      await processIntake(body.intakeId);
      const saved = await one(
        `SELECT r.measured_at::text AS measured_at,
                to_char(i.received_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS arrived
           FROM lab_analyzer_results r JOIN lab_bridge_intake i ON i.id = r.intake_id
          WHERE r.intake_id = $1`,
        [body.intakeId],
      );
      expect(saved.measured_at).toBe(
        reportedAt && reportedAt !== zero ? "2026-12-22 18:14:51" : saved.arrived,
      );
    }
  });
});
