import { test, expect, request } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { monitorBridges } = await import("../../server/services/labBridge/monitor.js");

const ids = {};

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

async function review(role, method, path, data) {
  const api = await apiAs(role);
  const response = await api[method](`/api/lab-analyzer-review${path}`, data ? { data } : {});
  const body = await response.json();
  await api.dispose();
  return { status: response.status(), body };
}

const openAlert = (key) =>
  one(
    `SELECT title, body, capability, severity FROM notifications
      WHERE dedupe_key = $1 AND resolved_at IS NULL`,
    [key],
  );

const cleanUp = async () => {
  await query(
    `DELETE FROM lab_analyzer_results WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB11%')`,
  );
  await query(
    `DELETE FROM lab_bridge_intake WHERE analyzer_id IN (SELECT id FROM lab_analyzers WHERE name LIKE 'LB11%')`,
  );
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB11%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB11%'`);
  await query(`DELETE FROM notifications WHERE dedupe_key LIKE 'lab-bridge:%'`);
};

const RAW = ["H|\\^&|||c311", "P|1", "O|1|LB11-S||^^^767", "R|1|^^^767|9#8|mg/dL", "L|1|N"];

test.describe.serial("LB11 nothing an analyzer sends is lost without a trace", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-c311'`)).id;
    const key = generateBridgeKey();
    const lab = await one(
      `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, last_heartbeat_at, heartbeat)
       VALUES ('LB11 Lab PC', $1, $2, now(), '{}'::jsonb) RETURNING id`,
      [key.prefix, key.hash],
    );
    ids.key = key.key;
    ids.bridge = lab.id;
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers
           (bridge_id, model_id, name, transport, port, baud, data_bits, parity, stop_bits, mode,
            link_state)
         VALUES ($1, $2, 'LB11 c311', 'serial', 'COM6', 9600, 8, 'none', 1, 'results_only',
                 'connected')
         RETURNING id`,
        [lab.id, model],
      )
    ).id;
  });

  test.afterAll(cleanUp);

  test("1. an unreadable message is stored once with its raw text and raises an alert", async () => {
    const payload = {
      idempotencyKey: `gu-lb11-${Date.now()}`,
      analyzerId: ids.analyzer,
      unreadable: { reason: "frame 3 arrived, 2 expected", lines: RAW },
    };
    const first = await bridge("post", "/results", payload);
    expect(first.status).toBe(202);
    const again = await bridge("post", "/results", payload);
    expect(again.body).toMatchObject({ intakeId: first.body.intakeId, duplicate: true });
    const both = await bridge("post", "/results", {
      ...payload,
      idempotencyKey: `gu-lb11-both-${Date.now()}`,
      sample: { sampleId: "X", qc: false, results: [{ code: "767", value: "1", numeric: 1 }] },
    });
    expect(both.status).toBe(400);
    ids.unreadable = first.body.intakeId;
    const stored = await one(
      `SELECT status, raw_text, error FROM lab_bridge_intake WHERE id = $1`,
      [ids.unreadable],
    );
    expect(stored).toEqual({
      status: "unreadable",
      raw_text: RAW.join("\n"),
      error: "frame 3 arrived, 2 expected",
    });
    await monitorBridges();
    const alert = await openAlert("lab-bridge:messages");
    expect(alert.severity).toBe("critical");
    expect(alert.capability).toBe("LAB_ANALYZER_REVIEW");
    expect(alert.body).toMatch(/1 could not be read/);
  });

  test("2. a failed message can be retried; an unreadable one cannot", async () => {
    ids.failed = (
      await one(
        `INSERT INTO lab_bridge_intake
           (bridge_id, analyzer_id, idempotency_key, payload, status, attempts, error)
         VALUES ($1, $2, $3, $4, 'failed', 5, 'connection terminated') RETURNING id`,
        [
          ids.bridge,
          ids.analyzer,
          `gb-lb11-failed-${Date.now()}`,
          {
            sample: {
              sampleId: "LB11-NOPE",
              qc: false,
              results: [{ code: "767", value: "98", numeric: 98, alarms: [] }],
            },
          },
        ],
      )
    ).id;
    const list = await review("lab_admin", "get", "/messages");
    expect(list.body.map((m) => m.id).sort()).toEqual(
      [Number(ids.failed), Number(ids.unreadable)].sort(),
    );
    const failed = list.body.find((m) => m.id === Number(ids.failed));
    expect(failed).toMatchObject({ status: "failed", barcode: "LB11-NOPE", values: 1 });
    const bad = await review("lab_admin", "post", `/messages/${ids.unreadable}/retry`);
    expect(bad.status).toBe(409);
    const ok = await review("lab_admin", "post", `/messages/${ids.failed}/retry`);
    expect(ok.status).toBe(200);
    expect(ok.body.retried).toBe(true);
    const after = await one(`SELECT status FROM lab_bridge_intake WHERE id = $1`, [ids.failed]);
    expect(after.status).toBe("processed");
    const unmatched = (await review("lab_admin", "get", "/pending")).body.tubes.find(
      (t) => t.accession === "LB11-NOPE",
    );
    expect(unmatched.results).toHaveLength(1);
  });

  test("3. marking an unreadable message handled needs a note and clears the alert", async ({
    page,
  }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab?view=analyzer");
    const box = page.getByRole("region", { name: "Analyzer messages that need attention" });
    await expect(box.getByText("Could not be read", { exact: true })).toBeVisible();
    await box.getByText("What the analyzer sent").click();
    await expect(box.getByText("R|1|^^^767|9#8|mg/dL")).toBeVisible();
    await box.getByRole("button", { name: "Mark handled" }).click();
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", { name: "Mark handled" });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("textbox").fill("Entered 98 mg/dL by hand from the printout");
    await confirm.click();
    await expect(box).toHaveCount(0);
    const stored = await one(
      `SELECT status, resolved_note, resolved_by IS NOT NULL AS by FROM lab_bridge_intake WHERE id = $1`,
      [ids.unreadable],
    );
    expect(stored).toEqual({
      status: "resolved",
      resolved_note: "Entered 98 mg/dL by hand from the printout",
      by: true,
    });
    await monitorBridges();
    const gone = await query(
      `SELECT 1 FROM notifications WHERE dedupe_key = 'lab-bridge:messages' AND resolved_at IS NULL`,
    );
    expect(gone.rows).toHaveLength(0);
  });

  test("4. a bridge that keeps dropping messages raises a setup alert", async () => {
    await query(`UPDATE lab_bridges SET heartbeat = $2 WHERE id = $1`, [
      ids.bridge,
      { discarded: { [ids.analyzer]: 3 } },
    ]);
    await monitorBridges();
    const alert = await openAlert(`lab-bridge:discarded:${ids.bridge}`);
    expect(alert.title).toBe("LB11 Lab PC could not read 3 messages since it started");
    expect(alert.capability).toBe("LAB_ANALYZER_CONFIG");
  });
});
