export const MAX_RANGE_DAYS = 62;
const MAX_LIMIT = 10_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const fail = (status, message) => Object.assign(new Error(message), { status });

function limitOf(value, label) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    throw fail(400, `${label} must be a whole number from 1 to ${MAX_LIMIT}, or left empty.`);
  }
  return n;
}

export function limitPair({ allowedPerDay, maxPerDay } = {}, prefix = "") {
  const allowed = limitOf(allowedPerDay, `${prefix}Allowed per day`);
  const max = limitOf(maxPerDay, `${prefix}Max per day`);
  if (allowed !== null && max !== null && allowed > max) {
    throw fail(400, `${prefix}Allowed per day can't be more than ${prefix}Max per day.`);
  }
  return { allowed, max };
}

export const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const daysBetween = (from, to) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function assertRange(from, to) {
  if (!DAY.test(String(from || "")) || !DAY.test(String(to || ""))) {
    throw fail(400, "Choose the dates to show.");
  }
  const span = daysBetween(from, to);
  if (!(span >= 0 && span <= MAX_RANGE_DAYS)) {
    throw fail(400, `Show at most ${MAX_RANGE_DAYS} days at a time.`);
  }
}

export const patientParam = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw fail(400, "Unknown patient.");
  return n;
};

export const longDay = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
