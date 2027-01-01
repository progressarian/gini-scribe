import { CHAIN, compareTokenQueue, isEmergencyToken } from "./giniflowStatus.js";

export const QUEUE_STAGES = ["waiting", "with_doctor", "rx_explain", "done"];

export const QUEUE_STAGE_LABEL = {
  waiting: "Waiting",
  with_doctor: "With doctor",
  rx_explain: "Prescription explain",
  done: "Done",
};

export const QUEUE_SIGNAL = "chief_queue";

export const QUEUE_SIGNALS = [QUEUE_SIGNAL, "visit", "triage"];

export const IN_BUILDING_STATUSES = [
  ...CHAIN.slice(CHAIN.indexOf("checked_in"), CHAIN.indexOf("dispensed")),
  "blocked_reports",
];

const arrival = (row) => (row.arrivedAt ? new Date(row.arrivedAt).getTime() : Infinity);

export const compareByToken = (a, b) =>
  a.token == null && b.token == null ? arrival(a) - arrival(b) || 0 : compareTokenQueue(a, b) || 0;

export function orderQueue(rows) {
  const ordered = rows
    .filter((row) => row.position != null)
    .sort((a, b) => a.position - b.position);
  const arrivals = rows.filter((row) => row.position == null).sort(compareByToken);
  for (const row of arrivals) {
    const at = ordered.findIndex((other) =>
      isEmergencyToken(row.token)
        ? !isEmergencyToken(other.token)
        : !other.moved && compareByToken(row, other) < 0,
    );
    if (at === -1) ordered.push(row);
    else ordered.splice(at, 0, row);
  }
  return ordered;
}

export function placeBefore(ordered, visitId, beforeId) {
  const row = ordered.find((r) => r.visitId === visitId);
  const rest = ordered.filter((r) => r.visitId !== visitId);
  const at = beforeId == null ? rest.length : rest.findIndex((r) => r.visitId === beforeId);
  if (!row || at === -1) return null;
  return [...rest.slice(0, at), { ...row, moved: true }, ...rest.slice(at)];
}
