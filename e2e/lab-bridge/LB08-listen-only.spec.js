import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { ENQ, EOT } from "../../lab-bridge/src/astm/constants.js";
import { frameRecords } from "../../lab-bridge/src/astm/frame.js";
import { Bridge } from "../../lab-bridge/src/bridge/bridge.js";
import { checkLocalConfig } from "../../lab-bridge/src/bridge/localConfig.js";
import { ScribeClient } from "../../lab-bridge/src/bridge/scribeClient.js";
import { SimulatedAnalyzer } from "../../lab-bridge/src/sim/analyzer.js";

assertTestDatabase(process.env.DATABASE_URL);
const { startJobWorkers, stopJobWorkers } = await import("../../server/services/jobs/workers.js");
const { monitorBridges } = await import("../../server/services/labBridge/monitor.js");
const { sameValue } = await import("../../server/services/labBridge/testing.js");
const { getLabCanonical } = await import("../../server/utils/labCanonical.js");
const { default: pool } = await import("../../server/config/db.js");

const patient = PATIENTS.general;
const CASE = { caseNo: "LB08-CASE-1", number: "G98081" };
const SHARED = { number: "G98082" };
const TESTS = { tsh: "LB08 TSH", t4: "LB08 Free T4" };
const ids = {};
const like = "LB08%";
let bridge;
let line;
let dir;

const call = async (role, method, path, data) => {
  const api = await apiAs(role);
  const response = await api[method](path, data === undefined ? {} : { data });
  const body = await response.json().catch(() => null);
  await api.dispose();
  return { status: response.status(), body };
};

const waitFor = async (check, ms = 20000) => {
  const until = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > until) throw new Error("Timed out waiting");
    await new Promise((r) => setTimeout(r, 150));
  }
};

const rowsFor = async (accession) =>
  (
    await query(
      `SELECT r.id::int AS id, r.host_code, r.status, r.value_text, r.patient_id, r.unmatched_reason
         FROM lab_analyzer_results r
        WHERE r.analyzer_id = $1 AND r.accession_no = $2 ORDER BY r.id`,
      [ids.analyzer, accession],
    )
  ).rows;

const simulator = new SimulatedAnalyzer(new PassThrough(), { model: "e411" });
const say = (sampleId, results, options) => {
  const records = simulator.resultRecords({ sampleId }, results, options);
  line.write(Buffer.concat([Buffer.from([ENQ]), ...frameRecords(records), Buffer.from([EOT])]));
};

const setMode = async (mode, extra = {}) => {
  const overview = await call("admin", "get", "/api/lab-analyzers/overview");
  const current = overview.body.analyzers.find((a) => a.id === ids.analyzer);
  return call("admin", "put", `/api/lab-analyzers/analyzers/${ids.analyzer}`, {
    bridgeId: ids.bridge,
    modelId: ids.model,
    name: "LB08 e411",
    transport: "serial",
    port: "COM7",
    baud: 9600,
    dataBits: 8,
    parity: "none",
    stopBits: 1,
    mode,
    expectedUpdatedAt: current.updatedAt,
    ...extra,
  });
};

const cleanUp = async () => {
  const analyzers = `(SELECT id FROM lab_analyzers WHERE name LIKE $1)`;
  for (const table of ["lab_analyzer_results", "lab_analyzer_qc_results", "lab_bridge_intake"]) {
    await query(`DELETE FROM ${table} WHERE analyzer_id IN ${analyzers}`, [like]);
  }
  await query(
    `DELETE FROM lab_analyzer_test_map WHERE lab_test_catalog_id IN
       (SELECT id FROM lab_test_catalog WHERE name LIKE $1)`,
    [like],
  );
  await query(`DELETE FROM lab_analyzers WHERE name LIKE $1`, [like]);
  await query(`DELETE FROM lab_bridges WHERE name LIKE $1`, [like]);
  await query(`DELETE FROM notifications WHERE dedupe_key LIKE 'lab-bridge:%'`);
  await query(`DELETE FROM lab_results WHERE patient_id = $1 AND test_name LIKE $2`, [
    patient.id,
    like,
  ]);
  await query(`DELETE FROM giniflow_lab_samples WHERE case_no = ANY($1)`, [
    [CASE.number, SHARED.number],
  ]);
  await query(`DELETE FROM lab_cases WHERE case_no LIKE $1`, [like]);
  await query(
    `DELETE FROM lab_report_tests WHERE report_id IN (SELECT id FROM lab_report_catalog WHERE name LIKE $1)`,
    [like],
  );
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE $1`, [like]);
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE $1`, [like]);
};

