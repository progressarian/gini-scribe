import {
  Activity,
  FileText,
  FlaskConical,
  Footprints,
  HeartPulse,
  MessageSquare,
  Pill,
  Stethoscope,
  Thermometer,
  Utensils,
} from "lucide-react";

export const DATA_KINDS = [
  { key: "chats", icon: MessageSquare, label: "chats" },
  { key: "meals", icon: Utensils, label: "meals", title: "Meal logs" },
  { key: "activity", icon: Footprints, label: "activity", title: "Activity logs" },
  { key: "symptoms", icon: Thermometer, label: "symptoms", title: "Symptom logs" },
  { key: "med_logs", icon: Activity, label: "medicine logs", title: "Medicine logs" },
  { key: "vitals", icon: HeartPulse, label: "vitals", title: "Vitals" },
  { key: "labs", icon: FlaskConical, label: "labs", title: "Lab results" },
  { key: "medications", icon: Pill, label: "medicines", title: "Medicines" },
  { key: "conditions", icon: Stethoscope, label: "conditions", title: "Conditions" },
  { key: "documents", icon: FileText, label: "reports", title: "Reports and documents" },
];

export const LOG_KINDS = DATA_KINDS.filter((kind) => kind.title);

const DATE = { day: "2-digit", month: "short", year: "numeric" };
const TIME = { hour: "2-digit", minute: "2-digit", hour12: true };

export const dateText = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", DATE) : "—");
export const dateTimeText = (iso) => {
  if (!iso) return "—";
  if (!String(iso).includes("T")) return dateText(iso);
  return new Date(iso).toLocaleString("en-IN", { ...DATE, ...TIME });
};

export const logWhen = (log) =>
  log.created_at || log.log_date || log.recorded_at || log.logged_at || log.date || null;

export const logTitle = (log) =>
  log.description ||
  log.test_name ||
  log.name ||
  log.activity_type ||
  log.title ||
  log.file_name ||
  (log.content ? String(log.content).slice(0, 90) : null) ||
  log.meal_type ||
  "—";

const known = (value) => value !== undefined && value !== null;

export const logDetail = (log) =>
  [
    log.role,
    known(log.value) ? [log.value, log.unit].filter(Boolean).join(" ") : null,
    known(log.calories) ? `${log.calories} kcal` : null,
    known(log.severity) ? `severity ${log.severity}` : null,
    log.status,
    log.dose || log.dosage,
    log.meal_type,
  ]
    .filter(Boolean)
    .join(" · ");
