import { useId } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import CounterDateInput from "./CounterDateInput";
import "../../giniflow/stationDate.css";

const DAY_MS = 86400000;
export const shiftDay = (day, days) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const LONG_DAY = new Intl.DateTimeFormat("en-IN", {
  weekday: "long",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const SHORT_DAY = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const shortDay = (day) => SHORT_DAY.format(new Date(`${day}T00:00:00Z`));

export const longDay = (day) => LONG_DAY.format(new Date(`${day}T00:00:00Z`));

const IST_TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

export const istToday = () => IST_TODAY.format(new Date());

export function validCounterDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text ?? "")) return "";
  const parsed = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) return "";
  return text < istToday() ? text : "";
}

export default function CounterDate({ date, today, firstDay, onDate }) {
  const id = useId();
  if (!today) return null;
  const shown = date || today;
  const go = (day) => onDate(day >= today ? "" : day);
  return (
    <div className="bc-date" role="group" aria-label="Counter date controls">
      <button
        type="button"
        className="bc-date__step"
        aria-label="Previous day"
        disabled={Boolean(firstDay) && shown <= firstDay}
        onClick={() => go(shiftDay(shown, -1))}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <label className="sr-only" htmlFor={id}>
        Counter date
      </label>
      <div className="bc-date__field">
        <CounterDateInput
          id={id}
          value={shown}
          minDate={firstDay || undefined}
          maxDate={today}
          onChange={go}
        />
      </div>
      <button
        type="button"
        className="bc-date__step"
        aria-label="Next day"
        disabled={shown >= today}
        onClick={() => go(shiftDay(shown, 1))}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export function PastDayBanner({ date, onToday }) {
  return (
    <div className="sd-pastday bc-viewday" role="status">
      <span className="bc-viewday__text">
        <strong>{shortDay(date)} · not today</strong>
        <span className="bc-viewday__hint">Payments go to today&apos;s shift</span>
      </span>
      <button type="button" className="sd-pastday__today" onClick={onToday}>
        Back to today
      </button>
    </div>
  );
}
