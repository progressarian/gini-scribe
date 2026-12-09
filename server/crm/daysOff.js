import crypto from "node:crypto";
import { withCrmContext } from "./db.js";
import { DoctorError, isLead } from "./doctors.js";
import { ASSIGNABLE_ROLES } from "./assignees.js";
import {
  addDays,
  addMonths,
  daysBetween,
  ddmmyyyy,
  istDate,
  monthEndOf,
  monthStartOf,
} from "./istPeriods.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SPAN = 31;
const REP_BACK = 7;
const REP_AHEAD = 90;
const LEAD_REACH = 365;
const EMERGENCY_BACK = 7;
const EMERGENCY_AHEAD = 1;
const ACTIVITY_AHEAD = 30;
const LEAVE_FILTERS = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
  "emergency",
  "activity",
  "all",
];
const OPEN = ["pending", "approved"];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const isSunday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;

const shortDay = (day) => {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
};

const realDay = (d) =>
  ISO_DAY.test(d ?? "") && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

const textOf = (v) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();

function fail(message, fields) {
  throw new DoctorError(message, 400, fields ? { fields } : {});
}

function assertLead(crmUser) {
  if (!isLead(crmUser)) throw new DoctorError("Only your admin can do this.", 403);
}

function assertRequestId(id) {
  if (!UUID.test(id || "")) throw new DoctorError("Request not found.", 404);
}

function readRange(body, { back, ahead, label }) {
  const from = String(body.from ?? "");
  const to = String(body.to || body.from || "");
  if (!realDay(from)) fail("Choose the first day.", { from: "Choose the first day." });
  if (!realDay(to)) fail("Choose the last day.", { to: "Choose the last day." });
  if (to < from) {
    fail("The last day must be on or after the first day.", {
      to: "The last day must be on or after the first day.",
    });
  }
  if (daysBetween(from, to) + 1 > MAX_SPAN) {
    fail(`Choose ${MAX_SPAN} days or fewer at a time.`, {
      to: `Choose ${MAX_SPAN} days or fewer at a time.`,
    });
  }
  const today = istDate();
  const earliest = addDays(today, -back);
  const latest = addDays(today, ahead);
  if (from < earliest || to > latest) {
    const message = label
      ? `${label} from ${ddmmyyyy(earliest)} up to ${ddmmyyyy(latest)}.`
      : `Choose dates between ${ddmmyyyy(earliest)} and ${ddmmyyyy(latest)}.`;
    fail(message, from < earliest ? { from: message } : { to: message });
  }
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isSunday(d)) days.push(d);
  if (!days.length) {
    fail("Pick at least one day that is not a Sunday.", {
      from: "Pick at least one day that is not a Sunday.",
    });
  }
  return { from, to, days };
}

function readNote(value, { field, required, label }) {
  const text = textOf(value);
  if (required && !text) fail(`Write ${label}.`, { [field]: `Write ${label}.` });
  if (text.length > 200)
    fail("Keep it under 200 letters.", { [field]: "Keep it under 200 letters." });
  return text || null;
}

async function hospitalOf(sql, userId) {
  const { rows } = await sql(
    "SELECT hospital_id FROM crm.user_hospitals WHERE user_id = $1 ORDER BY hospital_id LIMIT 1",
    [userId],
  );
  if (!rows[0]) throw new DoctorError("This person is not linked to a hospital in the CRM.", 409);
  return rows[0].hospital_id;
}

async function staffList(sql) {
  const { rows } = await sql(
    `SELECT id, full_name FROM crm.users
      WHERE is_active AND deleted_at IS NULL AND role = ANY($1::text[]) ORDER BY full_name`,
    [ASSIGNABLE_ROLES],
  );
  return rows;
}

const listDays = (days) =>
  days.length > 4
    ? `${days.slice(0, 4).map(shortDay).join(", ")} and ${days.length - 4} more`
    : days.map(shortDay).join(", ");

function rangeRule(lead, { emergency, activity }) {
  if (lead) return { back: LEAD_REACH, ahead: LEAD_REACH };
  if (activity) {
    return { back: REP_BACK, ahead: ACTIVITY_AHEAD, label: "An activity day can be added" };
  }
  if (emergency) {
    return { back: EMERGENCY_BACK, ahead: EMERGENCY_AHEAD, label: "Emergency leave can be added" };
  }
  return { back: REP_BACK, ahead: REP_AHEAD, label: "Leave can be requested" };
}

