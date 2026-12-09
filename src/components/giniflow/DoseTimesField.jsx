import { useEffect, useId, useRef, useState } from "react";
import { timeText } from "../ui/TimePicker.jsx";
import "./DoseTimesField.css";
import { dosesFor, suggestedTimes } from "../../../shared/giniflowMedTiming.js";

export const fitTimes = (times, frequency) => (times || []).slice(0, dosesFor(frequency));

export const cleanTimes = (times) => (times || []).filter(Boolean);

export const timesOfItem = (item) =>
  item.times_of_day?.length
    ? item.times_of_day
    : item.time_of_day
      ? [item.time_of_day.slice(0, 5)]
      : [];

export const clockOrTiming = (item) => timesOfItem(item).map(timeText).join(", ") || item.timing;

const pad = (n) => String(n).padStart(2, "0");

export const parseTypedTime = (text) => {
  const raw = String(text || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/\./g, ":");
  if (!raw) return "";
  const match = /^(\d{1,2}):?(\d{2})?(am|pm|a|p)?$/.exec(raw);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const half = match[3]?.[0];
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return `${pad(hour)}:${pad(minute)}`;
};

const DAY_TIMES = Array.from(
  { length: 48 },
  (_, i) => `${pad(Math.floor(i / 2))}:${i % 2 ? "30" : "00"}`,
);

const digitsOf = (text) => text.replace(/\D/g, "");

export const matchesTyped = (time, typed) => {
  const query = String(typed || "")
    .toLowerCase()
    .replace(/\s+/g, "");
  if (!query) return true;
  const label = timeText(time).toLowerCase();
  const half = query.includes("p") ? "pm" : query.includes("a") ? "am" : null;
  if (half && !label.endsWith(half)) return false;
  const digits = digitsOf(query);
  if (!digits) return true;
  const twelveHour = digitsOf(label).replace(/^0/, "");
  const dayHour = digitsOf(time);
  return [twelveHour, dayHour, dayHour.replace(/^0/, "")].some((d) => d.startsWith(digits));
};

const timeOptions = (suggestions, query) => {
  const suggested = suggestions.map((time) => ({ time, suggested: true }));
  const rest = DAY_TIMES.filter((t) => !suggestions.includes(t)).map((time) => ({ time }));
  return [...suggested, ...rest].filter((o) => matchesTyped(o.time, query));
};

function TypedTimeInput({ value, onChange, label, placeholder, suggestions, inputClassName }) {
  const errorId = useId();
  const listId = useId();
  const listRef = useRef(null);
  const [text, setText] = useState(null);
  const [query, setQuery] = useState(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typing = text !== null;
  const invalid = typing && parseTypedTime(text) === null;
  const options = timeOptions(suggestions, query);
  const optionId = (i) => `${listId}-${i}`;

  useEffect(() => {
    if (!open) return;
    const index = active >= 0 ? active : options.findIndex((o) => o.time === value);
    if (index < 0) return;
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, value, options]);

  const close = () => {
    setOpen(false);
    setActive(-1);
    setQuery(null);
  };

  const pick = (time) => {
    onChange(time);
    setText(null);
    close();
  };

  const move = (step) => {
    if (!options.length) return;
    setOpen(true);
    setActive((i) => Math.min(options.length - 1, Math.max(0, i + step)));
  };

  return (
    <div className="dtf__item">
      <input
        className={inputClassName}
        role="combobox"
        inputMode="text"
        autoComplete="off"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        placeholder={placeholder}
        value={typing ? text : timeText(value)}
        onFocus={() => {
          setText(timeText(value));
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setQuery(e.target.value);
          setActive(-1);
          setOpen(true);
          onChange(parseTypedTime(e.target.value) || "");
        }}
        onBlur={() => {
          close();
          if (!invalid) setText(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            move(-1);
          } else if (e.key === "Escape" && open) {
            e.stopPropagation();
            close();
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && active >= 0) pick(options[active].time);
            else if (!invalid) {
              setText(null);
              close();
            }
          }
        }}
      />
      {open && options.length > 0 && (
        <div className="dtf__list" role="listbox" id={listId} ref={listRef}>
          {options.map((o, i) => (
            <button
              type="button"
              role="option"
              tabIndex={-1}
              key={o.time}
              id={optionId(i)}
              data-index={i}
              aria-selected={o.time === value}
              className={`dtf__opt${i === active ? " is-active" : ""}${
                o.time === value ? " is-on" : ""
              }`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o.time)}
            >
              <span>{timeText(o.time)}</span>
              {o.suggested && <em>suggested</em>}
            </button>
          ))}
        </div>
      )}
      {invalid && (
        <span className="dtf__err" id={errorId} role="alert">
          Type a time like 8:30 am or 21:00
        </span>
      )}
    </div>
  );
}

export default function DoseTimesField({
  value,
  frequency,
  timingCategories,
  onChange,
  className = "rx-timings",
  headClassName = "rx-timings__head",
  inputClassName = "cp-inp",
  buttonClassName = "btn-sm",
}) {
  const headId = useId();
  const times = value || [];
  const count = Math.max(dosesFor(frequency), times.length, 1);
  const slots = Array.from({ length: count }, (_, i) => times[i] || "");
  const suggestion = suggestedTimes(timingCategories);
  const setAt = (index, time) => onChange(slots.map((t, i) => (i === index ? time : t)));
  const suggest = () =>
    onChange(
      Array.from({ length: Math.max(count, suggestion.length) }, (_, i) => suggestion[i] || ""),
    );

  return (
    <div className={`dtf ${className}`} role="group" aria-labelledby={headId}>
      <span className={headClassName} id={headId}>
        Time
        <em>
          optional · {count === 1 ? "one dose" : `${count} doses a day`} · e.g. 8:30 am, 21:00
        </em>
      </span>
      <div className="dtf__row">
        {slots.map((time, i) => (
          <TypedTimeInput
            key={i}
            value={time}
            onChange={(t) => setAt(i, t)}
            label={count === 1 ? "Dose time" : `Dose ${i + 1} time`}
            suggestions={suggestion}
            inputClassName={inputClassName}
            placeholder={count === 1 ? "e.g. 8:30 am" : `Dose ${i + 1} — e.g. 8:30 am`}
          />
        ))}
        {suggestion.length > 0 && (
          <button
            type="button"
            className={buttonClassName}
            title={`Fill in ${suggestion.map(timeText).join(", ")} from the timing chosen above`}
            onClick={suggest}
          >
            Suggest from timing
          </button>
        )}
      </div>
    </div>
  );
}
