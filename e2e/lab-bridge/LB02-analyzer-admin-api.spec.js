import { test, expect, request } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { startJobWorkers, stopJobWorkers } = await import("../../server/services/jobs/workers.js");

const ids = {};
const bridgeCall = async (key, path) => {
  const api = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { "x-bridge-key": key },
  });
  const response = await api.get(`/api/lab-bridge${path}`);
  const body = await response.json().catch(() => null);
  await api.dispose();
  return { status: response.status(), body };
};

async function send(role, method, path, data) {
  const api = await apiAs(role);
  const response = await api[method](
    `/api/lab-analyzers${path}`,
    data === undefined ? {} : { data },
  );
  const type = response.headers()["content-type"] || "";
  const body = type.includes("json") ? await response.json() : await response.text();
  await api.dispose();
  return { status: response.status(), body };
}

const admin = (...args) => send("admin", ...args);

const cleanUp = async () => {
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB02%')`,
  );
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB02%')`,
  );
  await query(
    `DELETE FROM lab_analyzer_test_map WHERE lab_test_catalog_id IN (SELECT id FROM lab_test_catalog WHERE name LIKE 'LB02%')`,
  );
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB02%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB02%'`);
  await query(`DELETE FROM lab_analyzer_models WHERE code LIKE 'lb02-%'`);
  await query(
    `DELETE FROM lab_report_tests WHERE report_id IN (SELECT id FROM lab_report_catalog WHERE name LIKE 'LB02%')`,
  );
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB02%'`);
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB02%'`);
};

const versionOf = async (bridgeId) =>
  (await one(`SELECT config_version FROM lab_bridges WHERE id = $1`, [bridgeId])).config_version;

