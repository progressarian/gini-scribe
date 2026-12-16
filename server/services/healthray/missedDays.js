import pool from "../../config/db.js";
import { createLogger } from "../logger.js";
import { SYNC_HOURS } from "./syncHours.js";
import { SYNC_STALE_MS } from "./syncInterval.js";

const { log } = createLogger("HealthRay Catch-up");

const KV_MISSED_DAYS = "healthray_missed_days";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const MAX_CATCHUP_DAYS = 14;
const MAX_ATTEMPTS = 5;

const istDay = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const startOfIstDay = (day) => Date.parse(`${day}T00:00:00+05:30`);

export function missedDaysBetween(lastOkMs, now = Date.now()) {
  if (!lastOkMs) return [];
  const today = startOfIstDay(istDay(now));
  const lastOkDay = startOfIstDay(istDay(lastOkMs));
  const dayEnd = lastOkDay + (SYNC_HOURS?.end ?? 24) * HOUR_MS;
  const firstMissed = lastOkMs < dayEnd - SYNC_STALE_MS ? lastOkDay : lastOkDay + DAY_MS;
  const days = [];
  for (let at = firstMissed; at < today; at += DAY_MS) days.push(istDay(at));
  return days;
}

export async function readMissedDays(db = pool) {
  const { rows } = await db.query(`SELECT value FROM app_kv WHERE key = $1`, [KV_MISSED_DAYS]);
  return { days: rows[0]?.value?.days || [], givenUp: rows[0]?.value?.givenUp || [] };
}

const saveMissedDays = (state, db) =>
  db.query(
    `INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [KV_MISSED_DAYS, JSON.stringify(state)],
  );

export async function queueMissedDays(lastOkMs, { now = Date.now(), db = pool } = {}) {
  const missed = missedDaysBetween(lastOkMs, now);
  if (!missed.length) return [];
  const recent = missed.slice(-MAX_CATCHUP_DAYS);
  if (recent.length < missed.length) {
    log(
      "Queue",
      `${missed[0]} to ${missed[missed.length - recent.length - 1]} is older than ${MAX_CATCHUP_DAYS} days — run scripts/backfill-healthray-days.mjs for it`,
    );
  }
  const state = await readMissedDays(db);
  const known = new Set(state.days.map((d) => d.date));
  const added = recent.filter((date) => !known.has(date));
  if (!added.length) return [];
  const days = [...state.days, ...added.map((date) => ({ date, attempts: 0 }))].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  await saveMissedDays({ ...state, days }, db);
  log("Queue", `HealthRay is back — catching up ${added.join(", ")}`);
  return added;
}

export async function finishMissedDay(date, db = pool) {
  const state = await readMissedDays(db);
  await saveMissedDays({ ...state, days: state.days.filter((d) => d.date !== date) }, db);
}

export async function markAppointmentsCaughtUp(date, db = pool) {
  const state = await readMissedDays(db);
  const days = state.days.map((d) => (d.date === date ? { ...d, appointmentsDone: true } : d));
  await saveMissedDays({ ...state, days }, db);
}

export async function postponeMissedDay(date, db = pool) {
  const state = await readMissedDays(db);
  const entry = state.days.find((d) => d.date === date);
  if (!entry) return;
  const others = state.days.filter((d) => d.date !== date);
  await saveMissedDays({ ...state, days: [...others, entry] }, db);
}

export async function failMissedDay(date, db = pool) {
  const state = await readMissedDays(db);
  const entry = state.days.find((d) => d.date === date);
  if (!entry) return;
  const attempts = entry.attempts + 1;
  const others = state.days.filter((d) => d.date !== date);
  if (attempts < MAX_ATTEMPTS) {
    await saveMissedDays({ ...state, days: [...others, { ...entry, attempts }] }, db);
    return;
  }
  await saveMissedDays({ days: others, givenUp: [...state.givenUp, date] }, db);
  log(
    "Give up",
    `${date} failed ${attempts} times — run scripts/backfill-healthray-days.mjs --from=${date} --to=${date}`,
  );
}