function readLeave(body, rule, activity) {
  const range = readRange(body, rule);
  const half = body.half_day === true;
  if (half && range.from !== range.to) {
    fail("A half day can only be one date. Set the last day to the same as the first day.", {
      half_day: "A half day can only be one date. Set the last day to the same as the first day.",
    });
  }
  const note = readNote(body.note, {
    field: "note",
    required: activity,
    label: activity ? "what the activity is, like Training at head office" : "a reason",
  });
  return { range, half, note };
}

async function leaveDays(sql, { userId, range, other, exceptRequest = null }) {
  const { rows: holidays } = await sql(
    `SELECT day::text AS day FROM crm.clinic_holiday_days($1::date, $2::date)`,
    [range.from, range.to],
  );
  const holidaySet = new Set(holidays.map((h) => h.day));
  const days = range.days.filter((d) => !holidaySet.has(d));
  if (!days.length) {
    fail("Those days are already holidays or Sundays. No leave is needed.", {
      from: "Those days are already holidays or Sundays. No leave is needed.",
    });
  }
  const { rows: clash } = await sql(
    `SELECT day::text AS day FROM crm.days_off
      WHERE user_id = $1 AND kind = 'leave' AND status = ANY($3::text[])
        AND deleted_at IS NULL AND day = ANY($2::date[])
        AND ($4::uuid IS NULL OR request_id <> $4::uuid)
      ORDER BY day`,
    [userId, days, OPEN, exceptRequest],
  );
  if (clash.length) {
    const message = `${other ? "They" : "You"} already have leave or activity on ${listDays(
      clash.map((c) => c.day),
    )}.`;
    throw new DoctorError(message, 409, { fields: { from: message } });
  }
  return { days, skipped: holidaySet.size };
}

const INSERT_LEAVE = `INSERT INTO crm.days_off
   (hospital_id, kind, day, user_id, request_id, note, portion, status, emergency,
    requested_by, decided_by, decided_at, decision_note, edited_by, edited_at, category)
 SELECT $1::uuid, 'leave', d, $2::uuid, $3::uuid, $4::text, $5::text, $6::text, $7::boolean,
        $8::uuid, $9::uuid, $10::timestamptz, $11::text, $12::uuid,
        CASE WHEN $12::uuid IS NOT NULL THEN now() END, $14::text
   FROM unnest($13::date[]) d`;

export async function requestLeave(crmUser, body = {}) {
  const lead = isLead(crmUser);
  const activity = body.category === "activity";
  const emergency = !activity && body.emergency === true;
  const forSomeone = lead && body.user_id && body.user_id !== crmUser.id;
  const { range, half, note } = readLeave(body, rangeRule(lead, { emergency, activity }), activity);
  return withCrmContext(crmUser, async (sql) => {
    let userId = crmUser.id;
    if (forSomeone) {
      if (!UUID.test(String(body.user_id))) {
        fail("Choose a staff member from the list.", {
          user_id: "Choose a staff member from the list.",
        });
      }
      const staff = await staffList(sql);
      if (!staff.some((s) => s.id === body.user_id)) {
        fail("Choose a staff member from the list.", {
          user_id: "Choose a staff member from the list.",
        });
      }
      userId = body.user_id;
    }
    const hospital = await hospitalOf(sql, userId);
    const { days, skipped } = await leaveDays(sql, { userId, range, other: forSomeone });
    const approved = lead || emergency || activity;
    const requestId = crypto.randomUUID();
    await sql(INSERT_LEAVE, [
      hospital,
      userId,
      requestId,
      note,
      half ? "half" : "full",
      approved ? "approved" : "pending",
      emergency,
      crmUser.id,
      lead ? crmUser.id : null,
      lead ? new Date() : null,
      null,
      null,
      days,
      activity ? "activity" : "leave",
    ]);
    return {
      request_id: requestId,
      status: approved ? "approved" : "pending",
      emergency,
      category: activity ? "activity" : "leave",
      days: half ? 0.5 : days.length,
      skipped_holidays: skipped,
    };
  });
}