test.describe.serial("LB02 analyzer admin: bridges, analyzers and codes from Settings", () => {
  test.beforeAll(async () => {
    await cleanUp();
    startJobWorkers();
    ids.e411 = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`)).id;
    ids.d10 = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'biorad-d10'`)).id;
    for (const name of ["LB02 TSH", "LB02 T4", "LB02 Cortisol"]) {
      ids[name] = String(
        (await one(`INSERT INTO lab_test_catalog (name) VALUES ($1) RETURNING id`, [name])).id,
      );
    }
    await query(`INSERT INTO lab_test_catalog (name) VALUES ('LB02 Dup'), ('LB02 dup')`);
    const twins = await query(
      `INSERT INTO lab_test_catalog (name) VALUES ('LB02 Twin'), ('LB02 Twin') RETURNING id`,
    );
    ids.twin = String(twins.rows[1].id);
    const report = await one(
      `INSERT INTO lab_report_catalog (name) VALUES ('LB02 Twin report') RETURNING id`,
    );
    await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
      report.id,
      ids.twin,
    ]);
  });

  test.afterAll(async () => {
    await stopJobWorkers();
    await cleanUp();
  });

  test("1. only admin and lab_admin can open analyzer setup", async () => {
    expect((await send("lab", "get", "/overview")).status).toBe(403);
    expect((await send("reception", "get", "/overview")).status).toBe(403);
    const { status, body } = await send("lab_admin", "get", "/overview");
    expect(status).toBe(200);
    expect(body.models.map((m) => m.code)).toEqual(
      expect.arrayContaining(["cobas-e411", "cobas-c311", "sysmex-xn330", "biorad-d10"]),
    );
    expect(body.drivers).toEqual(expect.arrayContaining(["cobas"]));
  });

  test("2. a bridge key is shown once, works, and stops working when rotated or revoked", async () => {
    const created = await admin("post", "/bridges", {
      name: "LB02 Lab PC",
      location: "Lab, 1st floor",
    });
    expect(created.status).toBe(200);
    ids.bridge = created.body.id;
    expect(created.body.hasLiveKey).toBe(false);
    expect((await admin("post", "/bridges", { name: "lb02 lab pc" })).status).toBe(409);

    const issued = await admin("post", `/bridges/${ids.bridge}/key`);
    expect(issued.body.key).toMatch(/^glb_[a-f0-9]{12}_/);
    expect(JSON.stringify((await admin("get", "/overview")).body)).not.toContain(issued.body.key);
    expect((await bridgeCall(issued.body.key, "/config")).status).toBe(200);

    const rotated = await admin("post", `/bridges/${ids.bridge}/key`);
    expect((await bridgeCall(issued.body.key, "/config")).status).toBe(401);
    expect((await bridgeCall(rotated.body.key, "/config")).status).toBe(200);

    expect((await admin("post", `/bridges/${ids.bridge}/revoke`)).body.hasLiveKey).toBe(false);
    expect((await bridgeCall(rotated.body.key, "/config")).status).toBe(401);
    ids.key = (await admin("post", `/bridges/${ids.bridge}/key`)).body.key;

    const audit = await query(
      `SELECT action FROM lab_catalog_audit WHERE entity = 'bridge' AND entity_id = $1 ORDER BY id`,
      [String(ids.bridge)],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      "create",
      "issue_key",
      "rotate_key",
      "revoke_key",
      "rotate_key",
    ]);
  });

  test("3. adding an analyzer checks the line settings and reaches the bridge's config", async () => {
    const base = {
      bridgeId: ids.bridge,
      modelId: ids.e411,
      name: "LB02 e411",
      transport: "serial",
      port: "COM3",
      mode: "host_query",
    };
    const noBaud = await admin("post", "/analyzers", base);
    expect(noBaud.status).toBe(400);
    expect(noBaud.body.error).toMatch(/serial/i);
    expect(
      (
        await admin("post", "/analyzers", {
          ...base,
          name: "LB02 D10",
          modelId: ids.d10,
          baud: 9600,
          dataBits: 8,
          parity: "none",
          stopBits: 1,
        })
      ).body.error,
    ).toMatch(/cannot ask Scribe for orders/);

    const before = await versionOf(ids.bridge);
    const created = await admin("post", "/analyzers", {
      ...base,
      baud: 9600,
      dataBits: 8,
      parity: "none",
      stopBits: 1,
    });
    expect(created.status).toBe(200);
    ids.analyzer = created.body;
    expect(await versionOf(ids.bridge)).toBe(before + 1);
    expect(
      (
        await admin("post", "/analyzers", {
          ...base,
          name: "LB02 other",
          baud: 9600,
          dataBits: 8,
          parity: "none",
          stopBits: 1,
        })
      ).body.error,
    ).toMatch(/already uses this port/);

    const config = await bridgeCall(ids.key, "/config");
    expect(config.body.configVersion).toBe(before + 1);
    expect(config.body.analyzers).toEqual([
      expect.objectContaining({ name: "LB02 e411", mode: "host_query" }),
    ]);
  });

  test("4. switching an analyzer to results only is picked up through the config version", async () => {
    const before = await versionOf(ids.bridge);
    const stale = await admin("put", `/analyzers/${ids.analyzer.id}`, {
      bridgeId: ids.bridge,
      modelId: ids.e411,
      name: "LB02 e411",
      transport: "serial",
      port: "COM3",
      baud: 9600,
      dataBits: 8,
      parity: "none",
      stopBits: 1,
      mode: "results_only",
      expectedUpdatedAt: "2020-01-01T00:00:00Z",
    });
    expect(stale.status).toBe(409);
    const saved = await admin("put", `/analyzers/${ids.analyzer.id}`, {
      bridgeId: ids.bridge,
      modelId: ids.e411,
      name: "LB02 e411",
      transport: "serial",
      port: "COM3",
      baud: 9600,
      dataBits: 8,
      parity: "none",
      stopBits: 1,
      mode: "results_only",
      expectedUpdatedAt: ids.analyzer.updatedAt,
    });
    expect(saved.body.mode).toBe("results_only");
    ids.analyzer = saved.body;
    expect(await versionOf(ids.bridge)).toBe(before + 1);
    expect((await bridgeCall(ids.key, "/config")).body.analyzers[0].mode).toBe("results_only");
  });

  test("5. an analyzer with results waiting for review cannot be turned off", async () => {
    const intake = await one(
      `INSERT INTO lab_bridge_intake (bridge_id, analyzer_id, idempotency_key, payload, status)
       VALUES ($1, $2, 'lb02-pending-0001', $3, 'processed') RETURNING id`,
      [
        ids.bridge,
        ids.analyzer.id,
        {
          sample: { sampleId: "X-S", qc: false, results: [{ code: "1", value: "1", numeric: 1 }] },
        },
      ],
    );
    await query(
      `INSERT INTO lab_analyzer_results (intake_id, result_index, analyzer_id, accession_no, host_code, status, unmatched_reason)
       VALUES ($1, 0, $2, 'X-S', '1', 'unmatched', 'No tube')`,
      [intake.id, ids.analyzer.id],
    );
    const refused = await admin("post", `/analyzers/${ids.analyzer.id}/active`, {
      isActive: false,
      expectedUpdatedAt: ids.analyzer.updatedAt,
    });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe(
      "LB02 e411 has 1 result waiting for review. Verify or reject them first",
    );
    expect(
      (
        await admin("post", `/bridges/${ids.bridge}/active`, {
          isActive: false,
          expectedUpdatedAt: (await admin("get", "/overview")).body.bridges.find(
            (b) => b.id === ids.bridge,
          ).updatedAt,
        })
      ).body.error,
    ).toMatch(/still has 1 active analyzer/);
  });

  test("6. codes: add, refuse a taken code, and keep history when a used code is edited", async () => {
    const added = await admin("post", `/models/${ids.e411}/codes`, {
      hostCode: "820",
      machineCode: "1820",
      testId: ids["LB02 TSH"],
      unit: "uIU/mL",
    });
    expect(added.status).toBe(200);
    expect(
      (
        await admin("post", `/models/${ids.e411}/codes`, {
          hostCode: "820",
          testId: ids["LB02 TSH"],
        })
      ).body.error,
    ).toBe("Host code 820 is already mapped to LB02 TSH");

    const fresh = await admin("put", `/codes/${added.body.id}`, {
      hostCode: "820",
      machineCode: "1820",
      testId: ids["LB02 TSH"],
      unit: "mIU/L",
    });
    expect(fresh.body).toMatchObject({
      replaced: false,
      code: { id: added.body.id, unit: "mIU/L" },
    });

    const usedIntake = await one(
      `INSERT INTO lab_bridge_intake (bridge_id, analyzer_id, idempotency_key, payload, status)
       VALUES ($1, $2, 'lb02-used-0001', '{}', 'processed') RETURNING id`,
      [ids.bridge, ids.analyzer.id],
    );
    await query(
      `INSERT INTO lab_analyzer_results (intake_id, result_index, analyzer_id, accession_no, host_code, map_id, status)
       VALUES ($1, 0, $2, 'USED-S', '820', $3, 'pending')`,
      [usedIntake.id, ids.analyzer.id, added.body.id],
    );
    const used = await admin("put", `/codes/${added.body.id}`, {
      hostCode: "820",
      machineCode: "1820",
      testId: ids["LB02 TSH"],
      unit: "uIU/mL",
    });
    expect(used.body.replaced).toBe(true);
    expect(used.body.code.id).not.toBe(added.body.id);
    const old = await one(
      `SELECT is_active, retired_at IS NOT NULL AS retired FROM lab_analyzer_test_map WHERE id = $1`,
      [added.body.id],
    );
    expect(old).toEqual({ is_active: false, retired: true });
    expect(
      (await one(`SELECT map_id FROM lab_analyzer_results WHERE accession_no = 'USED-S'`)).map_id,
    ).toBe(added.body.id);
    ids.tshCode = used.body.code.id;
  });

  test("7. CSV import: the dry run writes nothing and lists every kind of row", async () => {
    const csv = [
      "host_code,machine_code,test_name,unit,qualitative",
      "820,1820,LB02 TSH,uIU/mL,",
      "21,21,lb02 t4,ug/dL,",
      "280,1280,LB02 CORTISOL,nmol/L,",
      "50,50,Not A Test,,",
      "51,51,LB02 Dup,,",
      "70,70,LB02 TSH,,",
      "70,70,LB02 T4,,",
      "21,21,LB02 T4,ug/dL,",
      "90,90,LB02 Twin,,",
      "bad code,1,x,,",
    ].join("\n");
    const count = async () =>
      (
        await one(`SELECT count(*)::int AS n FROM lab_analyzer_test_map WHERE model_id = $1`, [
          ids.e411,
        ])
      ).n;
    const before = await count();
    const { status, body } = await admin("post", `/models/${ids.e411}/codes/import`, {
      csv,
      dryRun: true,
    });
    expect(status).toBe(200);
    expect(await count()).toBe(before);
    expect(body.problems).toEqual([
      'Line 11: "bad code" — Host code is 1–30 letters, digits or . _ - # % & ( ) ? / + *',
    ]);
    expect(body.summary).toEqual({ new: 4, changed: 0, unchanged: 1, unmatched: 2, duplicate: 2 });
    expect(body.rows.find((r) => r.hostCode === "51").reason).toMatch(/matches 2 catalogue tests/);
    expect(body.rows.find((r) => r.hostCode === "90")).toMatchObject({
      action: "new",
      testId: ids.twin,
    });
    expect(
      (await admin("post", `/models/${ids.e411}/codes/import`, { csv, dryRun: false })).status,
    ).toBe(400);
    ids.csv = [
      "host_code,machine_code,test_name,unit,qualitative",
      "820,1820,LB02 TSH,uIU/mL,",
      "21,21,LB02 T4,ug/dL,",
      "280,1280,LB02 Cortisol,nmol/L,",
    ].join("\n");
  });

  test("8. CSV import runs as a background job; importing the same file again changes nothing", async () => {
    const waitFor = async (jobId) => {
      for (let i = 0; i < 60; i += 1) {
        const status = await admin("get", `/imports/${jobId}`);
        if (["completed", "failed"].includes(status.body.state)) return status.body;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error("import did not finish");
    };
    const started = await admin("post", `/models/${ids.e411}/codes/import`, {
      csv: ids.csv,
      dryRun: false,
    });
    expect(started.body.jobId).toBeTruthy();
    const done = await waitFor(started.body.jobId);
    expect(done, JSON.stringify(done)).toMatchObject({
      state: "completed",
      progress: { done: 2, total: 2 },
      result: { applied: 2 },
    });

    const codes = (await admin("get", `/models/${ids.e411}/codes`)).body;
    expect(codes.map((c) => [c.hostCode, c.testName])).toEqual([
      ["21", "LB02 T4"],
      ["280", "LB02 Cortisol"],
      ["820", "LB02 TSH"],
    ]);
    expect(codes.find((c) => c.hostCode === "820").id).toBe(ids.tshCode);

    const again = await waitFor(
      (await admin("post", `/models/${ids.e411}/codes/import`, { csv: ids.csv, dryRun: false }))
        .body.jobId,
    );
    expect(again.result.applied).toBe(0);
    expect(
      (await admin("post", `/models/${ids.e411}/codes/import`, { csv: ids.csv, dryRun: true })).body
        .summary,
    ).toMatchObject({ new: 0, changed: 0, unchanged: 3 });
  });

  test("9. export gives back a CSV that re-imports unchanged; retiring a code hides it", async () => {
    const exported = await admin("get", `/models/${ids.e411}/codes.csv`);
    expect(exported.body.split("\n")[0]).toBe(
      "host_code,machine_code,test_name,unit,value_factor,qualitative,loinc,test_id",
    );
    expect(exported.body).toContain("280,1280,LB02 Cortisol,nmol/L,1,,");
    const plan = (
      await admin("post", `/models/${ids.e411}/codes/import`, { csv: exported.body, dryRun: true })
    ).body;
    expect(plan.summary.changed).toBe(0);
    const t4 = (await admin("get", `/models/${ids.e411}/codes`)).body.find(
      (c) => c.hostCode === "21",
    );
    expect((await admin("post", `/codes/${t4.id}/retire`)).body.isActive).toBe(false);
    expect(
      (await admin("get", `/models/${ids.e411}/codes`)).body.map((c) => c.hostCode),
    ).not.toContain("21");
    expect(
      (await admin("get", `/models/${ids.e411}/codes?all=1`)).body.map((c) => c.hostCode),
    ).toContain("21");
  });

  test("11. a test_id column pins a code to one catalogue test, and a wrong name beside it is flagged", async () => {
    const csv = [
      "host_code,test_name,test_id",
      `DUP1,,${ids["LB02 TSH"]}`,
      `DUP2,LB02 Cortisol,${ids["LB02 TSH"]}`,
      "DUP3,,999999999",
      "NEUT#,LB02 T4,",
    ].join("\n");
    const { status, body } = await admin("post", `/models/${ids.e411}/codes/import`, {
      csv,
      dryRun: true,
    });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.problems).toEqual([]);
    const byCode = Object.fromEntries(body.rows.map((row) => [row.hostCode, row]));
    expect(byCode.DUP1).toMatchObject({ action: "new", catalogName: "LB02 TSH" });
    expect(byCode.DUP2.action).toBe("unmatched");
    expect(byCode.DUP2.reason).toMatch(/is "LB02 TSH", not "LB02 Cortisol"/);
    expect(byCode.DUP3.reason).toMatch(/not in the catalogue/);
    expect(byCode["NEUT#"]).toMatchObject({ action: "new", catalogName: "LB02 T4" });
  });

  test("10. test search finds catalogue tests for the code form", async () => {
    const { body } = await admin("get", "/tests?q=lb02 cort");
    expect(body.map((t) => t.name)).toEqual(["LB02 Cortisol"]);
  });
});
