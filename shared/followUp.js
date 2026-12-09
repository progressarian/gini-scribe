const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const clean = (v) => {
  const s = String(v ?? "").slice(0, 10);
  return ISO_DATE.test(s) ? s : "";
};

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

export const isOffDay = (iso, offWeekdays = [], openDates = []) => {
  const day = clean(iso);
  if (!day || !(offWeekdays || []).map(Number).includes(weekdayOf(day))) return false;
  return !(openDates || []).some((open) => clean(open) === day);
};

export function skipOffDays(iso, offWeekdays = [], openDates = []) {
  let day = clean(iso);
  if (!day) return day;
  for (let tries = 0; tries < 14 && isOffDay(day, offWeekdays, openDates); tries++)
    day = addDays(day, 1);
  return isOffDay(day, offWeekdays, openDates) ? clean(iso) : day;
}

export function windowDeadline(anchorDate, days, holidays = new Set()) {
  const anchor = clean(anchorDate);
  if (!anchor || !Number.isInteger(days) || days < 1) return "";
  let day = anchor;
  let remaining = days;
  while (remaining > 0) {
    day = addDays(day, 1);
    if (!holidays.has(day)) remaining -= 1;
  }
  return day;
}

export function datedFollowUp(fu) {
  return fu && clean(fu.date) ? fu : null;
}

export function effectiveFollowUpDate(row, offWeekdays = [], openDates = []) {
  if (!row) return "";
  return skipOffDays(
    clean(row.follow_up_date) ||
      clean(row.biomarkers?.followup) ||
      clean(row.healthray_follow_up?.date) ||
      "",
    offWeekdays,
    openDates,
  );
}

const TIMING_INTERVAL = /^\d{1,2}\s*(day|week|month|year)s?$/i;

export function followUpTiming(v) {
  const s = String(v ?? "").trim();
  return TIMING_INTERVAL.test(s) ? s : "";
}

const addMonths = (d, n) => {
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
};

export function intervalEndDate(fromDate, timing) {
  const from = clean(fromDate);
  const match = followUpTiming(timing)
    .toLowerCase()
    .match(/^(\d{1,2})\s*(day|week|month|year)/);
  if (!from || !match) return "";
  const n = Number(match[1]);
  const d = new Date(`${from}T00:00:00Z`);
  if (match[2] === "day") d.setUTCDate(d.getUTCDate() + n);
  else if (match[2] === "week") d.setUTCDate(d.getUTCDate() + 7 * n);
  else addMonths(d, match[2] === "month" ? n : 12 * n);
  return d.toISOString().slice(0, 10);
}

const LEADING_INTERVAL = /^(?:after|in)?\s*(\d{1,2}\s*(?:day|week|month|year)s?)\b/i;

const leadingInterval = (text) =>
  String(text ?? "")
    .trim()
    .match(LEADING_INTERVAL)?.[1] ?? "";

export function followUpDueDate(fromDate, timing, offWeekdays = [], openDates = []) {
  const from = clean(fromDate);
  if (!from) return "";
  const end = intervalEndDate(from, timing) || intervalEndDate(from, leadingInterval(timing));
  return end
    ? skipOffDays(end, offWeekdays, openDates)
    : weekdayFollowUpDate(from, timing, offWeekdays, openDates);
}

export function effectiveFollowUp(row) {
  const date = effectiveFollowUpDate(row);
  const hr = row?.healthray_follow_up || {};
  const timing = hr.timing || "";
  const notes = hr.notes || "";
  if (!date && !timing && !notes) return null;
  return { date, timing, notes };
}

export function pickNextVisit(
  candidates,
  today = new Date().toISOString().slice(0, 10),
  offWeekdays = [],
  openDates = [],
) {
  const list = (candidates || []).filter(Boolean);
  const dated = list
    .map((c) => ({
      ...c,
      date:
        effectiveFollowUpDate(c, offWeekdays, openDates) ||
        skipOffDays(c.date, offWeekdays, openDates),
    }))
    .filter((c) => c.date);
  if (dated.length) {
    const upcoming = dated
      .filter((c) => c.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (upcoming.length) return upcoming[0];
    return dated.sort((a, b) => b.date.localeCompare(a.date))[0];
  }
  return list.find((c) => c.notes || c.timing || c.instructions || c.duration) || null;
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const WEEKDAY_FOLLOW_UP =
  /^\W*(?:follow[\s-]*up\s*|f\/u\s*|review\s*)?(?:on\s+)?(?:the\s+)?(?:next|coming|this)?\s*(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?\b/i;

export function weekdayFollowUpDate(fromDate, text, offWeekdays = [], openDates = []) {
  const from = clean(fromDate);
  const match = String(text ?? "").match(WEEKDAY_FOLLOW_UP);
  if (!from || !match) return "";
  const target = WEEKDAYS.indexOf(match[1].slice(0, 3).toLowerCase());
  const d = new Date(`${from}T00:00:00Z`);
  const ahead = (target - d.getUTCDay() + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + ahead);
  return skipOffDays(d.toISOString().slice(0, 10), offWeekdays, openDates);
}

export const FOLLOW_UP_UNITS = ["days", "weeks", "months"];

export function followUpIntervalLabel(count, unit) {
  const n = Number(count);
  if (!n || !FOLLOW_UP_UNITS.includes(unit)) return "";
  return `${n} ${n === 1 ? unit.slice(0, -1) : unit}`;
}

export function parseFollowUpInterval(text) {
  const match = String(text ?? "").match(/(\d{1,2})\s*(day|week|month|year)s?/i);
  if (!match) return { count: "", unit: "" };
  const n = Number(match[1]);
  const kind = match[2].toLowerCase();
  if (kind === "year") return { count: String(12 * n), unit: "months" };
  return { count: String(n), unit: `${kind}s` };
}

export const LAB_PLAN_MESSAGES = {
  dateMissing: "Pick the lab test date",
  datePast: "The lab test date cannot be before this visit",
  afterNextVisit: "The lab test date is after the next visit — check it is intended",
};

export function labPlanProblem({ labAtGini, labTestDate, fromDate } = {}) {
  if (labAtGini !== true) return null;
  const date = clean(labTestDate);
  if (!date) return "dateMissing";
  const from = clean(fromDate);
  if (from && date < from) return "datePast";
  return null;
}

export function labPlanWarning({ labAtGini, labTestDate, nextVisitDate } = {}) {
  const date = clean(labTestDate);
  const next = clean(nextVisitDate);
  return labAtGini === true && date && next && date > next ? "afterNextVisit" : null;
}

export const LAB_CLOSED_WEEKDAYS = [0];

const skipLabClosed = (iso, step) => {
  let day = iso;
  for (let tries = 0; tries < 7 && LAB_CLOSED_WEEKDAYS.includes(weekdayOf(day)); tries++)
    day = addDays(day, step);
  return day;
};

export function defaultLabDate(nextVisitDate, fromDate) {
  const next = clean(nextVisitDate);
  if (!next) return "";
  const from = clean(fromDate);
  const before = skipLabClosed(addDays(next, -7), -1);
  return from && before < from ? skipLabClosed(from, 1) : before;
}