export async function editLeave(crmUser, requestId, body = {}) {
  assertLead(crmUser);
  assertRequestId(requestId);
  return withCrmContext(crmUser, async (sql) => {
    const { rows } = await sql(
      `SELECT hospital_id, user_id, status, emergency, requested_by, decided_by, decided_at,
              decision_note, category
         FROM crm.days_off
        WHERE request_id = $1 AND kind = 'leave' AND deleted_at IS NULL
        ORDER BY day
        FOR UPDATE`,
      [requestId],
    );
    if (!rows.length) throw new DoctorError("Leave request not found.", 404);
    const open = rows.find((r) => OPEN.includes(r.status));
    if (!open) {
      throw new DoctorError("Only leave that is waiting or approved can be changed.", 409);
    }
    const activity = open.category === "activity";
    const { range, half, note } = readLeave(body, rangeRule(true, {}), activity);
    const { days, skipped } = await leaveDays(sql, {
      userId: open.user_id,
      range,
      other: open.user_id !== crmUser.id,
      exceptRequest: requestId,
    });
    await sql(
      `UPDATE crm.days_off SET deleted_at = now()
        WHERE request_id = $1 AND kind = 'leave' AND deleted_at IS NULL`,
      [requestId],
    );
    await sql(INSERT_LEAVE, [
      open.hospital_id,
      open.user_id,
      requestId,
      note,
      half ? "half" : "full",
      open.status,
      open.emergency,
      open.requested_by,
      open.decided_by,
      open.decided_at,
      open.decision_note,
      crmUser.id,
      days,
      open.category,
    ]);
    return {
      request_id: requestId,
      status: open.status,
      days: half ? 0.5 : days.length,
      skipped_holidays: skipped,
    };
  });
}

async function lockedRequest(sql, requestId) {
  const { rows } = await sql(
    `SELECT o.id, o.status, o.user_id, o.day, o.decided_at, u.full_name AS decided_by_name
       FROM crm.days_off o
       LEFT JOIN crm.users u ON u.id = o.decided_by
      WHERE o.request_id = $1 AND o.kind = 'leave' AND o.deleted_at IS NULL`,
    [requestId],
  );
  if (!rows.length) throw new DoctorError("Leave request not found.", 404);
  return rows;
}

const STATUS_WORD = { approved: "approved", rejected: "rejected", cancelled: "cancelled" };

function alreadyDecided(row) {
  return new DoctorError(
    `Already ${STATUS_WORD[row.status]}${row.decided_by_name ? ` by ${row.decided_by_name}` : ""}.`,
    409,
  );
}

export async function decideLeave(crmUser, requestId, { approve, note } = {}) {
  assertLead(crmUser);
  assertRequestId(requestId);
  const text = readNote(note, {
    field: "note",
    required: !approve,
    label: "a short note so they know why",
  });
  return withCrmContext(crmUser, async (sql) => {
    const rows = await lockedRequest(sql, requestId);
    const pending = rows.filter((r) => r.status === "pending");
    if (!pending.length) throw alreadyDecided(rows[0]);
    const { rowCount } = await sql(
      `UPDATE crm.days_off
          SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4
        WHERE request_id = $1 AND kind = 'leave' AND status = 'pending' AND deleted_at IS NULL`,
      [requestId, approve ? "approved" : "rejected", crmUser.id, text],
    );
    if (!rowCount) throw new DoctorError("This request was just decided. Refresh to see it.", 409);
    return { status: approve ? "approved" : "rejected", days: pending.length };
  });
}

export async function cancelLeave(crmUser, requestId) {
  assertRequestId(requestId);
  const lead = isLead(crmUser);
  return withCrmContext(crmUser, async (sql) => {
    const rows = await lockedRequest(sql, requestId);
    if (!lead && rows[0].user_id !== crmUser.id) {
      throw new DoctorError("Leave request not found.", 404);
    }
    const open = rows.filter((r) =>
      lead ? ["pending", "approved"].includes(r.status) : r.status === "pending",
    );
    if (!open.length) {
      if (!lead && rows.some((r) => r.status === "approved")) {
        throw new DoctorError("This leave is already approved. Ask your admin to cancel it.", 409);
      }
      throw alreadyDecided(rows[0]);
    }
    const { rowCount } = await sql(
      `UPDATE crm.days_off SET status = 'cancelled', decided_by = $2, decided_at = now()
        WHERE request_id = $1 AND kind = 'leave' AND deleted_at IS NULL
          AND status = ANY($3::text[])`,
      [requestId, crmUser.id, lead ? ["pending", "approved"] : ["pending"]],
    );
    if (!rowCount) throw new DoctorError("This request was just decided. Refresh to see it.", 409);
    return { status: "cancelled", days: open.length };
  });
}

