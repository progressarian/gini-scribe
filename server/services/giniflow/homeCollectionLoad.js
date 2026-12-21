import pool from "../../config/db.js";
import { NOT_REPLACED_CANCEL, latestPlanJoin } from "../ghmDayWindow.js";
import { indiaToday } from "../billing/categoryResolver.js";
import { HOME_PLAN_DATE_JOIN } from "./homeCollection.js";
import { addDays, assertRange, fail, limitPair, longDay, patientParam } from "./dailyLimits.js";

const TTL_MS = 30_000;
const APP_DAYS_AHEAD = 90;
const UNDEFINED_TABLE = "42P01";
const NO_LIMITS = { allowedPerDay: null, maxPerDay: null };

let limitsCache = null;
let fullDaysCache = null;

const fresh = (cache) => cache && Date.now() - cache.at < TTL_MS;

export async function getHomeCollectionLimits({ refresh = false } = {}) {
  if (!refresh && fresh(limitsCache)) return limitsCache.value;
  const { rows } = await pool
    .query(
      `SELECT allowed_per_day AS "allowedPerDay", max_per_day AS "maxPerDay"
         FROM giniflow_home_collection_limits WHERE id = 1`,
    )
    .catch((e) => {
      if (e.code === UNDEFINED_TABLE) return { rows: [] };
      throw e;
    });
  limitsCache = { at: Date.now(), value: rows[0] ?? NO_LIMITS };
  return limitsCache.value;
}

export async function setHomeCollectionLimits(input, actorId = null) {
  const { allowed, max } = limitPair(input);
  await pool.query(
    `INSERT INTO giniflow_home_collection_limits
            (id, allowed_per_day, max_per_day, updated_at, updated_by)
     VALUES (1, $1, $2, NOW(), $3)
     ON CONFLICT (id) DO UPDATE
        SET allowed_per_day = EXCLUDED.allowed_per_day,
            max_per_day = EXCLUDED.max_per_day,
            updated_at = NOW(),
            updated_by = EXCLUDED.updated_by`,
    [allowed, max, actorId],
  );
  fullDaysCache = null;
  return getHomeCollectionLimits({ refresh: true });
}

const LOAD_SQL = `
  WITH picked AS (
    SELECT DISTINCT ON (a.patient_id, shown.day)
           a.patient_id, shown.day, a.home_collection_refused_at,
           COALESCE(a.home_collection_date, pd.plan_date - 1) AS collect_on
      FROM appointments a
      LEFT JOIN patients p ON p.id = a.patient_id
      ${latestPlanJoin("a")}
      ${HOME_PLAN_DATE_JOIN}
      CROSS JOIN LATERAL unnest(ARRAY[
        a.home_collection_date,
        a.appointment_date::date, a.appointment_date::date - 1,
        a.preferred_date::date, a.preferred_date::date - 1,
        a.own_follow_up_date::date, a.own_follow_up_date::date - 1
      ]) AS shown(day)
     WHERE a.home_collection IS TRUE
       AND a.patient_id IS NOT NULL
       AND a.patient_id IS DISTINCT FROM $3::int
       AND COALESCE(a.status, '') <> 'cancelled'
       AND NOT COALESCE(p.is_blocked, FALSE)
       ${NOT_REPLACED_CANCEL("a")}
       AND (a.home_collection_date BETWEEN $1::date AND $2::date
            OR a.appointment_date BETWEEN $1::date AND $2::date + 1
            OR a.preferred_date BETWEEN $1::date AND $2::date + 1
            OR a.own_follow_up_date BETWEEN $1::date AND $2::date + 1)
       AND shown.day BETWEEN $1::date AND $2::date
     ORDER BY a.patient_id, shown.day, a.appointment_date DESC NULLS LAST, a.id DESC
  ),
  taken AS (
    SELECT patient_id, day FROM picked
     WHERE collect_on = day AND home_collection_refused_at IS NULL
    UNION
    SELECT r.patient_id, r.preferred_collection_date FROM lab_test_requests r
     WHERE $4::boolean AND r.status = 'pending' AND r.collection_type = 'home'
       AND r.patient_id IS DISTINCT FROM $3::int
       AND r.preferred_collection_date BETWEEN $1::date AND $2::date
  )
  SELECT day::text AS day, COUNT(*)::int AS n FROM taken GROUP BY day`;

async function countsBetween(db, from, to, { patientId = null, waiting = false } = {}) {
  const { rows } = await db.query(LOAD_SQL, [from, to, patientId, waiting]);
  return Object.fromEntries(rows.map((r) => [r.day, r.n]));
}

export async function homeCollectionLoad({ from, to, patientId } = {}, db = pool) {
  assertRange(from, to);
  const [limits, days] = await Promise.all([
    getHomeCollectionLimits(),
    countsBetween(db, from, to, { patientId: patientParam(patientId) }),
  ]);
  return { limits, days };
}

const fullDay = (date, booked, max) =>
  fail(
    409,
    `${longDay(date)} is full for home collection — ${booked} already booked (max ${max} a day). Choose another date.`,
  );

export async function withHomeCollectionRoom(db, { date, patientId }, write) {
  const { maxPerDay } = await getHomeCollectionLimits({ refresh: true });
  if (!maxPerDay || !date) return write(db);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('gf-home-collection:' || $1))`, [
      date,
    ]);
    const booked = (await countsBetween(client, date, date, { patientId }))[date] || 0;
    if (booked >= maxPerDay) throw fullDay(date, booked, maxPerDay);
    const result = await write(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function assertAppHomeRoom({ date, patientId }, db = pool) {
  const { maxPerDay } = await getHomeCollectionLimits();
  if (!maxPerDay || !date) return;
  const taken = (await countsBetween(db, date, date, { patientId, waiting: true }))[date] || 0;
  if (taken >= maxPerDay) {
    throw fail(409, `Home collection is full on ${longDay(date)}. Please choose another day.`);
  }
}

export async function homeCollectionFullDays(db = pool) {
  const { maxPerDay } = await getHomeCollectionLimits();
  if (!maxPerDay) return [];
  if (fresh(fullDaysCache)) return fullDaysCache.value;
  const today = indiaToday();
  const counts = await countsBetween(db, today, addDays(today, APP_DAYS_AHEAD), { waiting: true });
  const value = Object.keys(counts)
    .filter((day) => counts[day] >= maxPerDay)
    .sort();
  fullDaysCache = { at: Date.now(), value };
  return value;
}
