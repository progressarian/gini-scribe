import { test, expect, request } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { AstmLink, ROLE } from "../../lab-bridge/src/astm/link.js";
import { createDriver } from "../../lab-bridge/src/drivers/index.js";
import { HostSession } from "../../lab-bridge/src/host/session.js";
import { SimulatedAnalyzer } from "../../lab-bridge/src/sim/analyzer.js";
import { Cable } from "../../lab-bridge/src/sim/cable.js";

assertTestDatabase(process.env.DATABASE_URL);
const { startJobWorkers, stopJobWorkers } = await import("../../server/services/jobs/workers.js");

const FAST = { noResponseMs: 150, busyRetryMs: 20, contentionRetryMs: 15, receiveTimeoutMs: 150 };
const patient = PATIENTS.general;
const TESTS = ["LB06 TSH", "LB06 Free T4", "LB06 Vitamin D"];
const ids = {};
const log = { lookups: [], uploads: [] };

async function call(role, method, path, data) {
  const api = await apiAs(role);
  const response = await api[method](path, data === undefined ? {} : { data });
  const type = response.headers()["content-type"] || "";
  const body = type.includes("json") ? await response.json() : await response.body();
  await api.dispose();
  return { status: response.status(), body, type };
}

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

const upload = (sample) => ({
  idempotencyKey: `lb06-${sample.sampleId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  analyzerId: ids.analyzer,
  sample: {
    sampleId: sample.sampleId,
    qc: sample.qc,
    reportedAt: sample.reportedAt,
    results: sample.results.map((r) => ({
      code: r.code,
      value: r.value,
      numeric: r.numeric,
      comparator: r.comparator,
      qualitative: r.qualitative,
      unit: r.unit || null,
      flag: r.flag || null,
      rerun: r.rerun,
      alarms: r.alarms,
      startedAt: r.startedAt,
      completedAt: r.completedAt,
    })),
  },
});

function wireBench() {
  const cable = new Cable();
  const host = new AstmLink(cable.a, { role: ROLE.HOST, timers: FAST });
  const session = new HostSession({
    link: host,
    driver: createDriver("cobas"),
    lookupOrder: async (q) => {
      const { status, body } = await bridge(
        "get",
        `/orders/${encodeURIComponent(q.sampleId)}?analyzer=${ids.analyzer}`,
      );
      log.lookups.push({ sampleId: q.sampleId, status, body });
      return status === 200 && body.found && !body.cancelled ? { tests: body.tests } : null;
    },
    onResults: async (samples) => {
      for (const sample of samples) {
        const sent = await bridge("post", "/results", upload(sample));
        log.uploads.push(sent);
      }
    },
  });
  const analyzer = new SimulatedAnalyzer(cable.b, {
    model: "e411",
    timers: FAST,
    replyTimeoutMs: 5000,
  });
  return { session, analyzer };
}

const waitFor = async (check, ms = 20000) => {
  const until = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > until) throw new Error("Timed out waiting");
    await new Promise((r) => setTimeout(r, 200));
  }
};

const resultsOnTube = async () =>
  (
    await query(
      `SELECT r.host_code, r.status, r.value_text, r.is_critical FROM lab_analyzer_results r
        WHERE r.analyzer_id = $1 ORDER BY r.id`,
      [ids.analyzer],
    )
  ).rows;

const cleanUp = async () => {
  const like = "LB06%";
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE $1)`,
    [like],
  );
  await query(
    `DELETE FROM lab_analyzer_qc_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE $1)`,
    [like],
  );
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE $1)`,
    [like],
  );
  await query(
    `DELETE FROM lab_analyzer_test_map WHERE lab_test_catalog_id IN (SELECT id FROM lab_test_catalog WHERE name LIKE $1)`,
    [like],
  );
  await query(`DELETE FROM lab_analyzers WHERE name LIKE $1`, [like]);
  await query(`DELETE FROM lab_bridges WHERE name LIKE $1`, [like]);
  await query(`DELETE FROM notifications WHERE dedupe_key LIKE 'lab-bridge:%'`);
  await query(`DELETE FROM lab_results WHERE patient_id = $1 AND test_name LIKE $2`, [
    patient.id,
    like,
  ]);
  if (ids.order) {
    await query(
      `DELETE FROM lab_label_prints WHERE sample_id IN (SELECT id FROM giniflow_lab_samples WHERE lab_order_id = $1)`,
      [ids.order],
    );
    await query(`DELETE FROM giniflow_lab_samples WHERE lab_order_id = $1`, [ids.order]);
    await query(`DELETE FROM giniflow_lab_order_events WHERE lab_order_id = $1`, [ids.order]);
    await query(`DELETE FROM giniflow_lab_orders WHERE id = $1`, [ids.order]);
  }
  if (ids.checkin) await query(`DELETE FROM giniflow_visit_events WHERE id = $1`, [ids.checkin]);
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(
    `DELETE FROM lab_report_sample_types WHERE report_id IN (SELECT id FROM lab_report_catalog WHERE name LIKE $1)`,
    [like],
  );
  await query(
    `DELETE FROM lab_report_tests WHERE report_id IN (SELECT id FROM lab_report_catalog WHERE name LIKE $1)`,
    [like],
  );
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE $1`, [like]);
  await query(
    `DELETE FROM lab_test_ranges WHERE test_id IN (SELECT id FROM lab_test_catalog WHERE name LIKE $1)`,
    [like],
  );
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE $1`, [like]);
};

test.describe
  .serial("LB06 end to end: Settings → label → analyzer → bridge → review → patient record", () => {
  test.beforeAll(async () => {
    await cleanUp();
    startJobWorkers();
    const serum = (await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`)).id;
    ids.tests = {};
    for (const name of TESTS) {
      ids.tests[name] = String(
        (
          await one(
            `INSERT INTO lab_test_catalog (name, unit, input_type) VALUES ($1, 'x', 'numeric') RETURNING id`,
            [name],
          )
        ).id,
      );
      const report = await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [
        name,
      ]);
      await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
        report.id,
        ids.tests[name],
      ]);
      await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report.id, serum]);
    }
    await query(
      `INSERT INTO lab_test_ranges (test_id, min_value, max_value, max_critical) VALUES ($1, 0.27, 4.2, 50)`,
      [ids.tests["LB06 TSH"]],
    );
    await query(
      `INSERT INTO lab_test_ranges (test_id, min_value, max_value) VALUES ($1, 0.93, 1.7)`,
      [ids.tests["LB06 Free T4"]],
    );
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
    ids.visitId = visit;
    ids.checkin = (
      await one(
        `INSERT INTO giniflow_visit_events (visit_id, status) VALUES ($1, 'checked_in') RETURNING id`,
        [visit],
      )
    ).id;
    ids.order = (
      await one(
        `INSERT INTO giniflow_lab_orders (visit_id, kind, payment_status, sample_status) VALUES ($1, 'lab', 'paid', 'paid') RETURNING id`,
        [visit],
      )
    ).id;
    for (const name of TESTS) {
      await query(
        `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`,
        [ids.order, name],
      );
    }
  });

  test.afterAll(async () => {
    await stopJobWorkers();
    await cleanUp();
  });

  test("1. admin sets up the bridge, the analyzer and its codes from Settings", async () => {
    const created = await call("admin", "post", "/api/lab-analyzers/bridges", {
      name: "LB06 Lab PC",
    });
    expect(created.status).toBe(200);
    ids.bridge = created.body.id;
    ids.key = (
      await call("admin", "post", `/api/lab-analyzers/bridges/${ids.bridge}/key`)
    ).body.key;
    const model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`)).id;
    const analyzer = await call("admin", "post", "/api/lab-analyzers/analyzers", {
      bridgeId: ids.bridge,
      modelId: model,
      name: "LB06 e411",
      transport: "tcp-server",
      port: "5106",
      mode: "host_query",
    });
    expect(analyzer.status, JSON.stringify(analyzer.body)).toBe(200);
    ids.analyzer = analyzer.body.id;
    for (const [hostCode, name] of [
      ["820", "LB06 TSH"],
      ["21", "LB06 Free T4"],
    ]) {
      const code = await call("admin", "post", `/api/lab-analyzers/models/${model}/codes`, {
        hostCode,
        testId: ids.tests[name],
      });
      expect(code.status, JSON.stringify(code.body)).toBe(200);
    }
    const config = await bridge("get", "/config");
    expect(config.status).toBe(200);
    expect(config.body.analyzers.map((a) => a.id)).toContain(ids.analyzer);
  });

  test("2. the lab starts collection, prints the tube label and sends the tube on", async () => {
    const plan = await call(
      "lab",
      "post",
      `/api/giniflow/stations/lab/labels/order/${ids.order}/prepare`,
    );
    expect(plan.status, JSON.stringify(plan.body)).toBe(200);
    const tube = plan.body.samples.find((s) => s.sampleType.suffix === "S");
    ids.accession = tube.accessionNo;
    ids.sample = tube.id;
    expect(ids.accession.length).toBeLessThanOrEqual(13);
    const printed = await call("lab", "post", "/api/giniflow/stations/lab/labels/print", {
      samples: [{ id: ids.sample, copies: 1 }],
    });
    expect(printed.status).toBe(200);
    expect(printed.type).toContain("application/pdf");
    for (const [role, to, room] of [
      ["lab", "drawing", "collection"],
      ["lab", "sample_sent", "collection"],
      ["lab_admin", "sample_received", "processing"],
    ]) {
      const moved = await call(role, "post", `/api/giniflow/stations/lab/${ids.order}/advance`, {
        to,
        room,
      });
      expect(moved.status, `${to}: ${JSON.stringify(moved.body)}`).toBe(200);
    }
  });

  test("3. the analyzer reads the barcode, Scribe sends the mapped codes, results come back through the queue", async () => {
    const { session, analyzer } = wireBench();
    const errors = [];
    session.on("error", (e) => errors.push(e));
    session.on("lookup-failed", ({ error }) => errors.push(error));
    const beat = await bridge("post", "/heartbeat", {
      version: "e2e",
      drivers: ["cobas"],
      configVersion: 1,
      outbox: { pending: 0, dead: 0 },
      analyzers: [
        { id: ids.analyzer, linkState: "connected", lastMessageAt: new Date().toISOString() },
      ],
    });
    expect(beat.status, JSON.stringify(beat.body)).toBe(200);

    const position = {
      sampleId: ids.accession,
      sequenceNo: "12",
      rackId: "0",
      position: "3",
      padTo: 22,
    };
    const reply = await analyzer.query(position);
    expect(errors).toEqual([]);
    expect(reply.status).toBe("ordered");
    expect(reply.tests.map((t) => t.code).sort()).toEqual(["21", "820"]);

    await analyzer.sendResults(position, [
      { code: "820", value: "61.0", unit: "uIU/mL", flag: "H" },
      { code: "21", value: "<0.40", unit: "ng/dL", flag: "L", alarm: "LOW" },
    ]);
    await waitFor(async () => (await resultsOnTube()).length === 2);
    await analyzer.sendResults(
      position,
      [{ code: "820", value: "60.5", unit: "uIU/mL", flag: "H" }],
      { rerun: true },
    );
    await waitFor(async () => (await resultsOnTube()).length === 3);
    analyzer.close?.();

    expect(errors).toEqual([]);
    expect(log.uploads.map((u) => u.status)).toEqual([202, 202]);
    const rows = await resultsOnTube();
    expect(rows.map((r) => [r.host_code, r.status, r.value_text])).toEqual([
      ["820", "superseded", "61.0"],
      ["21", "pending", "0.40"],
      ["820", "pending", "60.5"],
    ]);
    expect(rows[2].is_critical).toBe(true);
  });

  test("4. the lab reviews and verifies in the browser; values land on the patient's record", async ({
    page,
  }) => {
    expect((await call("lab", "get", "/api/lab-analyzer-review/pending")).status).toBe(403);
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab/processing?view=analyzer");
    const tube = page.getByRole("region", { name: `Tube ${ids.accession} for ${patient.name}` });
    await expect(tube).toContainText(`File ${patient.file_no}`);
    await expect(tube).not.toContainText("Health ID");
    await expect(tube.getByRole("row", { name: /LB06 TSH/ }).first()).toContainText(
      "Critical high",
    );
    await expect(tube.getByRole("row", { name: /LB06 Free T4/ })).toContainText("<0.40");
    await expect(tube.getByRole("row", { name: /LB06 Free T4/ })).toContainText("LOW");
    await tube.getByRole("button", { name: /Rerun · 1 earlier/ }).click();
    await expect(
      tube.getByRole("list", { name: "All runs of this test on this tube" }),
    ).toContainText("61.0");

    await tube.getByLabel(`Select every result on tube ${ids.accession}`).check();
    await expect(tube.getByText(/1 selected result has an analyzer alarm/)).toBeVisible();
    await tube.getByRole("button", { name: "Verify 2 selected" }).click();
    const verifyAnyway = page.getByRole("button", { name: "Verify anyway", exact: true });
    await expect(verifyAnyway).toBeDisabled();
    await page
      .getByLabel(/Why these alarmed values are safe to verify/)
      .fill("Below the measuring range, value reported as <0.40");
    await verifyAnyway.click();
    await expect(tube).toHaveCount(0);

    const saved = (
      await query(
        `SELECT test_name, result::text AS result, result_text, flag, is_critical
           FROM lab_results WHERE patient_id = $1 AND test_name LIKE 'LB06%' ORDER BY test_name`,
        [patient.id],
      )
    ).rows;
    expect(saved).toEqual([
      {
        test_name: "LB06 Free T4",
        result: null,
        result_text: "<0.40",
        flag: "L",
        is_critical: false,
      },
      { test_name: "LB06 TSH", result: "60.5", result_text: null, flag: "H", is_critical: true },
    ]);
    const order = await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [
      ids.order,
    ]);
    expect(order.sample_status).toBe("sample_received");
    const left = await one(
      `SELECT count(*)::int AS n FROM lab_analyzer_results WHERE analyzer_id = $1 AND status = 'verified'`,
      [ids.analyzer],
    );
    expect(left.n).toBe(2);
    const override = await one(
      `SELECT override_reason FROM lab_analyzer_results
        WHERE analyzer_id = $1 AND status = 'verified' AND override_reason IS NOT NULL`,
      [ids.analyzer],
    );
    expect(override.override_reason).toBe("Below the measuring range, value reported as <0.40");
  });

  test("5. the order is complete only once the test with no analyzer code is typed in by hand", async () => {
    const typed = await call("lab_admin", "post", `/api/giniflow/lab/${ids.order}/results`, {
      rows: [{ testId: ids.tests["LB06 Vitamin D"], testName: "LB06 Vitamin D", value: 32 }],
    });
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    const order = await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [
      ids.order,
    ]);
    expect(order.sample_status).toBe("uploaded");
    const record = (
      await query(`SELECT test_name FROM lab_results WHERE lab_order_id = $1 ORDER BY test_name`, [
        ids.order,
      ])
    ).rows.map((r) => r.test_name);
    expect(record).toEqual(["LB06 Free T4", "LB06 TSH", "LB06 Vitamin D"]);
  });
});
