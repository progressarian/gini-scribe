import { test, expect, request } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { autoRetryFailed } = await import("../../server/services/labBridge/messages.js");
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
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'LB11'`);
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
    await query(
      `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes)
       SELECT $1, 'LB11A', id, 'LB11' FROM lab_test_catalog ORDER BY id LIMIT 1`,
      [model],
    );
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

  const addMessage = async (sample, { status = "failed", error = "boom", raw = null } = {}) =>
    Number(
      (
        await one(
          `INSERT INTO lab_bridge_intake
             (bridge_id, analyzer_id, idempotency_key, payload, status, attempts, error, raw_text)
           VALUES ($1, $2, $3, $4, $5, 5, $6, $7) RETURNING id`,
          [
            ids.bridge,
            ids.analyzer,
            `gb-lb11-${Math.random().toString(36).slice(2)}`,
            sample ? { sample } : { unreadable: { reason: error } },
            status,
            error,
            raw,
          ],
        )
      ).id,
    );

  test("5. a failed message is corrected on the screen and goes to review", async ({ page }) => {
    const id = await addMessage(
      {
        sampleId: "LB11-FIX",
        qc: false,
        results: [
          { code: "767", value: "9.8", numeric: 9.8, alarms: [] },
          { code: "781", value: "28", numeric: 28, alarms: [] },
        ],
      },
      { error: 'date/time field value out of range: "0000-00-00T00:00:00"' },
    );
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab?view=analyzer");
    const box = page.getByRole("region", { name: "Analyzer messages that need attention" });
    await expect(
      box.getByText("The analyzer sent a date or time that does not exist."),
    ).toBeVisible();
    await expect(box.getByText(/date\/time field/)).toHaveCount(0);
    await box.getByRole("button", { name: "Fix values" }).click();
    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: "Save and send to review" });
    const inputs = dialog.getByRole("textbox", { name: /^Value for/ });
    await expect(inputs).toHaveCount(2);
    await inputs.first().fill("9.8.1");
    await expect(dialog.getByText("Enter a number, such as 4.5 or <0.1")).toBeVisible();
    await expect(save).toBeDisabled();
    await inputs.first().fill("98");
    await expect(dialog.getByText("Analyzer sent 9.8")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.getByText(/Your changes are not saved/)).toBeVisible();
    await dialog.getByRole("checkbox").nth(1).click();
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(box).toHaveCount(0);
    const { rows } = await query(
      `SELECT host_code, value_text, status, sample_warnings FROM lab_analyzer_results
        WHERE intake_id = $1`,
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ host_code: "767", value_text: "98", status: "unmatched" });
    expect(rows[0].sample_warnings.join(" ")).toMatch(/Changed by hand: .* 9\.8 → 98/);
    expect(rows[0].sample_warnings.join(" ")).toMatch(/Left out by hand: .* 28/);
    const audit = await one(
      `SELECT before, actor_id FROM lab_catalog_audit
        WHERE entity = 'bridge_intake' AND entity_id = $1 AND action = 'fix'`,
      [String(id)],
    );
    expect(audit.before.payload.sample.results).toHaveLength(2);
    expect(audit.actor_id).not.toBeNull();
  });

  test("6. an unreadable message can be typed in; bad input is refused", async () => {
    const id = await addMessage(null, { status: "unreadable", error: "frame 3", raw: "R|1" });
    const row = (value, index = null, code = "LB11A") => ({ index, code, value });
    const send = (results, barcode = "LB11-TYPED") =>
      review("lab_admin", "post", `/messages/${id}/fix`, { barcode, results });
    expect((await send([])).status).toBe(400);
    expect((await send([row("4.5.1")])).status).toBe(400);
    expect((await send([row("4.5"), row("4.6")])).status).toBe(400);
    expect((await send([row("4.5", null, "NOSUCH")])).status).toBe(400);
    expect((await send([row("4.5", 0)])).status).toBe(409);
    const ok = await send([row("<4.5")]);
    expect(ok.status).toBe(200);
    expect(
      await one(`SELECT value_text, comparator FROM lab_analyzer_results WHERE intake_id = $1`, [
        id,
      ]),
    ).toEqual({ value_text: "4.5", comparator: "<" });
    expect((await send([row("5")])).status).toBe(409);
  });

  test("7. values that still cannot be saved leave the message as it was", async () => {
    const id = await addMessage({
      sampleId: "LB11-BAD",
      qc: false,
      results: [{ code: "767", value: "1", numeric: 1, comparator: "~", alarms: [] }],
    });
    const out = await review("lab_admin", "post", `/messages/${id}/fix`, {
      barcode: "LB11-CHANGED",
      results: [{ index: 0, code: "767", value: "~1" }],
    });
    expect(out.status).toBe(409);
    expect(out.body.error).not.toMatch(/constraint|relation/);
    const after = await one(
      `SELECT status, payload->'sample'->>'sampleId' AS tube FROM lab_bridge_intake WHERE id = $1`,
      [id],
    );
    expect(after).toEqual({ status: "failed", tube: "LB11-BAD" });
  });

  test("8. a failed message that can now be saved is fixed without anyone pressing Retry", async () => {
    const zero = "0000-00-00T00:00:00";
    const sample = (sampleId, extra = {}) => ({
      sampleId,
      qc: false,
      results: [
        { code: "LB11A", value: "4", numeric: 4, alarms: [], startedAt: zero, completedAt: zero },
      ],
      reportedAt: zero,
      ...extra,
    });
    const good = await addMessage(sample("LB11-AUTO"));
    const bad = await addMessage(
      sample("LB11-STUCK", {
        results: [{ code: "LB11A", value: "4", numeric: 4, comparator: "~", alarms: [] }],
      }),
    );
    const unreadable = await addMessage(null, { status: "unreadable", error: "frame 3" });
    await autoRetryFailed();
    const { rows } = await query(
      `SELECT id::int AS id, status, attempts FROM lab_bridge_intake
        WHERE id = ANY($1::bigint[]) ORDER BY id`,
      [[good, bad, unreadable]],
    );
    expect(rows).toEqual([
      { id: good, status: "processed", attempts: 1 },
      { id: bad, status: "failed", attempts: 6 },
      { id: unreadable, status: "unreadable", attempts: 5 },
    ]);
    const saved = await one(
      `SELECT count(*)::int AS n, bool_and(measured_at IS NOT NULL) AS timed
         FROM lab_analyzer_results WHERE intake_id = $1`,
      [good],
    );
    expect(saved).toEqual({ n: 1, timed: true });
    for (let i = 0; i < 8; i += 1) await autoRetryFailed();
    expect(
      (await one(`SELECT attempts FROM lab_bridge_intake WHERE id = $1`, [bad])).attempts,
    ).toBe(12);
  });
});
