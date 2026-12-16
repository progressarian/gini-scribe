import http from "node:http";
import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { parseSyncEveryMin, SYNC_EVERY_MIN } =
  await import("../../server/services/healthray/syncInterval.js");
const { missedDaysBetween, queueMissedDays, readMissedDays } =
  await import("../../server/services/healthray/missedDays.js");
const { runHealthrayCatchup } = await import("../../server/services/cron/healthrayCatchup.js");
const { fetchWithTimeout } = await import("../../server/services/cron/lowPriority.js");
const { findAppointment, upsertAppointment, upsertPatient } =
  await import("../../server/services/healthray/db.js");
const { getHealthrayStatus, recordHealthraySyncOk } =
  await import("../../server/services/giniflow/healthrayRefresh.js");

const MISSED = "healthray_missed_days";
const SYNC_OK = "healthray_sync_last_ok";
const LOGIN = "healthray_login_cooldown";
const KEYS = [MISSED, SYNC_OK, LOGIN];
const MIN = 60_000;
const ist = (text) => Date.parse(`${text}+05:30`);
const NOW = ist("2026-12-19T10:00:00");
const OUTAGE = ist("2026-12-16T14:40:00");
const OUTAGE_DAYS = ["2026-12-16", "2026-12-17", "2026-12-18"];

