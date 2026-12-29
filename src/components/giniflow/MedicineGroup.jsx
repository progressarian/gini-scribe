import {
  AlarmClock,
  Bell,
  CalendarDays,
  Clock,
  Coffee,
  Moon,
  Sun,
  Sunrise,
  Sunset,
  Utensils,
  UtensilsCrossed,
} from "lucide-react";
import Ico from "./Ico";

const SLOT_ICON = {
  fasting: Sunrise,
  before_breakfast: Coffee,
  with_breakfast: Coffee,
  after_breakfast: Coffee,
  before_lunch: Sun,
  with_lunch: Sun,
  after_lunch: Sun,
  evening: Sunset,
  before_dinner: UtensilsCrossed,
  with_dinner: UtensilsCrossed,
  after_dinner: UtensilsCrossed,
  bedtime: Moon,
  with_meals: Utensils,
  any_time: Clock,
  weekly: CalendarDays,
  fortnightly: CalendarDays,
  sos: Bell,
  unslotted: AlarmClock,
};

const plainLabel = (label) => String(label).replace(/^[^\p{L}\p{N}]+/u, "");

const CHANGE_BADGE = {
  new: { tone: "b-blu", label: "New" },
  changed: { tone: "b-amb", label: "Changed" },
  paused: { tone: "b-amb", label: "On hold" },
  stopped: { tone: "b-red", label: "Stopped" },
};

export default function MedicineGroup({ group, renderNote }) {
  return (
    <div className="hr-case-block">
      <div className="hr-case-top">
        <span className="badge b-ink med-slot">
          <Ico as={SLOT_ICON[group.key] || Clock} size={12} />
          {plainLabel(group.label || group.key)}
        </span>
        <span className="sp sp-process">{group.medicines.length}</span>
      </div>
      {group.medicines.map((m) => (
        <div className="test-row" key={m.medicationId || m.name}>
          <div className="tr-name">
            {m.name}
            {m.external && <span className="badge b-ink"> Ext</span>}
            <div className="pc-meta">
              {[m.dose, m.frequency, (m.whenToTake || []).join(", ")].filter(Boolean).join(" · ")}
            </div>
            {renderNote?.(m)}
          </div>
          {CHANGE_BADGE[m.changeType] && (
            <div className="tr-status">
              <span className={`badge ${CHANGE_BADGE[m.changeType].tone}`}>
                {CHANGE_BADGE[m.changeType].label}
              </span>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
