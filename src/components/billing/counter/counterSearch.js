import { PHONE_DIGITS, toLocal10 } from "../../../../shared/phone.js";

export const DAY_SEARCH_MIN = 2;

const GROUPS = ["toBill", "billed", "waiting"];

const lower = (value) => String(value ?? "").toLowerCase();
const compact = (value) => lower(value).replace(/[^a-z0-9]/g, "");
const digitsOf = (value) => String(value ?? "").replace(/\D/g, "");

export const isDaySearch = (query) => query.trim().length >= DAY_SEARCH_MIN;

export function rowMatcher(query) {
  const text = lower(query).trim();
  const fileNo = /\d/.test(text) ? compact(text) : "";
  const digits = /[a-z_]/.test(text) ? "" : digitsOf(text);
  const mobile = digits.length >= PHONE_DIGITS ? toLocal10(digits) : digits;
  return (row) =>
    lower(row.name).includes(text) ||
    lower(row.fileNo).includes(text) ||
    Boolean(fileNo && compact(row.fileNo).includes(fileNo)) ||
    Boolean(mobile && digitsOf(row.phone).includes(mobile));
}

export const answersSearch = (found, day, query) =>
  Boolean(found) && found.query === query.trim() && found.date === day?.date;

export function searchDay(day, found, query) {
  if (!day || !isDaySearch(query)) return day;
  const matches = rowMatcher(query);
  const answered = answersSearch(found, day, query);
  const pick = (group) => {
    const hits = new Set(answered ? found[group].map((row) => row.visitId) : []);
    return day[group].filter((row) => hits.has(row.visitId) || matches(row));
  };
  return { ...day, ...Object.fromEntries(GROUPS.map((group) => [group, pick(group)])) };
}
