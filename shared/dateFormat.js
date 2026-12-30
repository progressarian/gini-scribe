const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const IST_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

const pad = (n) => String(n).padStart(2, "0");

function partsOf(value) {
  if (value == null || value === "") return null;
  const plain = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (plain) {
    const [year, month, day] = plain.slice(1).map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
    return { year, month, day };
  }
  const wall =
    typeof value === "string" &&
    /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (wall) {
    const day = partsOf(wall[1]);
    return day && { ...day, hour: Number(wall[2]), minute: Number(wall[3]) };
  }
  const moment = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(moment.getTime())) return null;
  const read = Object.fromEntries(
    IST_CLOCK.formatToParts(moment).map(({ type, value: text }) => [type, Number(text)]),
  );
  return {
    year: read.year,
    month: read.month,
    day: read.day,
    hour: read.hour,
    minute: read.minute,
  };
}

const axisText = ({ day, month }) => `${pad(day)}/${MONTHS[month - 1]}`;
const dateText = (parts) => `${axisText(parts)}/${parts.year}`;
const clockText = ({ hour, minute }, { padHour = false, hour24 = false } = {}) => {
  if (hour24) return `${pad(hour)}:${pad(minute)}`;
  const shown = hour % 12 || 12;
  return `${padHour ? pad(shown) : shown}:${pad(minute)} ${hour < 12 ? "am" : "pm"}`;
};

export function formatDate(value) {
  const parts = partsOf(value);
  return parts ? dateText(parts) : "";
}

export function formatAxisDate(value) {
  const parts = partsOf(value);
  return parts ? axisText(parts) : "";
}

export function formatDateTime(value, clock) {
  const parts = partsOf(value);
  if (!parts) return "";
  return parts.hour == null ? dateText(parts) : `${dateText(parts)}, ${clockText(parts, clock)}`;
}

export function formatWeekdayDate(value, { long = false } = {}) {
  const parts = partsOf(value);
  if (!parts) return "";
  const name = WEEKDAYS[new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()];
  return `${long ? name : name.slice(0, 3)}, ${dateText(parts)}`;
}

export function formatDateRange(from, to) {
  const start = formatDate(from);
  const end = formatDate(to);
  if (!start || !end || start === end) return start || end;
  return `${start} – ${end}`;
}

export function formatDateText(value) {
  const text = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}(T|\s|$)/.test(text)
    ? formatDate(text.replace(" ", "T")) || text
    : text;
}

export const formatDatesIn = (text) =>
  String(text ?? "").replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => formatDate(day) || day);
