import { intervalLabel, TESTS_DUE_SOURCE_LABEL } from "../../shared/testsDue.js";

const fullDate = (ymd) =>
  new Date(`${ymd}T12:00:00`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const monthsBetween = (from, to) => {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
};

export const agoLabel = (lastDone, visitDate) => {
  const months = visitDate ? monthsBetween(lastDone, visitDate) : null;
  if (months === null) return "";
  return months >= 24 ? `${Math.floor(months / 12)} years ago` : `${months} months ago`;
};

export function lastDoneText(test, visitDate) {
  const ago = agoLabel(test.lastDone, visitDate);
  const source = TESTS_DUE_SOURCE_LABEL[test.source];
  return [
    `last done ${fullDate(test.lastDone)}${ago ? ` (${ago})` : ""}`,
    source,
    intervalLabel(test.months),
  ]
    .filter(Boolean)
    .join(" · ");
}
