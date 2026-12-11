const DAY_FIRST = /^\(?\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const REPORT_DATE_FIELDS = ["report_date", "collection_date"];

export const DAY_FIRST_RULE = `- DATES ARE ALWAYS DAY FIRST (Indian format, DD/MM/YYYY): "10/12/2026" is 10 December 2026 → "2026-12-10". NEVER read the first number as the month.`;

const realDay = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
};

export const looksDayFirst = (raw) => DAY_FIRST.test(String(raw ?? "").trim());

export function dayFirstISO(raw) {
  const parts = String(raw ?? "")
    .trim()
    .match(DAY_FIRST);
  if (!parts) return null;
  const [, day, month, shortOrFullYear] = parts;
  const year =
    shortOrFullYear.length === 2
      ? `${Number(shortOrFullYear) > 50 ? "19" : "20"}${shortOrFullYear}`
      : shortOrFullYear;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return realDay(iso) ? iso : null;
}

export function swapDayAndMonth(iso) {
  const parts = String(iso ?? "").match(ISO_DAY);
  if (!parts) return null;
  const swapped = `${parts[1]}-${parts[3]}-${parts[2]}`;
  return realDay(swapped) ? swapped : null;
}

export function correctReportDate(read, printed, docDate) {
  const fromPrint = dayFirstISO(printed);
  if (fromPrint) return fromPrint;
  if (looksDayFirst(read)) return dayFirstISO(read) ?? read;
  const day = docDate ? String(docDate).slice(0, 10) : null;
  return day && swapDayAndMonth(read) === day ? day : read;
}

export function withDayFirstDates(extracted, docDate = null) {
  if (!extracted || typeof extracted !== "object" || Array.isArray(extracted)) return extracted;
  const corrected = { ...extracted };
  for (const field of REPORT_DATE_FIELDS) {
    const value = correctReportDate(extracted[field], extracted[`${field}_printed`], docDate);
    if (value) corrected[field] = value;
  }
  return corrected;
}