function holidayRanges(days) {
  const ranges = [];
  for (const { day, title } of days) {
    const last = ranges.at(-1);
    const next = last && addDays(last.to_day, isSunday(addDays(last.to_day, 1)) ? 2 : 1);
    if (last && last.title === title && next === day) {
      last.to_day = day;
      last.days += 1;
    } else {
      ranges.push({ key: day, title, from_day: day, to_day: day, days: 1 });
    }
  }
  return ranges;
}

export async function listDaysOff(crmUser, query = {}) {
  const lead = isLead(crmUser);
  const status = LEAVE_FILTERS.includes(query.status) ? query.status : lead ? "pending" : "all";
  const person = lead && UUID.test(String(query.user ?? "")) ? String(query.user) : null;
  const today = istDate();
  return withCrmContext(crmUser, async (sql) => {
    const { rows: holidayDays } = await sql(
      `SELECT day::text AS day, title FROM crm.clinic_holiday_days($1::date, $2::date)`,
      [addDays(today, -LEAD_REACH), addDays(today, LEAD_REACH)],
    );
    const holidays = holidayRanges(holidayDays);
    const { rows: leave } = await sql(
      `SELECT o.request_id, o.user_id, min(p.full_name) AS full_name, min(o.status) AS status,
              min(o.day)::text AS from_day, max(o.day)::text AS to_day,
              sum(CASE WHEN o.portion = 'half' THEN 0.5 ELSE 1 END)::float8 AS days,
              min(o.portion) AS portion, min(o.note) AS note,
              min(o.decision_note) AS decision_note, max(o.created_at) AS created_at,
              max(o.decided_at) AS decided_at,
              min(r.full_name) AS requested_by_name, min(d.full_name) AS decided_by_name,
              bool_or(o.requested_by <> o.user_id) AS added_by_admin,
              bool_or(o.emergency) AS emergency, min(o.category) AS category,
              max(o.edited_at) AS edited_at, min(e.full_name) AS edited_by_name
         FROM crm.days_off o
         JOIN crm.users p ON p.id = o.user_id
         LEFT JOIN crm.users r ON r.id = o.requested_by
         LEFT JOIN crm.users d ON d.id = o.decided_by
         LEFT JOIN crm.users e ON e.id = o.edited_by
        WHERE o.kind = 'leave' AND o.deleted_at IS NULL
          AND ($1::boolean OR o.user_id = $2)
          AND ($3::uuid IS NULL OR o.user_id = $3)
          AND ($4 = 'all' OR o.status = $4 OR ($4 = 'emergency' AND o.emergency)
               OR ($4 = 'activity' AND o.category = 'activity'))
          AND o.day >= $5::date
        GROUP BY o.request_id, o.user_id
        ORDER BY (min(o.status) = 'pending') DESC, min(o.day) DESC
        LIMIT 200`,
      [lead, crmUser.id, person, status, addDays(today, -LEAD_REACH)],
    );
    const { rows: counts } = await sql(
      `SELECT count(DISTINCT request_id)::int AS pending
         FROM crm.days_off
        WHERE kind = 'leave' AND status = 'pending' AND deleted_at IS NULL
          AND ($1::boolean OR user_id = $2)`,
      [lead, crmUser.id],
    );
    return {
      today,
      is_admin: lead,
      status,
      user: person,
      pending: counts[0].pending,
      holidays,
      leave,
      staff: lead ? await staffList(sql) : [],
      limits: lead
        ? { from: addDays(today, -LEAD_REACH), to: addDays(today, LEAD_REACH) }
        : { from: addDays(today, -REP_BACK), to: addDays(today, REP_AHEAD) },
      emergency_limits: {
        from: addDays(today, -EMERGENCY_BACK),
        to: addDays(today, EMERGENCY_AHEAD),
      },
      activity_limits: {
        from: addDays(today, -REP_BACK),
        to: addDays(today, ACTIVITY_AHEAD),
      },
    };
  });
}

