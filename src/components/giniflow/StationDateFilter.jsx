import { ChevronLeft, ChevronRight } from "lucide-react";
import DatePicker from "../DatePicker.jsx";
import { longDay, shiftDay } from "../billing/counter/CounterDate";
import "./stationDate.css";

const PICKER_STYLE = {
  height: 30,
  padding: "0 10px 0 30px",
  fontSize: 12,
  fontWeight: 600,
  border: "none",
  borderRadius: 0,
  background: "transparent",
};

export default function StationDateFilter({
  date,
  today,
  onDate,
  inline = false,
  latest = today,
  label = "Queue date",
}) {
  const shown = date || today;
  return (
    <div
      className={`sd-filter${inline ? " sd-filter--inline" : ""}${date ? " is-past" : ""}`}
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        className="sd-filter__step"
        aria-label="Previous day"
        title="Previous day"
        onClick={() => onDate(shiftDay(shown, -1))}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <div className="sd-filter__picker">
        <DatePicker
          value={shown}
          onChange={(day) => day && onDate(day)}
          maxDate={latest ?? undefined}
          clearable={false}
          ariaLabel={label}
          yearNav
          style={PICKER_STYLE}
        />
      </div>
      <button
        type="button"
        className="sd-filter__step"
        aria-label="Next day"
        title="Next day"
        disabled={Boolean(latest) && shown >= latest}
        onClick={() => onDate(shiftDay(shown, 1))}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export function StationPastDayBanner({ date, onToday, hint = "saving reopens the visit" }) {
  if (!date) return null;
  return (
    <div className="sd-pastday" role="status">
      <span className="sd-pastday__text">
        <strong>Past day · {longDay(date)}</strong>
        <span className="sd-pastday__hint"> — {hint}</span>
      </span>
      <button type="button" className="sd-pastday__today" onClick={onToday}>
        Back to today
      </button>
    </div>
  );
}

export const onDay = (date) => (date ? `on ${longDay(date)}` : "today");
