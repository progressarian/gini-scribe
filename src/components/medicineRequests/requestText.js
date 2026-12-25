const MINUTE = 60;
const HOUR = 3600;
const DAY = 86400;

export const timeAgo = (iso) => {
  if (!iso) return "";
  const date = new Date(iso);
  const seconds = (Date.now() - date) / 1000;
  if (seconds < MINUTE) return "just now";
  if (seconds < HOUR) return `${Math.floor(seconds / MINUTE)}m ago`;
  if (seconds < DAY) return `${Math.floor(seconds / HOUR)}h ago`;
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

export const fullTime = (iso) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";

export const patientName = ({ patient_name, patient_id }) =>
  patient_name || `Patient #${patient_id}`;

const timeOf = (iso) => new Date(iso || 0).getTime();

export function groupByPatient(rows, { isCurrent, at }) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(row.patient_id);
    if (!groups.has(key)) {
      const { patient_id, patient_name, patient_phone, patient_file_no } = row;
      groups.set(key, {
        patient_id,
        patient_name,
        patient_phone,
        patient_file_no,
        current: [],
        past: [],
      });
    }
    groups.get(key)[isCurrent(row) ? "current" : "past"].push(row);
  }
  const list = [...groups.values()];
  for (const group of list) {
    group.current.sort((a, b) => timeOf(at(a)) - timeOf(at(b)));
    group.past.sort((a, b) => timeOf(at(b)) - timeOf(at(a)));
  }
  return list.sort((a, b) => {
    if (a.current.length && b.current.length)
      return timeOf(at(a.current[0])) - timeOf(at(b.current[0]));
    if (a.current.length || b.current.length) return a.current.length ? -1 : 1;
    return timeOf(at(b.past[0])) - timeOf(at(a.past[0]));
  });
}
