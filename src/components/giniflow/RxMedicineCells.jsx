import {
  Check,
  CirclePause,
  CirclePlus,
  CircleStop,
  Pencil,
  RefreshCw,
  Stethoscope,
} from "lucide-react";
import Ico from "./Ico";
import { timesOfItem } from "./DoseTimesField";
import { timeText } from "../ui/TimePicker";
import { medicineTypeFor } from "../../../shared/medicineTypes.js";
import { formatDate } from "../../../shared/dateFormat.js";

export const TIMINGS = [
  ["fasting", "Empty stomach"],
  ["before_breakfast", "Before breakfast"],
  ["with_breakfast", "With breakfast"],
  ["after_breakfast", "After breakfast"],
  ["before_lunch", "Before lunch"],
  ["with_lunch", "With lunch"],
  ["after_lunch", "After lunch"],
  ["evening", "Evening"],
  ["before_dinner", "Before dinner"],
  ["with_dinner", "With dinner"],
  ["after_dinner", "After dinner"],
  ["bedtime", "At bedtime"],
  ["with_meals", "With meals"],
  ["sos", "As needed (SOS)"],
  ["any_time", "Any time"],
];

export const timingsOf = (item) =>
  item.timing_categories?.length
    ? item.timing_categories
    : item.timing_category
      ? [item.timing_category]
      : [];
const TIMING_LABEL = {
  ...Object.fromEntries(TIMINGS),
  weekly: "Weekly",
  fortnightly: "Fortnightly",
};

export const CHANGE_CHIP = {
  new: { cls: "ch-new", label: "Added this visit", icon: CirclePlus },
  changed: { cls: "ch-changed", label: "Changed", icon: RefreshCw },
  paused: { cls: "ch-paused", label: "On hold", icon: CirclePause },
  stopped: { cls: "ch-stopped", label: "Stopped", icon: CircleStop },
};

const holdPeriodLabel = (item) => {
  if (item.hold_until === "indefinite") return "On hold until resumed";
  if (item.hold_until === "next_visit")
    return item.resume_on
      ? `On hold until next visit (${formatDate(item.resume_on)})`
      : "On hold until next visit";
  return item.resume_on ? `On hold until ${formatDate(item.resume_on)}` : "On hold";
};

export const holdLabel = (item) =>
  item.hold_reason ? `${holdPeriodLabel(item)} — ${item.hold_reason}` : holdPeriodLabel(item);

export default function RxMedicineCells({ item }) {
  const chip = CHANGE_CHIP[item.change_type];
  return (
    <>
      <div className="rx-main">
        <div className="rx-name">
          {item.form && (
            <span className="rx-type">{medicineTypeFor({ form: item.form }) || item.form}</span>
          )}{" "}
          {item.medicine_name}
          {chip && (
            <span className={`rx-chip ${chip.cls}`}>
              <Ico as={chip.icon} size={11} />{" "}
              {item.change_type === "paused" ? holdLabel(item) : chip.label}
            </span>
          )}
          {item.typed_by_doctor && (
            <span
              className="rx-chip ch-adjusted"
              title="Not in our medicine list — the pharmacy has been told it is needed"
            >
              Typed by doctor
            </span>
          )}
          {item.approval_status === "pending" && (
            <span className="rx-chip ch-proposed">
              <Ico as={Stethoscope} size={11} /> Proposed by{" "}
              {item.proposed_by_name || "the Chief Endocrinologist"}
            </span>
          )}
          {item.approval_status === "approved" && (
            <span className="rx-chip ch-approved">
              <Ico as={Check} size={11} /> Approved
            </span>
          )}
          {item.approval_status === "adjusted" && (
            <span className="rx-chip ch-adjusted">
              <Ico as={Pencil} size={11} /> Adjusted
            </span>
          )}
        </div>
        <div className="rx-sub">{item.composition || "—"}</div>
        {(item.previous_dose || item.stop_reason) && (
          <div className="rx-meta">
            {item.previous_dose ? `was ${item.previous_dose}` : ""}
            {item.previous_dose && item.stop_reason ? " · " : ""}
            {item.stop_reason || ""}
          </div>
        )}
      </div>
      <div className="rx-col-dose">
        {[item.dose, item.frequency].filter(Boolean).join(" ") || "—"}
      </div>
      <div className="rx-col-timing">
        {timingsOf(item)
          .map((k) => TIMING_LABEL[k] || k)
          .join(" · ") || "not set"}
        {timesOfItem(item).length > 0 && <em>{timesOfItem(item).map(timeText).join(" · ")}</em>}
      </div>
      <div className="rx-col-for">
        {item.reason ? <span className="rx-for">{item.reason}</span> : "—"}
      </div>
    </>
  );
}
