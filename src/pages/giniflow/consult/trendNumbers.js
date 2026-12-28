import { dayText } from "../../../components/giniflow/lab/labDisplay";

export const timeOf = (day) => new Date(`${day}T00:00:00`).getTime();

export const shortDay = (time) =>
  new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });

export const readingText = (point) =>
  point.second == null ? String(point.value) : `${point.value}/${point.second}`;

export const withUnit = (text, unit) => (unit ? `${text}${unit === "%" ? "" : " "}${unit}` : text);

const decimalsOf = (value) => String(value).split(".")[1]?.length || 0;

export function changeBetween(from, to) {
  if (!from || !to) return null;
  const diff = to.value - from.value;
  const digits = Math.max(decimalsOf(from.value), decimalsOf(to.value));
  const size = Number(Math.abs(diff).toFixed(digits));
  return { up: diff > 0, same: size === 0, size };
}

export function statsOf(series) {
  const values = series.map((point) => point.value);
  return {
    first: series[0],
    latest: series.at(-1),
    previous: series.at(-2),
    lowest: series[values.indexOf(Math.min(...values))],
    highest: series[values.lastIndexOf(Math.max(...values))],
  };
}

export function chartScale(series, goal) {
  const values = series.flatMap((point) =>
    point.second == null ? [point.value] : [point.value, point.second],
  );
  const limits = [goal?.low, goal?.high].filter((limit) => limit != null);
  const low = Math.min(...values, ...limits);
  const high = Math.max(...values, ...limits);
  const raw = (high - low || Math.abs(high) || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((size) => size * power).find((size) => size >= raw);
  const digits = Math.max(0, 1 - Math.floor(Math.log10(step)));
  const from = Math.max(0, Math.floor(low / step - 0.2));
  const to = Math.ceil(high / step + 0.2);
  const ticks = Array.from({ length: to - from + 1 }, (_, i) =>
    Number(((from + i) * step).toFixed(digits)),
  );
  return { domain: [ticks[0], ticks.at(-1)], ticks };
}

export function timeSpan(points) {
  const from = points[0].time;
  const to = points.at(-1).time;
  const edge = (to - from) * 0.05;
  return [from - edge, to + edge];
}

export const spanText = ({ first, latest }) =>
  first.date === latest.date
    ? dayText(latest.date)
    : `${dayText(first.date)} – ${dayText(latest.date)}`;
