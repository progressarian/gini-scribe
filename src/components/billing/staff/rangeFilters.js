import { DAY_MS, dayMs, dayText, RANGES } from "../reportRanges";
import { fullDayLabel } from "../dashboard/dashboardText";

export const RANGE_DAYS_MAX = 366;
export const DEFAULT_PRESET = "today";

const byKey = (key) => RANGES.find((range) => range.key === key);

const weekStart = (day) =>
  dayText(dayMs(day) - ((new Date(dayMs(day)).getUTCDay() + 6) % 7) * DAY_MS);

export const PRESETS = [
  byKey("today"),
  byKey("yesterday"),
  { key: "week", label: "This week", range: (today) => ({ from: weekStart(today), to: today }) },
  byKey("month"),
  byKey("last_month"),
  { key: "custom", label: "Custom", range: null },
];

export function readRange(read, today) {
  const preset = read("range") || (read("from") ? "custom" : DEFAULT_PRESET);
  const chosen = PRESETS.find((option) => option.key === preset);
  const dates = chosen?.range && today ? chosen.range(today) : {};
  return {
    range: chosen ? preset : "custom",
    from: read("from") || dates.from || "",
    to: read("to") || dates.to || "",
  };
}

const realDay = (text) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
};

export function rangeProblem(filters, today) {
  if (!filters.from || !filters.to) return "Choose a start and an end date.";
  if (!realDay(filters.from)) return "Choose a valid start date.";
  if (!realDay(filters.to)) return "Choose a valid end date.";
  if (filters.from > filters.to) return "The start date is after the end date.";
  if (filters.to > today) return "The end date can't be after today.";
  const days = Math.round((dayMs(filters.to) - dayMs(filters.from)) / DAY_MS) + 1;
  if (days > RANGE_DAYS_MAX) return `Choose at most ${RANGE_DAYS_MAX} days at a time.`;
  return null;
}

export const shownRange = ({ from, to }) =>
  from === to ? fullDayLabel(from) : `${fullDayLabel(from)} – ${fullDayLabel(to)}`;
