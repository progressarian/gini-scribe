export const LAB_TAT_REPORT = "tat";
export const LAB_TAT_ALL = "all";
export const LAB_TAT_DEFAULT_SCOPE = "in_house";

export const LAB_TAT_SCOPES = [
  { key: "in_house", label: "In-house lab" },
  { key: "outside", label: "Outside lab" },
  { key: "home", label: "Home collection" },
  { key: "machine", label: "Machine tests" },
  { key: LAB_TAT_ALL, label: "All tests" },
];

export const LAB_TAT_SCOPE_KEYS = LAB_TAT_SCOPES.map((scope) => scope.key);

export const labTatScopeLabel = (key) =>
  LAB_TAT_SCOPES.find((scope) => scope.key === key)?.label ?? "";

const MINUTE = 60;
const HOUR_MINUTES = 60;
const DAY_HOURS = 24;

export function tatDurationText(seconds) {
  if (seconds === null || seconds === undefined) return "—";
  const minutes = Math.round(Number(seconds) / MINUTE);
  if (minutes < HOUR_MINUTES) return `${minutes} min`;
  const hours = Math.floor(minutes / HOUR_MINUTES);
  const rest = String(minutes % HOUR_MINUTES).padStart(2, "0");
  if (hours < DAY_HOURS) return `${hours} h ${rest} min`;
  return `${Math.floor(hours / DAY_HOURS)} d ${hours % DAY_HOURS} h ${rest} min`;
}