const addCase = (caseNo, number, healthrayType) =>
  query(
    `INSERT INTO lab_cases (case_no, patient_case_no, case_uid, lab_case_id, patient_id, test_names,
                            case_date, raw_list_json)
     VALUES ($1, $2, $1, $3, $4, $5, (now() AT TIME ZONE 'Asia/Kolkata')::date, $6)`,
    [
      caseNo,
      number,
      Math.floor(Math.random() * 1e9),
      patient.id,
      Object.values(TESTS),
      {
        case_reports: [
          {
            tests: Object.values(TESTS).map((name, i) => ({ case_report_id: i + 1, name })),
          },
        ],
        sample_accessions_new: [
          {
            sample_id: 1,
            sample_type_id: healthrayType,
            report_tests: [{ case_report_id: 1 }, { case_report_id: 2 }],
          },
        ],
      },
    ],
  );

test.describe.serial("LB08 listen only: hear the analyzer beside HealthRay", () => {
  let bridgeKey;

  async function startBridge(mode) {
    const local = checkLocalConfig(
      { scribeUrl: API_URL, bridgeKey, allowedPorts: ["COM7"], dataDir: dir, mode },
      join(dir, "config.json"),
    );
    const quiet = () => {};
    const opened = [];
    bridge = new Bridge({
      local,
      client: new ScribeClient(local),
      log: { info: quiet, warn: quiet, error: quiet },
      version: "e2e",
      pollMs: 500,
      lineOptions: {
        open: async (_line, options) => {
          opened.push(options.listenOnly);
          line = new PassThrough();
          const stream = line;
          return { stream, close: () => stream.destroy() };
        },
      },
    });
    await bridge.start();
    return opened;
  }

  test.beforeAll(async () => {
    await cleanUp();
    startJobWorkers();
    ids.model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`)).id;
    const serum = await one(
      `SELECT healthray_sample_type_id AS id FROM lab_sample_types WHERE suffix = 'S'`,
    );
    for (const [key, name] of Object.entries(TESTS)) {
      const row = await one(
        `INSERT INTO lab_test_catalog (name, unit, input_type) VALUES ($1, 'x', 'numeric') RETURNING id`,
        [name],
      );
      ids[key] = String(row.id);
      const report = await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [
        name,
      ]);
      await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
        report.id,
        row.id,
      ]);
    }
    await addCase(CASE.caseNo, CASE.number, Number(serum.id));
    await addCase("LB08-CASE-2", SHARED.number, Number(serum.id));
    await addCase("LB08-CASE-3", SHARED.number, Number(serum.id));
  });

  test.afterAll(async () => {
    await bridge?.stop();
    simulator.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
    await stopJobWorkers();
    await cleanUp();
  });

  test("1. listen only is a serial mode and reaches the lab PC program", async () => {
    ids.bridge = (
      await call("admin", "post", "/api/lab-analyzers/bridges", { name: "LB08 Lab PC" })
    ).body.id;
    const { key } = (await call("admin", "post", `/api/lab-analyzers/bridges/${ids.bridge}/key`))
      .body;
    const analyzer = {
      bridgeId: ids.bridge,
      modelId: ids.model,
      name: "LB08 e411",
      transport: "serial",
      port: "COM7",
      baud: 9600,
      dataBits: 8,
      parity: "none",
      stopBits: 1,
      mode: "listen",
    };
    const network = await call("admin", "post", "/api/lab-analyzers/analyzers", {
      ...analyzer,
      transport: "tcp-server",
      port: "5000",
    });
    expect(network.status).toBe(400);
    const saved = await call("admin", "post", "/api/lab-analyzers/analyzers", analyzer);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    ids.analyzer = saved.body.id;
    for (const [hostCode, testId] of [
      ["908", ids.tsh],
      ["909", ids.t4],
    ]) {
      const code = await call("admin", "post", `/api/lab-analyzers/models/${ids.model}/codes`, {
        hostCode,
        testId,
      });
      expect(code.status, JSON.stringify(code.body)).toBe(200);
    }

    bridgeKey = key;
    dir = mkdtempSync(join(tmpdir(), "lb08-"));
    const opened = await startBridge();
    expect(opened).toEqual([true]);
  });

  test("2. a tube labelled by HealthRay is matched and stored view only", async () => {
    const accession = `${CASE.number}-S`;
    expect(
      await one(`SELECT count(*)::int AS n FROM giniflow_lab_samples WHERE accession_no = $1`, [
        accession,
      ]),
    ).toEqual({ n: 0 });
    say(accession, [
      { code: "908", value: "2.61", unit: "uIU/mL" },
      { code: "909", value: "1.32", unit: "ng/dL" },
      { code: "997", value: "5", unit: "x" },
    ]);
    const rows = await waitFor(async () => {
      const found = await rowsFor(accession);
      return found.length === 3 && found;
    });
    expect(rows.map((r) => [r.host_code, r.status, r.patient_id])).toEqual([
      ["908", "observed", patient.id],
      ["909", "observed", patient.id],
      ["997", "observed", patient.id],
    ]);
    expect(rows[2].unmatched_reason).toBe("No active mapping for host code 997");
    ids.heard = rows.map((r) => r.id);
  });

  test("3. heard results cannot be verified or rejected, and raise no waiting alert", async () => {
    const verify = await call("lab_admin", "post", "/api/lab-analyzer-review/verify", {
      ids: ids.heard.slice(0, 2),
    });
    expect(verify.status).toBe(409);
    const reject = await call("lab_admin", "post", "/api/lab-analyzer-review/reject", {
      ids: [ids.heard[0]],
      reason: "should not work",
    });
    expect(reject.status).toBe(409);
    const pending = await call("lab_admin", "get", "/api/lab-analyzer-review/pending");
    expect(pending.body.tubes.filter((t) => t.accession.startsWith(CASE.number))).toEqual([]);
    await query(
      `UPDATE lab_analyzer_results SET created_at = now() - interval '40 minutes' WHERE id = ANY($1)`,
      [ids.heard],
    );
    await monitorBridges(pool);
    const waiting = await one(
      `SELECT count(*)::int AS n FROM lab_analyzer_results
        WHERE status IN ('pending', 'unmatched') AND created_at < now() - interval '30 minutes'`,
    );
    const alerts = await query(
      `SELECT dedupe_key FROM notifications WHERE dedupe_key = 'lab-bridge:waiting'`,
    );
    expect(waiting.n).toBe(0);
    expect(alerts.rows).toEqual([]);
    await query(`UPDATE lab_analyzer_results SET created_at = now() WHERE id = ANY($1)`, [
      ids.heard,
    ]);
    const saved = await one(
      `SELECT count(*)::int AS n FROM lab_results WHERE patient_id = $1 AND test_name LIKE $2`,
      [patient.id, like],
    );
    expect(saved.n).toBe(0);
  });

  test("4. an ambiguous case number, an unknown tube and an unread barcode are never guessed", async () => {
    say(`${SHARED.number}-S`, [{ code: "908", value: "1.1" }]);
    say("G98089-S", [{ code: "908", value: "1.2" }]);
    say("@40", [{ code: "908", value: "1.3" }]);
    const reason = async (accession) =>
      waitFor(async () => (await rowsFor(accession))[0]?.unmatched_reason);
    expect(await reason(`${SHARED.number}-S`)).toContain("more than one case");
    expect(await reason("G98089-S")).toBe("No tube with barcode G98089-S");
    expect(await reason("@40")).toContain("could not read the barcode");
  });

  test("5. the Testing tab compares with HealthRay and offers no way to verify", async ({
    page,
  }) => {
    await query(
      `INSERT INTO lab_results (patient_id, test_date, test_name, canonical_name, result, unit, source)
       VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date, $2, $3, 2.6, 'uIU/mL', 'lab_healthray')`,
      [
        patient.id,
        TESTS.tsh,
        getLabCanonical(TESTS.tsh, "uIU/mL") || TESTS.tsh.toLowerCase().replace(/\s+/g, "_"),
      ],
    );
    expect((await call("lab", "get", "/api/lab-analyzer-review/testing")).status).toBe(403);
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab/processing?view=analyzer");
    await expect(
      page
        .getByRole("list", { name: "Analyzer connections" })
        .getByText("Listening only (testing)"),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Testing" }).click();
    const table = page.getByRole("table", { name: "Testing results" });
    const tsh = table.getByRole("row", { name: new RegExp(`${CASE.number}-S.*LB08 TSH`) });
    await expect(tsh).toContainText(patient.name);
    await expect(tsh).toContainText("2.61 uIU/mL");
    await expect(tsh).toContainText("2.6 uIU/mL");
    await expect(tsh).toContainText("Match");
    await expect(
      table.getByRole("row", { name: new RegExp(`${CASE.number}-S.*LB08 Free T4`) }),
    ).toContainText("Waiting for HealthRay");
    await expect(table.getByRole("row", { name: /G98089-S/ })).toContainText("Not matched");
    await expect(
      page.getByRole("region", { name: "Testing beside HealthRay" }).getByRole("button", {
        name: /verify/i,
      }),
    ).toHaveCount(0);
  });

  test("6. the PC's Read only mode holds until it is switched to Full; what was heard stays view only", async () => {
    const tube = `${CASE.number}-S`;
    const send = (value) => {
      const records = simulator.resultRecords({ sampleId: tube }, [
        { code: "908", value, unit: "uIU/mL" },
      ]);
      line.write(Buffer.from([ENQ]));
      line.write(Buffer.concat([...frameRecords(records), Buffer.from([EOT])]));
    };
    const statuses = async () => (await rowsFor(tube)).map((r) => r.status);
    expect((await setMode("results_only")).status).toBe(200);
    await waitFor(
      () =>
        bridge.plan.find((p) => p.configured.id === ids.analyzer)?.configured.mode ===
        "results_only",
    );
    expect(bridge.lines.get(ids.analyzer).analyzer.mode).toBe("listen");
    send("2.55");
    await waitFor(async () => (await statuses()).length === 4);
    expect(await statuses()).toEqual(Array(4).fill("observed"));

    await bridge.stop();
    expect(await startBridge("full")).toEqual([false]);
    await waitFor(() => bridge.lines.get(ids.analyzer)?.linkState === "connected");
    const live = await call("lab_admin", "get", "/api/lab-analyzer-review/status");
    expect(live.body.find((a) => a.id === ids.analyzer).mode).toBe("results_only");
    send("2.61");
    await waitFor(async () => (await statuses()).length === 5);
    expect(await statuses()).toEqual([...Array(4).fill("observed"), "pending"]);
    const retry = await call("lab_admin", "post", "/api/lab-analyzer-review/retry-unmatched");
    expect(retry.status).toBe(200);
    expect((await rowsFor("G98089-S"))[0].status).toBe("observed");
  });

  test("7. values are compared at the precision both sides give", () => {
    expect(sameValue("2.613", "2.61")).toBe(true);
    expect(sameValue("2.66", "2.6")).toBe(false);
    expect(sameValue("5.4", "5")).toBe(false);
    expect(sameValue("234.6", "235")).toBe(true);
    expect(sameValue("<0.05", "< 0.05")).toBe(true);
    expect(sameValue("0.05", "<0.05")).toBe(false);
  });
});
