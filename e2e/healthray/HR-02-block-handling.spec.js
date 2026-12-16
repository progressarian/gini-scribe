import { execFile } from "node:child_process";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { TEST_DATABASE_URL } from "../setup/guard.mjs";

const run = promisify(execFile);
const PROBE = fileURLToPath(new URL("./blockProbe.mjs", import.meta.url));
const LOGIN = "healthray_login_cooldown";
const BILL = "healthray_bill_cooldown";
const SLOT = "healthray_bill_last_read_at";
const SESSION = "healthray_session";
const KEYS = [LOGIN, BILL, SLOT].flatMap((key) => [key, `${key}:${hostname()}`]).concat(SESSION);
const SIGN_IN = "/api/v2/users/sign_in";

const html = (status) => ({
  status,
  headers: { "content-type": "text/html" },
  body: "<html>Request blocked by firewall</html>",
});
const json = (data, headers = {}) => ({
  status: 200,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify({ status: 200, data }),
});

async function probe(action, replies, env = {}) {
  const { stdout } = await run(process.execPath, [PROBE, JSON.stringify({ action, replies })], {
    env: {
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      HEALTHRAY_SYNC_HOURS: "0-24",
      HEALTHRAY_MOBILE: "0000000000",
      HEALTHRAY_PASSWORD: "stub",
      HEALTHRAY_SESSION: "",
      HEALTHRAY_PROXY_URL: "",
      HEALTHRAY_IGNORE_SHARED_BLOCK: "",
      ...env,
    },
  });
  return JSON.parse(stdout.slice(stdout.indexOf("PROBE:") + 6));
}

const kv = async (key) => (await one(`SELECT value FROM app_kv WHERE key = $1`, [key]))?.value;
const setKv = (key, value) =>
  query(`INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())`, [
    key,
    JSON.stringify(value),
  ]);
const clearKeys = () => query(`DELETE FROM app_kv WHERE key = ANY($1)`, [KEYS]);

test.describe.serial("HR-02 A HealthRay block is named, kept and not made worse", () => {
  let saved = [];

  test.beforeAll(async () => {
    saved = (await query(`SELECT key, value FROM app_kv WHERE key = ANY($1)`, [KEYS])).rows;
  });

  test.beforeEach(async () => {
    await clearKeys();
    await setKv(SESSION, { cookie: "stub-session" });
  });

  test.afterAll(async () => {
    await clearKeys();
    for (const row of saved) await setKv(row.key, row.value);
  });

  test("1. a 403 page pauses requests without trying to log in", async () => {
    const first = await probe("doctors", [html(403)]);
    expect(first.failure.blocked).toBe(true);
    expect(first.requests).toHaveLength(1);
    expect(first.requests).not.toContain(SIGN_IN);
    expect(first.logs.join("\n")).toContain("Request blocked by firewall");
    expect(first.logs.join("\n")).not.toContain("Session expired");
    expect((await kv(LOGIN)).until).toBeGreaterThan(Date.now());

    const second = await probe("doctors", [json([])]);
    expect(second.failure.blocked).toBe(true);
    expect(second.requests).toHaveLength(0);
  });

  test("2. an ordinary HTML page still logs in again", async () => {
    const login = json({ id: 7 }, { "set-cookie": "connect.sid=fresh; Path=/" });
    const r = await probe("doctors", [html(200), login, json([{ id: 1 }])]);
    expect(r.failure).toBeNull();
    expect(r.requests[1]).toBe(SIGN_IN);
    expect(r.result).toEqual([{ id: 1 }]);
  });

  test("3. a refused bill read pauses bill reads only", async () => {
    const r = await probe("billThenDoctors", [html(403), json([{ id: 1 }])]);
    expect(r.failure).toBeNull();
    expect(r.result).toEqual({ billRefused: true, doctors: [{ id: 1 }] });
    expect((await kv(BILL)).until).toBeGreaterThan(Date.now());
    expect(await kv(LOGIN)).toBeUndefined();
    expect((await probe("bill", [])).requests).toHaveLength(0);
  });

  test("4. a local pause survives a restart and leaves the shared pause alone", async () => {
    const shared = { until: Date.now() + 3_600_000, blockCount: 2, reason: "IP likely blocked" };
    await setKv(LOGIN, shared);
    const local = { HEALTHRAY_IGNORE_SHARED_BLOCK: "1" };

    const first = await probe("doctors", [html(403)], local);
    expect(first.requests).toHaveLength(1);
    expect((await kv(`${LOGIN}:${hostname()}`)).until).toBeGreaterThan(Date.now());

    const restarted = await probe("doctors", [json([])], local);
    expect(restarted.failure.blocked).toBe(true);
    expect(restarted.requests).toHaveLength(0);
    expect(await kv(LOGIN)).toEqual(shared);
  });

  test("5. a local login does not clear the shared pause", async () => {
    const shared = { until: Date.now() + 3_600_000, blockCount: 2, reason: "IP likely blocked" };
    await setKv(LOGIN, shared);
    const login = json({ id: 7 }, { "set-cookie": "connect.sid=fresh; Path=/" });
    const r = await probe("doctors", [html(200), login, json([{ id: 1 }])], {
      HEALTHRAY_IGNORE_SHARED_BLOCK: "1",
    });
    expect(r.failure).toBeNull();
    expect(await kv(LOGIN)).toEqual(shared);
  });
});
