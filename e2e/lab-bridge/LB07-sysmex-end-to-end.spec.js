import { test, expect, request } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { AstmLink, ROLE } from "../../lab-bridge/src/astm/link.js";
import { createDriver } from "../../lab-bridge/src/drivers/index.js";
import { HostSession } from "../../lab-bridge/src/host/session.js";
import { SimulatedSysmex } from "../../lab-bridge/src/sim/sysmex.js";
import { Cable } from "../../lab-bridge/src/sim/cable.js";

assertTestDatabase(process.env.DATABASE_URL);
const { startJobWorkers, stopJobWorkers } = await import("../../server/services/jobs/workers.js");

const FAST = { noResponseMs: 150, busyRetryMs: 20, contentionRetryMs: 15, receiveTimeoutMs: 150 };
const patient = PATIENTS.general;
const TESTS = {
  WBC: "LB07 TLC",
  HGB: "LB07 Hemoglobin",
  PLT: "LB07 Platelets",
  "NEUT#": "LB07 ANC",
};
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
  idempotencyKey: `lb07-${sample.sampleId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  analyzerId: ids.analyzer,
  sample: {
    sampleId: sample.sampleId,
    qc: sample.qc,
    barcodeError: sample.generatedId,
    warnings: sample.warnings,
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
    driver: createDriver("sysmex"),
    lookupOrder: async (q) => {
      const { status, body } = await bridge(
        "get",
        `/orders/${encodeURIComponent(q.sampleId)}?analyzer=${ids.analyzer}`,
      );
      log.lookups.push({ sampleId: q.sampleId, status, body });
      return status === 200 ? { tests: body.tests, reply: body.reply } : null;
    },
    onResults: async (samples) => {
      for (const sample of samples)
        log.uploads.push(await bridge("post", "/results", upload(sample)));
    },
  });
  const analyzer = new SimulatedSysmex(cable.b, { timers: FAST, replyTimeoutMs: 5000 });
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

const rowsOnAnalyzer = async () =>
  (
    await query(
      `SELECT host_code, status, value_text, instrument_flag, unmatched_reason, sample_warnings
         FROM lab_analyzer_results WHERE analyzer_id = $1 ORDER BY id`,
      [ids.analyzer],
    )
  ).rows;

const setNoOrderReply = (reply) =>
  query(`UPDATE lab_analyzer_models SET no_order_reply = $2 WHERE id = $1`, [ids.model, reply]);

const cleanUp = async () => {
  const like = "LB07%";
  const analyzers = `SELECT id FROM lab_analyzers WHERE name LIKE $1`;
  await query(`DELETE FROM lab_analyzer_results WHERE analyzer_id IN (${analyzers})`, [like]);
  await query(`DELETE FROM lab_analyzer_qc_results WHERE analyzer_id IN (${analyzers})`, [like]);
  await query(`DELETE FROM lab_bridge_intake WHERE analyzer_id IN (${analyzers})`, [like]);
  await query(`DELETE FROM lab_analyzer_ignored_codes WHERE reason LIKE $1`, [like]);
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

test.describe.serial("LB07 Sysmex XN-330 end to end", () => {
  test.beforeAll(async () => {
    ids.model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'sysmex-xn330'`)).id;
    await cleanUp();
    await setNoOrderReply("no_order");
    startJobWorkers();
    const blood = (await one(`SELECT id FROM lab_sample_types WHERE suffix = 'W'`)).id;
    const report = await one(
      `INSERT INTO lab_report_catalog (name) VALUES ('LB07 CBC') RETURNING id`,
    );
    await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report.id, blood]);
    ids.tests = {};
    for (const [code, name] of Object.entries(TESTS)) {
      ids.tests[code] = String(
        (
          await one(
            `INSERT INTO lab_test_catalog (name, unit, input_type) VALUES ($1, 'x', 'numeric') RETURNING id`,
            [name],
          )
        ).id,
      );
      await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
        report.id,
        ids.tests[code],
      ]);
    }
    await query(
      `INSERT INTO lab_test_ranges (test_id, min_value, max_value) VALUES ($1, 4000, 11000)`,
      [ids.tests.WBC],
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
    await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
      ids.order,
      "LB07 CBC",
    ]);
  });

  test.afterAll(async () => {
    await stopJobWorkers();
    await setNoOrderReply("no_order");
    await cleanUp();
  });

  test("1. admin sets up the XN-330, its symbol codes and an ignored code", async () => {
    ids.bridge = (
      await call("admin", "post", "/api/lab-analyzers/bridges", { name: "LB07 Lab PC" })
    ).body.id;
    ids.key = (
      await call("admin", "post", `/api/lab-analyzers/bridges/${ids.bridge}/key`)
    ).body.key;
    const analyzer = await call("admin", "post", "/api/lab-analyzers/analyzers", {
      bridgeId: ids.bridge,
      modelId: ids.model,
      name: "LB07 XN-330",
      transport: "tcp-server",
      port: "5107",
      mode: "host_query",
    });
    expect(analyzer.status, JSON.stringify(analyzer.body)).toBe(200);
    ids.analyzer = analyzer.body.id;
    for (const [hostCode, testId] of Object.entries(ids.tests)) {
      const code = await call("admin", "post", `/api/lab-analyzers/models/${ids.model}/codes`, {
        hostCode,
        testId,
        valueFactor: hostCode === "WBC" ? 1000 : 1,
      });
      expect(code.status, JSON.stringify(code.body)).toBe(200);
    }
    const ignored = await call("admin", "post", `/api/lab-analyzers/models/${ids.model}/ignored`, {
      hostCodes: ["IG#"],
      reason: "LB07 not reported",
    });
    expect(ignored.status, JSON.stringify(ignored.body)).toBe(200);
    expect(ignored.body.added).toBe(1);
    const mapped = await call("admin", "post", `/api/lab-analyzers/models/${ids.model}/ignored`, {
      hostCodes: ["WBC"],
      reason: "LB07 refused",
    });
    expect(mapped.status).toBe(409);
    const list = await call("admin", "get", `/api/lab-analyzers/models/${ids.model}/ignored`);
    expect(list.body.map((c) => c.hostCode)).toEqual(["IG#"]);
    expect(
      (await call("lab", "get", `/api/lab-analyzers/models/${ids.model}/ignored`)).status,
    ).toBe(403);
  });

  test("2. the lab prints the whole-blood label and sends the tube to processing", async () => {
    const plan = await call(
      "lab",
      "post",
      `/api/giniflow/stations/lab/labels/order/${ids.order}/prepare`,
    );
    expect(plan.status, JSON.stringify(plan.body)).toBe(200);
    const tube = plan.body.samples.find((s) => s.sampleType.suffix === "W");
    ids.accession = tube.accessionNo;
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

  test("3. order queries: mapped codes for the tube, Y or X for unknown tubes, no lookup on a barcode error", async () => {
    const { analyzer } = wireBench();
    const tube = { sampleId: ids.accession, adaptor: "1", position: "1", attribute: "B" };
    const ordered = await analyzer.query(tube);
    expect(ordered.status).toBe("ordered");
    expect(ordered.tests.map((t) => t.code).sort()).toEqual(["HGB", "NEUT#", "PLT", "WBC"]);

    const unknown = { sampleId: "LB07NOPE", adaptor: "1", position: "2", attribute: "B" };
    expect((await analyzer.query(unknown)).status).toBe("no-order");
    await setNoOrderReply("skip");
    expect((await analyzer.query(unknown)).status).toBe("skip");
    await setNoOrderReply("no_order");

    const lookups = log.lookups.length;
    const unread = { sampleId: "ERR000000000012", adaptor: "1", position: "3", attribute: "B" };
    const reply = await analyzer.query(unread);
    expect(reply.status).not.toBe("ordered");
    expect(log.lookups.length).toBe(lookups);
    analyzer.close();
  });

  test("4. results arrive with warnings and images; masked, ignored and unread values are handled", async () => {
    const { analyzer } = wireBench();
    const tube = { sampleId: ids.accession, adaptor: "1", position: "1", attribute: "B" };
    await analyzer.sendResults(
      tube,
      [
        { code: "WBC", value: "6.20", unit: "10*3/uL" },
        { code: "HGB", value: "----", unit: "g/dL", flag: "A" },
        { code: "PLT", value: "250", unit: "10*3/uL", flag: "W" },
        { code: "NEUT#", value: "3.10", unit: "10*3/uL" },
        { code: "IG#", value: "0.02", unit: "10*3/uL" },
        { code: "PDW", value: "11.2", unit: "fL" },
      ],
      { warnings: ["Blasts/Abn_Lympho?", "WBC_Abn_Scattergram"] },
    );
    await analyzer.sendResults(
      { sampleId: "ERR000000000012", adaptor: "1", position: "3", attribute: "B" },
      [{ code: "WBC", value: "5.00", unit: "10*3/uL" }],
    );
    await waitFor(async () => (await rowsOnAnalyzer()).length === 6);
    analyzer.close();
    expect(log.uploads.map((u) => u.status)).toEqual([202, 202]);
    const rows = await rowsOnAnalyzer();
    const seen = rows.map((r) => [r.host_code, r.status, r.value_text, r.instrument_flag]);
    expect(seen.sort()).toEqual(
      [
        ["WBC", "pending", "6200.0", "N"],
        ["HGB", "pending", "----", "A"],
        ["PLT", "pending", "250", "W"],
        ["NEUT#", "pending", "3.10", "N"],
        ["PDW", "unmatched", "11.2", "N"],
        ["WBC", "unmatched", "5.00", "N"],
      ].sort(),
    );
    const onTube = rows.find((r) => r.host_code === "WBC" && r.status === "pending");
    expect(onTube.sample_warnings).toEqual(["Blasts/Abn Lympho?", "WBC Abn Scattergram"]);
    const unread = rows.find((r) => r.host_code === "WBC" && r.status === "unmatched");
    expect(unread.unmatched_reason).toMatch(/could not read the barcode/);
    expect(rows.some((r) => /SCAT|DIST/.test(r.host_code))).toBe(false);

    const review = (await call("lab_admin", "get", "/api/lab-analyzer-review/pending")).body;
    const mine = review.tubes.find((t) => t.accession === ids.accession);
    expect(mine.warnings).toEqual(["Blasts/Abn Lympho?", "WBC Abn Scattergram"]);
    const hgb = mine.results.find((r) => r.hostCode === "HGB");
    expect(hgb.blocked).toMatch(/no value/);
    const refused = await call("lab_admin", "post", "/api/lab-analyzer-review/verify", {
      ids: [hgb.id],
    });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/LB07 Hemoglobin/);
  });

  test("5. lab admin ignores the stray code, verifies the clean values and rejects the masked one in the browser", async ({
    page,
  }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab/processing?view=analyzer");
    const tube = page.getByRole("region", { name: `Tube ${ids.accession} for ${patient.name}` });
    await expect(
      tube.getByRole("list", { name: `Analyzer warnings for tube ${ids.accession}` }),
    ).toContainText("WBC Abn Scattergram");
    await expect(tube.getByRole("row", { name: /LB07 Platelets/ })).toContainText(
      "Low reliability",
    );
    await expect(tube.getByRole("row", { name: /LB07 Hemoglobin/ })).toContainText(
      "Analyzer error",
    );

    const unmatched = page.getByRole("region", { name: "Results Scribe could not match" });
    await unmatched.getByRole("button", { name: "Ignore code PDW" }).click();
    await page.getByLabel("Why (optional)").fill("LB07 research parameter");
    await page.getByRole("button", { name: "Ignore code", exact: true }).click();
    await expect(unmatched.getByRole("button", { name: "Ignore code PDW" })).toHaveCount(0);
    await expect(unmatched).toContainText("could not read the barcode");
    await expect(unmatched.getByRole("button", { name: "Ignore code WBC" })).toHaveCount(0);

    await tube.getByLabel(`Select every result on tube ${ids.accession}`).check();
    await expect(tube.getByRole("status")).toContainText("cannot be verified");
    await expect(tube.getByRole("button", { name: /^Verify/ })).toBeDisabled();
    await tube.getByLabel("Select LB07 Hemoglobin").uncheck();
    await tube.getByRole("button", { name: "Verify 3 selected" }).click();
    await expect(page.getByText("analyzer says: Low reliability")).toBeVisible();
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(tube.getByRole("row", { name: /LB07 Platelets/ })).toHaveCount(0);

    await tube.getByLabel("Select LB07 Hemoglobin").check();
    await tube.getByRole("button", { name: "Reject selected" }).click();
    await page.getByLabel("Reason (required)").fill("Clotted sample, recollect");
    await page.getByRole("dialog").getByRole("button", { name: "Reject", exact: true }).click();
    await expect(tube).toHaveCount(0);

    const saved = (
      await query(
        `SELECT test_name, result::text AS result FROM lab_results
          WHERE patient_id = $1 AND test_name LIKE 'LB07%' ORDER BY test_name`,
        [patient.id],
      )
    ).rows;
    expect(saved).toEqual([
      { test_name: "LB07 ANC", result: "3.1" },
      { test_name: "LB07 Platelets", result: "250" },
      { test_name: "LB07 TLC", result: "6200" },
    ]);
    const pdw = await one(
      `SELECT status, rejected_reason FROM lab_analyzer_results WHERE analyzer_id = $1 AND host_code = 'PDW'`,
      [ids.analyzer],
    );
    expect(pdw).toEqual({ status: "rejected", rejected_reason: "Code set to ignore in Settings" });
    const order = await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [
      ids.order,
    ]);
    expect(order.sample_status).toBe("sample_received");
  });
});