const setKv = (key, value) =>
  query(
    `INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, JSON.stringify(value)],
  );
const clearKeys = () => query(`DELETE FROM app_kv WHERE key = ANY($1)`, [KEYS]);
const queuedDates = async () => (await readMissedDays(db)).days.map((d) => d.date);
const good = { complete: true, totalErrors: 0 };

function catchup({ appointments = async () => good, lab = async () => ({ cases: 0 }), ...rest }) {
  return runHealthrayCatchup({
    syncAppointments: appointments,
    syncLab: lab,
    paused: () => false,
    db,
    ...rest,
  });
}

test.describe.serial("HR-03 HealthRay syncs every 15 minutes and catches up missed days", () => {
  let saved = [];

  test.beforeAll(async () => {
    saved = (await query(`SELECT key, value FROM app_kv WHERE key = ANY($1)`, [KEYS])).rows;
  });
  test.beforeEach(clearKeys);
  test.afterAll(async () => {
    await clearKeys();
    for (const row of saved) await setKv(row.key, row.value);
  });

  test("1. the interval is 15 minutes unless a sensible value is set", () => {
    expect(SYNC_EVERY_MIN).toBe(15);
    expect(parseSyncEveryMin("20")).toBe(20);
    for (const bad of [undefined, "", "0", "1", "-5", "7.5", "500", "fast"]) {
      expect(parseSyncEveryMin(bad)).toBe(15);
    }
  });

  test("2. the approved client name is sent only when set", async () => {
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push({ agent: req.headers["user-agent"], cookie: req.headers.cookie });
      res.end("ok");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const before = process.env.HEALTHRAY_USER_AGENT;
    try {
      delete process.env.HEALTHRAY_USER_AGENT;
      await fetchWithTimeout(url, { headers: { Cookie: "a=b" } });
      process.env.HEALTHRAY_USER_AGENT = "approved-name/1.0";
      await fetchWithTimeout(url, { headers: { Cookie: "a=b" } });
    } finally {
      if (before === undefined) delete process.env.HEALTHRAY_USER_AGENT;
      else process.env.HEALTHRAY_USER_AGENT = before;
      server.close();
    }
    expect(seen[0].agent).not.toBe("approved-name/1.0");
    expect(seen[1]).toEqual({ agent: "approved-name/1.0", cookie: "a=b" });
  });

  test("3. an outage queues exactly the missed days; an ordinary night queues none", async () => {
    expect(missedDaysBetween(ist("2026-12-18T19:50:00"), NOW)).toEqual([]);
    expect(missedDaysBetween(0, NOW)).toEqual([]);
    await queueMissedDays(OUTAGE, { now: NOW, db });
    await queueMissedDays(OUTAGE, { now: NOW, db });
    expect(await queuedDates()).toEqual(OUTAGE_DAYS);
    await clearKeys();
    await queueMissedDays(ist("2026-11-01T10:00:00"), { now: NOW, db });
    expect(await queuedDates()).toHaveLength(14);
  });

  test("4. the first good sync queues the gap before it moves the last-sync time", async () => {
    await setKv(SYNC_OK, { at: Date.now() - 3 * 24 * 60 * MIN });
    await recordHealthraySyncOk(db);
    expect((await queuedDates()).length).toBeGreaterThanOrEqual(2);
    const { value } = await one(`SELECT value FROM app_kv WHERE key = $1`, [SYNC_OK]);
    expect(Date.now() - value.at).toBeLessThan(MIN);
  });

  test("5. days are caught up oldest first, one per run, and a block keeps the rest", async () => {
    await queueMissedDays(OUTAGE, { now: NOW, db });
    const asked = [];
    const appointments = async (date) => {
      asked.push(date);
      return good;
    };
    expect((await catchup({ appointments })).outcome).toBe("done");
    const refused = async () => {
      throw Object.assign(new Error("blocked"), { healthrayBlocked: true });
    };
    expect((await catchup({ appointments: refused })).outcome).toBe("paused");
    expect(await queuedDates()).toEqual(OUTAGE_DAYS.slice(1));
    expect((await readMissedDays(db)).days[0].attempts).toBe(0);
    await catchup({ appointments });
    await catchup({ appointments });
    expect(asked).toEqual(OUTAGE_DAYS);
    expect(await queuedDates()).toEqual([]);
    expect(await catchup({ appointments })).toBeNull();
  });

  test("6. an incomplete day is retried, and given up only after five failures", async () => {
    await queueMissedDays(ist("2026-12-18T10:00:00"), { now: NOW, db });
    const appointments = async () => ({ complete: false, totalErrors: 0 });
    for (let i = 0; i < 4; i += 1) await catchup({ appointments });
    expect(await queuedDates()).toEqual(["2026-12-18"]);
    await catchup({ appointments });
    expect(await readMissedDays(db)).toEqual({ days: [], givenUp: ["2026-12-18"] });
  });

  test("7. an unreachable lab keeps the day without reading its appointments again", async () => {
    await queueMissedDays(ist("2026-12-18T10:00:00"), { now: NOW, db });
    let reads = 0;
    const appointments = async () => {
      reads += 1;
      return good;
    };
    const lab = async () => {
      throw new Error("Lab login backing off");
    };
    for (let i = 0; i < 7; i += 1) {
      expect((await catchup({ appointments, lab })).outcome).toBe("postponed");
    }
    expect((await catchup({ appointments })).outcome).toBe("done");
    expect(reads).toBe(1);
  });

  test("8. a patient booked by hand is linked by UHID and date, not added twice", async () => {
    const tag = String(Date.now()).slice(-7);
    const fileNo = `P_8${tag}`;
    const day = "2026-12-17";
    const healthrayId = `9${tag}`;
    const person = { name: `Hand Booked ${tag}`, phone: `900${tag}`, fileNo, sex: "Male", age: 50 };
    const patientId = await upsertPatient(person);
    const booked = await one(
      `INSERT INTO appointments (patient_id, patient_name, file_no, appointment_date, status)
       VALUES ($1, $2, $3, $4, 'scheduled') RETURNING id`,
      [patientId, person.name, fileNo, day],
    );
    const existing = await findAppointment(healthrayId, fileNo, day);
    const sameChart = await upsertPatient({ ...person, healthId: `HR03${tag}` });
    const synced = await upsertAppointment(existing?.id, {
      patientId: sameChart,
      name: person.name,
      fileNo,
      apptDate: day,
      healthrayId,
      opdVitals: {},
      biomarkers: {},
      compliance: {},
      healthrayDiagnoses: [],
      healthrayMedications: [],
      healthrayLabs: [],
    });
    expect(sameChart).toBe(patientId);
    expect(synced).toBe(booked.id);
    const { rows } = await query(
      `SELECT healthray_id::text AS hr FROM appointments WHERE file_no = $1`,
      [fileNo],
    );
    expect(rows).toEqual([{ hr: healthrayId }]);
  });

  test("9. reception is told the real interval and when a sync counts as stopped", async () => {
    const status = await getHealthrayStatus(db);
    expect(status.syncEveryMin).toBe(15);
    expect(status.staleAfterMin).toBe(35);
  });

  test("10. in OPD hours 20 minutes is healthy and 40 minutes is stopped", async () => {
    const RealDate = globalThis.Date;
    const noon = ist("2026-12-17T12:00:00");
    globalThis.Date = class extends RealDate {
      constructor(...args) {
        super(...(args.length ? args : [noon]));
      }
      static now() {
        return noon;
      }
    };
    try {
      await setKv(SYNC_OK, { at: noon - 20 * MIN });
      expect((await getHealthrayStatus(db)).syncQuiet).toBe(false);
      await setKv(SYNC_OK, { at: noon - 40 * MIN });
      expect((await getHealthrayStatus(db)).syncQuiet).toBe(true);
    } finally {
      globalThis.Date = RealDate;
    }
  });
});
