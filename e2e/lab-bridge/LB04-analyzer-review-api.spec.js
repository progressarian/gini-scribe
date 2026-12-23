import { test, expect, request } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { processIntake } = await import("../../server/services/labBridge/process.js");
const { monitorBridges } = await import("../../server/services/labBridge/monitor.js");

const patient = PATIENTS.general;
const ids = {};

async function upload(sampleId, entries, extra = {}) {
  const api = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { "x-bridge-key": ids.key },
  });
  const response = await api.post("/api/lab-bridge/results", {
    data: {
      idempotencyKey: `lb04-${Math.random().toString(36).slice(2, 12)}`,
      analyzerId: ids.analyzer,
      sample: {
        sampleId,
        qc: false,
        reportedAt: `${new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)}T11:00:00`,
        results: entries.map(([code, value, more = {}]) => ({
          code,
          value,
          numeric: Number.isFinite(Number(value)) ? Number(value) : null,
          rerun: false,
          alarms: [],
          ...more,
        })),
        ...extra,
      },
    },
  });
  const body = await response.json();
  await api.dispose();
  return processIntake(body.intakeId);
}

async function review(role, method, path, data) {
  const api = await apiAs(role);
  const response = await api[method](`/api/lab-analyzer-review${path}`, data ? { data } : {});
  const body = await response.json();
  await api.dispose();
  return { status: response.status(), body };
}

const pendingFor = async (accession) =>
  (await review("lab_admin", "get", "/pending")).body.tubes.find((t) => t.accession === accession);

const cleanUp = async () => {
  await query(
    `DELETE FROM lab_analyzer_qc_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB04%')`,
  );
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB04%')`,
  );
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB04%')`,
  );
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB04'`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB04%'`);
  await query(`DELETE FROM notifications WHERE dedupe_key LIKE 'lab-bridge:%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB04%'`);
  await query(`DELETE FROM lab_results WHERE patient_id = $1 AND test_name LIKE 'LB04%'`, [
    patient.id,
  ]);
  await query(`DELETE FROM giniflow_lab_orders WHERE id = ANY($1::uuid[])`, [
    [ids.order, ids.unpaidOrder, ids.fullOrder].filter(Boolean),
  ]);
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB04%'`);
  await query(
    `DELETE FROM lab_test_ranges WHERE test_id IN (SELECT id FROM lab_test_catalog WHERE name LIKE 'LB04%')`,
  );
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB04%'`);
};

async function todaysVisit() {
  const existing = await query(
    `SELECT id FROM giniflow_visits
      WHERE patient_id = $1 AND visit_date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
    [patient.id],
  );
  if (existing.rows[0]) return existing.rows[0].id;
  ids.visit = (
    await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date)
       VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date) RETURNING id`,
      [patient.id],
    )
  ).id;
  return ids.visit;
}