export async function whoIsOff(crmUser, query = {}) {
  const today = istDate();
  const month = MONTH.test(String(query.month ?? "")) ? query.month : today.slice(0, 7);
  const from = `${month}-01`;
  if (from < monthStartOf(addDays(today, -LEAD_REACH)) || from > addDays(today, LEAD_REACH)) {
    throw new DoctorError("Choose a month within a year of today.", 400);
  }
  const to = monthEndOf(from);
  return withCrmContext(crmUser, async (sql) => {
    const { rows } = await sql(
      `SELECT o.day::text AS day, o.user_id, p.full_name, o.portion, o.status, o.emergency,
              o.request_id, o.category, o.note
         FROM crm.days_off o
         JOIN crm.users p ON p.id = o.user_id
        WHERE o.kind = 'leave' AND o.deleted_at IS NULL AND o.status = ANY($3::text[])
          AND o.day BETWEEN $1::date AND $2::date
        ORDER BY o.day, p.full_name`,
      [from, to, OPEN],
    );
    const { rows: holidayDays } = await sql(
      `SELECT day::text AS day, title FROM crm.clinic_holiday_days($1::date, $2::date)`,
      [from, to],
    );
    const holidays = new Map(holidayDays.map((h) => [h.day, h.title]));
    const byDay = new Map();
    for (const r of rows) {
      if (!byDay.has(r.day)) byDay.set(r.day, []);
      byDay.get(r.day).push({
        user_id: r.user_id,
        full_name: r.full_name,
        portion: r.portion,
        status: r.status,
        emergency: r.emergency,
        request_id: r.request_id,
        category: r.category,
        note: r.category === "activity" ? r.note : null,
      });
    }
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      days.push({
        day: d,
        sunday: isSunday(d),
        holiday: holidays.get(d) ?? null,
        people: byDay.get(d) ?? [],
      });
    }
    return {
      month,
      today,
      previous: addMonths(from, -1).slice(0, 7),
      next: addMonths(from, 1).slice(0, 7),
      is_admin: isLead(crmUser),
      days,
    };
  });
}

export const daysOffSql = (
  from,
  to,
  users,
) => `SELECT o.day::text AS day, o.kind, o.user_id, o.portion, o.title, o.category
       FROM crm.days_off o
      WHERE o.kind = 'leave' AND o.status = 'approved' AND o.deleted_at IS NULL
        AND o.day BETWEEN ${from}::date AND ${to}::date
        AND o.user_id = ANY(${users}::uuid[])
     UNION ALL
     SELECT h.day::text, 'holiday', NULL::uuid, 'full', h.title, NULL::text
       FROM crm.clinic_holiday_days(${from}::date, ${to}::date) h`;

export const DAYS_OFF_IN_RANGE_SQL = daysOffSql("$10", "$3", "$1");

export function offIndex(rows = []) {
  const holidays = new Map();
  const leave = new Map();
  const activity = new Set();
  for (const r of rows) {
    if (r.kind === "holiday") holidays.set(r.day, r.title);
    else {
      leave.set(`${r.user_id}|${r.day}`, r.portion);
      if (r.category === "activity") activity.add(`${r.user_id}|${r.day}`);
    }
  }
  return { holidays, leave, activity };
}

export function workedOn(index, userId, day) {
  if (isSunday(day) || index.holidays.has(day)) return 0;
  const portion = index.leave.get(`${userId}|${day}`);
  return portion === "full" ? 0 : portion === "half" ? 0.5 : 1;
}

export function workingDays(index, userIds, from, to, today = istDate()) {
  const end = to < today ? to : today;
  const byUser = new Map(userIds.map((id) => [id, { working: 0, off: 0 }]));
  for (let d = from; d <= end; d = addDays(d, 1)) {
    if (isSunday(d)) continue;
    for (const id of userIds) {
      const w = workedOn(index, id, d);
      const slot = byUser.get(id);
      slot.working += w;
      slot.off += 1 - w;
    }
  }
  const total = { working: 0, off: 0 };
  for (const v of byUser.values()) {
    total.working += v.working;
    total.off += v.off;
  }
  return { byUser, total };
}

export const perWorkingDay = (visits, working) =>
  working > 0 ? Math.round((visits / working) * 10) / 10 : null;
