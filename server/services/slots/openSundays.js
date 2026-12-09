import pool from "../../config/db.js";
import { SUNDAY, weekdayOf } from "../../../shared/slotTemplates.js";
import { inTransaction } from "../billing/transaction.js";
import { tableReady } from "./readiness.js";
import { istToday } from "./templateWrites.js";
import { templatesOnDates } from "./templateStore.js";

export const openSundaysReady = tableReady("doctor_open_sundays");

const UPCOMING_WEEKS = 12;
const ACTIVE_BOOKING = "a.status NOT IN ('cancelled','no_show')";

const failure = (message, status, extra = {}) =>
  Object.assign(new Error(message), { status, ...extra });

const needsMigration = () =>
  failure(
    "Opening Sundays needs a database update first. Ask an administrator to run the open Sundays migration.",
    409,
  );

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const nextSundays = (from, count) => {
  const first = addDays(from, (7 - weekdayOf(from)) % 7);
  return Array.from({ length: count }, (_, i) => addDays(first, 7 * i));
};

export async function openSundaysOn(doctorIds, dates, { client = pool } = {}) {
  const open = new Set();
  const sundays = dates.filter((d) => weekdayOf(d) === SUNDAY);
  if (!doctorIds.length || !sundays.length || !(await openSundaysReady(client))) return open;
  const { rows } = await client.query(
    `SELECT doctor_id, open_date::text AS day FROM doctor_open_sundays
      WHERE doctor_id = ANY($1::int[]) AND open_date = ANY($2::date[]) AND closed_at IS NULL`,
    [doctorIds, sundays],
  );
  for (const r of rows) open.add(`${r.doctor_id}|${r.day}`);
  return open;
}

const hasSundayHours = (template) => !!template?.hours?.some((h) => Number(h.weekday) === SUNDAY);

async function bookingsOn(doctorId, dates, client) {
  const { rows } = await client.query(
    `SELECT a.appointment_date::text AS day, COUNT(*)::int AS n
       FROM appointments a
      WHERE a.appointment_date = ANY($2::date[]) AND ${ACTIVE_BOOKING}
        AND doctor_match_id(a.doctor_id, a.doctor_name) = $1
      GROUP BY 1`,
    [doctorId, dates],
  );
  return new Map(rows.map((r) => [r.day, r.n]));
}

export async function listOpenSundays(doctorId, { client = pool } = {}) {
  if (!(await openSundaysReady(client))) throw needsMigration();
  const today = istToday();
  const [{ rows }, templates] = await Promise.all([
    client.query(
      `SELECT o.open_date::text AS day, o.note, o.created_at, d.name AS opened_by
         FROM doctor_open_sundays o
         LEFT JOIN doctors d ON d.id = o.created_by
        WHERE o.doctor_id = $1 AND o.closed_at IS NULL AND o.open_date >= $2::date
        ORDER BY o.open_date`,
      [doctorId, today],
    ),
    templatesOnDates([doctorId], [today], { client }),
  ]);
  const opened = new Map(rows.map((r) => [r.day, r]));
  const days = [...new Set([...nextSundays(today, UPCOMING_WEEKS), ...opened.keys()])].sort();
  const booked = await bookingsOn(doctorId, days, client);
  return {
    hasSundayHours: hasSundayHours(templates.get(today)?.get(doctorId)),
    sundays: days.map((day) => ({
      date: day,
      open: opened.has(day),
      bookings: booked.get(day) || 0,
      note: opened.get(day)?.note || null,
      openedBy: opened.get(day)?.opened_by || null,
      openedAt: opened.get(day)?.created_at || null,
    })),
  };
}

const RECOMPUTED = `appointment_own_follow_up(
  a.follow_up_date, a.biomarkers, a.healthray_follow_up, a.appointment_date,
  a.doctor_id, a.doctor_name)`;

const restampFollowUps = (doctorId, date, client) =>
  client.query(
    `UPDATE appointments a
        SET own_follow_up_date = ${RECOMPUTED}
      WHERE a.own_follow_up_date BETWEEN $2::date AND $2::date + 7
        AND doctor_match_id(a.doctor_id, a.doctor_name) = $1
        AND a.own_follow_up_date IS DISTINCT FROM ${RECOMPUTED}`,
    [doctorId, date],
  );

const refuseInvalid = (date) => {
  if (weekdayOf(date) !== SUNDAY) throw failure("Pick a Sunday.", 400);
  if (date < istToday()) throw failure("A past Sunday can't be changed.", 400);
};

export async function openSunday(doctorId, date, note, actorId, db = pool) {
  refuseInvalid(date);
  if (!(await openSundaysReady(db))) throw needsMigration();
  const templates = await templatesOnDates([doctorId], [date], { client: db });
  if (!hasSundayHours(templates.get(date)?.get(doctorId)))
    throw failure("Add Sunday hours in the weekly schedule before opening a Sunday.", 400);
  return inTransaction(async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO doctor_open_sundays (doctor_id, open_date, note, created_by)
       VALUES ($1, $2::date, NULLIF(btrim($3), ''), $4)
       ON CONFLICT DO NOTHING`,
      [doctorId, date, note || "", actorId || null],
    );
    if (!rowCount) throw failure("This Sunday is already open.", 409);
    await restampFollowUps(doctorId, date, client);
    return { date, open: true };
  }, db);
}

export async function closeSunday(doctorId, date, { confirm = false } = {}, actorId, db = pool) {
  refuseInvalid(date);
  if (!(await openSundaysReady(db))) throw needsMigration();
  return inTransaction(async (client) => {
    const bookings = (await bookingsOn(doctorId, [date], client)).get(date) || 0;
    if (bookings && !confirm)
      throw failure(
        `${bookings} appointment(s) are booked on this Sunday. Confirm to close it.`,
        409,
        { bookings },
      );
    const { rowCount } = await client.query(
      `UPDATE doctor_open_sundays SET closed_at = NOW(), closed_by = $3
        WHERE doctor_id = $1 AND open_date = $2::date AND closed_at IS NULL`,
      [doctorId, date, actorId || null],
    );
    if (!rowCount) throw failure("This Sunday is already closed.", 404);
    await restampFollowUps(doctorId, date, client);
    return { date, open: false, bookings };
  }, db);
}