async function paidOrder(paymentStatus) {
  const visit = await todaysVisit();
  const order = (
    await one(
      `INSERT INTO giniflow_lab_orders (visit_id, kind, payment_status) VALUES ($1, 'lab', $2) RETURNING id`,
      [visit, paymentStatus],
    )
  ).id;
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name)
     VALUES ($1, 'LB04 TSH'), ($1, 'LB04 T4'), ($1, 'LB04 Ferritin')`,
    [order],
  );
  const lab = await apiAs("lab");
  const plan = await (
    await lab.post(`/api/giniflow/stations/lab/labels/order/${order}/prepare`)
  ).json();
  await lab.dispose();
  await query(`UPDATE giniflow_lab_orders SET sample_status = 'sample_received' WHERE id = $1`, [
    order,
  ]);
  return {
    visit,
    order,
    accession: plan.samples.find((s) => s.sampleType.suffix === "S").accessionNo,
  };
}

test.describe.serial("LB04 analyzer results: review, verify into the record, reject, QC", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`)).id;
    const serum = (await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`)).id;
    const tests = {};
    for (const [name, unit] of [
      ["LB04 TSH", "uIU/mL"],
      ["LB04 T4", "ug/dL"],
      ["LB04 Ferritin", "ng/mL"],
    ]) {
      tests[name] = (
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
        tests[name],
      ]);
      await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report.id, serum]);
    }
    await query(
      `INSERT INTO lab_test_ranges (test_id, min_value, max_value) VALUES ($1, 0.27, 4.2)`,
      [tests["LB04 TSH"]],
    );
    await query(
      `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes)
       VALUES ($1, '820', $2, 'LB04'), ($1, '21', $3, 'LB04'), ($1, '381', $4, 'LB04')`,
      [model, tests["LB04 TSH"], tests["LB04 T4"], tests["LB04 Ferritin"]],
    );
    const key = generateBridgeKey();
    const bridge = await one(
      `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, last_heartbeat_at)
       VALUES ('LB04 Lab PC', $1, $2, now()) RETURNING id`,
      [key.prefix, key.hash],
    );
    ids.key = key.key;
    ids.bridge = bridge.id;
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, mode, link_state, last_seen_at)
         VALUES ($1, $2, 'LB04 e411', 'tcp-server', '5104', 'results_only', 'connected', now()) RETURNING id`,
        [bridge.id, model],
      )
    ).id;
    const paid = await paidOrder("paid");
    Object.assign(ids, { order: paid.order, accession: paid.accession });
    const unpaid = await paidOrder("pending");
    Object.assign(ids, { unpaidOrder: unpaid.order, unpaidAccession: unpaid.accession });
  });

  test.afterAll(cleanUp);

  test("1. only lab staff can review; the tube shows who it belongs to", async () => {
    expect((await review("reception", "get", "/pending")).status).toBe(403);
    expect((await review("lab", "get", "/pending")).status).toBe(403);
    await upload(ids.accession, [
      ["820", "4.0"],
      ["21", "0.40", { comparator: "<" }],
      ["381", "120"],
    ]);
    await upload(ids.accession, [["820", "5.10", { rerun: true }]]);
    const tube = await pendingFor(ids.accession);
    expect(tube.patient).toMatchObject({
      name: patient.name,
      healthId: patient.health_id,
    });
    expect(
      tube.results.map((r) => [
        r.testName,
        `${r.comparator || ""}${r.value}`,
        r.flag,
        r.rerun,
        r.earlierRuns,
      ]),
    ).toEqual([
      ["LB04 T4", "<0.40", null, false, 0],
      ["LB04 Ferritin", "120", null, false, 0],
      ["LB04 TSH", "5.10", "H", true, 1],
    ]);
    ids.results = Object.fromEntries(tube.results.map((r) => [r.testName, r.id]));
  });

  test("1b. a waiting value can be corrected with a reason, and the change is kept", async () => {
    const id = ids.results["LB04 TSH"];
    const edit = (value, was, reason = "Analyzer screen shows this", role = "lab_admin") =>
      review(role, "post", `/results/${id}/value`, { value, was, reason });
    expect((await edit("6.2", "5.10", "")).status).toBe(400);
    expect((await edit("6.2.1", "5.10")).status).toBe(400);
    expect((await edit("5.10", "5.10")).status).toBe(400);
    expect((await edit("6.2", "9.9")).status).toBe(409);
    expect((await edit("6.2", "5.10", "Not allowed", "reception")).status).toBe(403);
    expect((await edit("1.5", "5.10")).body).toMatchObject({ value: "1.5", flag: "N" });
    const tube = await pendingFor(ids.accession);
    const row = tube.results.find((r) => r.id === id);
    expect(row).toMatchObject({ value: "1.5", flag: "N", status: "pending" });
    expect(tube.warnings).toContain(
      "Changed by hand: LB04 TSH 5.10 → 1.5 (Analyzer screen shows this)",
    );
    const audit = await one(
      `SELECT before->>'value_text' AS before, after->>'reason' AS reason, actor_id
         FROM lab_catalog_audit WHERE entity = 'analyzer_result' AND entity_id = $1
          AND action = 'edit_value' ORDER BY id DESC LIMIT 1`,
      [String(id)],
    );
    expect(audit).toMatchObject({ before: "5.10", reason: "Analyzer screen shows this" });
    expect(audit.actor_id).not.toBeNull();
    expect((await edit("5.10", "1.5")).body).toMatchObject({ value: "5.10", flag: "H" });
  });

  test("2. verifying writes the patient's lab record through the normal lab entry rules", async () => {
    const { status, body } = await review("lab_admin", "post", "/verify", {
      ids: [ids.results["LB04 TSH"], ids.results["LB04 T4"]],
    });
    expect(status).toBe(200);
    expect(body).toEqual({ verified: 2, skipped: [], completed: [] });
    const saved = await query(
      `SELECT test_name, result::text AS result, result_text, flag, lab_order_id = $2 AS on_order
         FROM lab_results WHERE patient_id = $1 AND test_name LIKE 'LB04%' ORDER BY test_name`,
      [patient.id, ids.order],
    );
    expect(saved.rows).toEqual([
      { test_name: "LB04 T4", result: null, result_text: "<0.40", flag: null, on_order: true },
      { test_name: "LB04 TSH", result: "5.1", result_text: null, flag: "H", on_order: true },
    ]);
    expect(
      (await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [ids.order]))
        .sample_status,
    ).toBe("sample_received");
    expect((await pendingFor(ids.accession)).results.map((r) => r.testName)).toEqual([
      "LB04 Ferritin",
    ]);
    expect(
      (await review("lab_admin", "post", "/verify", { ids: [ids.results["LB04 TSH"]] })).status,
    ).toBe(409);
    expect(
      (
        await review("lab_admin", "post", `/results/${ids.results["LB04 TSH"]}/value`, {
          value: "7",
          was: "5.10",
          reason: "Too late",
        })
      ).status,
    ).toBe(409);
  });

  test("3. rejecting needs a reason and keeps the result off the record", async () => {
    expect(
      (
        await review("lab_admin", "post", "/reject", {
          ids: [ids.results["LB04 Ferritin"]],
          reason: "",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await review("lab_admin", "post", "/reject", {
          ids: [ids.results["LB04 Ferritin"]],
          reason: "Haemolysed sample",
        })
      ).body,
    ).toEqual({ rejected: 1 });
    expect(await pendingFor(ids.accession)).toBeUndefined();
    expect(
      (
        await one(
          `SELECT count(*)::int AS n FROM lab_results WHERE patient_id = $1 AND test_name = 'LB04 Ferritin'`,
          [patient.id],
        )
      ).n,
    ).toBe(0);
    const history = (
      await review("lab_admin", "get", `/results/${ids.results["LB04 TSH"]}/history`)
    ).body;
    expect(history.map((h) => [h.value, h.status])).toEqual([
      ["4.0", "superseded"],
      ["5.10", "verified"],
    ]);
  });

  test("4. an unpaid order cannot be verified; the result stays waiting", async () => {
    await upload(ids.unpaidAccession, [["820", "2.2"]]);
    const tube = await pendingFor(ids.unpaidAccession);
    const { status, body } = await review("lab_admin", "post", "/verify", {
      ids: [tube.results[0].id],
    });
    expect(status).toBe(409);
    expect(body.error).toBe("Payment is not cleared for this order");
    expect((await pendingFor(ids.unpaidAccession)).results[0].status).toBe("pending");
  });

  test("5. QC runs are listed by day, apart from patient results; the bench status shows the link", async () => {
    await upload("PCCC1 L1", [["820", "1.26"]], { qc: true });
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const qc = (await review("lab_admin", "get", `/qc?analyzer=${ids.analyzer}&date=${today}`))
      .body;
    expect(qc.map((q) => [q.controlName, q.testName, q.value])).toEqual([
      ["PCCC1 L1", "LB04 TSH", "1.26"],
    ]);
    const bench = (await review("lab_admin", "get", "/status")).body.find(
      (a) => a.id === ids.analyzer,
    );
    expect(bench).toMatchObject({ bridgeOnline: true, linkState: "connected", unsent: 0 });
  });

  test("6. the monitor alerts when a bridge goes quiet or results wait too long, and clears itself", async () => {
    const open = async (key) =>
      (
        await one(
          `SELECT count(*)::int AS n FROM notifications WHERE dedupe_key = $1 AND resolved_at IS NULL`,
          [key],
        )
      ).n;
    const offline = `lab-bridge:offline:${ids.bridge}`;
    await monitorBridges();
    expect(await open(offline)).toBe(0);

    await query(
      `UPDATE lab_bridges SET last_heartbeat_at = now() - interval '10 minutes', heartbeat = '{"outbox":{"pending":0,"dead":2}}' WHERE id = $1`,
      [ids.bridge],
    );
    await query(
      `UPDATE lab_analyzer_results SET created_at = now() - interval '45 minutes' WHERE analyzer_id = $1 AND status = 'pending'`,
      [ids.analyzer],
    );
    await monitorBridges();
    expect(await open(offline)).toBe(1);
    expect(await open(`lab-bridge:unsent:${ids.bridge}`)).toBe(1);
    const waiting = await one(
      `SELECT capability, severity, link FROM notifications WHERE dedupe_key = 'lab-bridge:waiting' AND resolved_at IS NULL`,
    );
    expect(waiting).toEqual({
      capability: "LAB_ANALYZER_REVIEW",
      severity: "warning",
      link: "/giniflow/station/lab?view=analyzer",
    });
    const notice = await one(
      `SELECT title, capability FROM notifications WHERE dedupe_key = $1 AND resolved_at IS NULL`,
      [offline],
    );
    expect(notice).toEqual({
      title: "LB04 Lab PC is not talking to Scribe",
      capability: "LAB_ANALYZER_CONFIG",
    });

    await query(
      `UPDATE lab_bridges SET last_heartbeat_at = now(), heartbeat = '{}' WHERE id = $1`,
      [ids.bridge],
    );
    await query(
      `UPDATE lab_analyzer_results SET status = 'rejected', rejected_reason = 'LB04 cleanup' WHERE analyzer_id = $1 AND status = 'pending'`,
      [ids.analyzer],
    );
    await monitorBridges();
    expect(await open(offline)).toBe(0);
    expect(await open(`lab-bridge:unsent:${ids.bridge}`)).toBe(0);
  });

  test("7. verifying the last missing results completes the order", async () => {
    await query(`DELETE FROM lab_results WHERE patient_id = $1 AND test_name LIKE 'LB04%'`, [
      patient.id,
    ]);
    const made = await paidOrder("paid");
    ids.fullOrder = made.order;
    await upload(made.accession, [
      ["820", "2.10"],
      ["21", "1.20"],
      ["381", "88"],
    ]);
    const tube = await pendingFor(made.accession);
    const first = tube.results.filter((r) => r.testName !== "LB04 Ferritin").map((r) => r.id);
    const partial = await review("lab_admin", "post", "/verify", { ids: first });
    expect(partial.body).toEqual({ verified: 2, skipped: [], completed: [] });
    const last = tube.results.find((r) => r.testName === "LB04 Ferritin").id;
    const done = await review("lab_admin", "post", "/verify", { ids: [last] });
    expect(done.body).toEqual({ verified: 1, skipped: [], completed: [made.accession] });
    expect(
      (await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [made.order]))
        .sample_status,
    ).toBe("uploaded");
  });
});
