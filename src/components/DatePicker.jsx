import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import AnchoredPopover from "./ui/AnchoredPopover.jsx";
import useDismissOnOutside from "../hooks/useDismissOnOutside.js";
import { parseTypedDate } from "../utils/typedDate.js";

// Lightweight custom calendar popover. value/onChange use ISO "YYYY-MM-DD".
// minDate / maxDate are also "YYYY-MM-DD" (inclusive) and disable everything
// outside that window. Designed for the Refills filter bar — no deps.

const WEEK_DAYS = ["S", "M", "T", "W", "T", "F", "S"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function toIso(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseIso(s) {
  if (!s) return null;
  const [y, m, d] = s.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function startOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

const GRID_KEYS = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  Home: (d) => addDays(d, -d.getDay()),
  End: (d) => addDays(d, 6 - d.getDay()),
  PageUp: (d) => addMonths(d, -1),
  PageDown: (d) => addMonths(d, 1),
};

function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function addMonths(d, n) {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
}

function fmtDisplay(iso) {
  const d = parseIso(iso);
  if (!d) return "";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default function DatePicker({
  value,
  onChange,
  minDate,
  maxDate,
  closedWeekdays = [],
  placeholder = "Select date",
  disabled = false,
  clearable = true,
  style,
  activeStyle,
  label,
  ariaLabel,
  yearNav = false,
  id,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => startOfMonth(parseIso(value) || new Date()));
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [focused, setFocused] = useState(false);
  const [activeIso, setActiveIso] = useState("");
  const wrapperRef = useRef(null);
  const calRef = useRef(null);
  const inputRef = useRef(null);
  const gridRef = useRef(null);
  const focusDay = useRef(false);
  const ownId = useId();
  const inputId = id || ownId;
  const errorId = `${inputId}-error`;

  useDismissOnOutside(
    [wrapperRef, calRef],
    useCallback(() => setOpen(false), []),
    open,
  );

  useEffect(() => {
    if (!open) return;
    const onEsc = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      setDraft(null);
      setError("");
      inputRef.current?.focus();
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [open]);

  useEffect(() => {
    if (open) setView(startOfMonth(parseIso(value) || new Date()));
  }, [open, value]);

  useEffect(() => {
    if (!open) setActiveIso("");
  }, [open]);

  useEffect(() => {
    if (!open || !focusDay.current || !activeIso) return;
    let frame;
    let tries = 0;
    const focus = () => {
      const day = gridRef.current?.querySelector(`[data-iso="${activeIso}"]`);
      day?.focus();
      if (day && document.activeElement === day) focusDay.current = false;
      else if (tries++ < 20) frame = requestAnimationFrame(focus);
    };
    focus();
    return () => cancelAnimationFrame(frame);
  }, [open, activeIso, view]);

  const min = useMemo(() => parseIso(minDate), [minDate]);
  const max = useMemo(() => parseIso(maxDate), [maxDate]);

  const days = useMemo(() => {
    const first = startOfMonth(view);
    const startWeekday = first.getDay();
    const lastDay = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < startWeekday; i++) cells.push(null);
    for (let d = 1; d <= lastDay; d++) {
      cells.push(new Date(view.getFullYear(), view.getMonth(), d));
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [view]);

  const selectedIso = value || "";
  const todayIso = toIso(new Date());

  const isClosed = (d) => closedWeekdays.includes(d.getDay());
  const isDisabled = (d) => {
    if (!d) return true;
    if (min && d < min) return true;
    if (max && d > max) return true;
    return isClosed(d);
  };

  const outOfRangeMessage = () => {
    const from = min ? fmtDisplay(toIso(min)) : "";
    const to = max ? fmtDisplay(toIso(max)) : "";
    if (from && to) return `Choose a date from ${from} to ${to}.`;
    if (from) return `Choose ${from} or later.`;
    if (to) return `Choose ${to} or earlier.`;
    return "That date can't be chosen.";
  };

  const choose = (iso) => {
    onChange(iso);
    setDraft(null);
    setError("");
    setOpen(false);
    inputRef.current?.focus();
  };

  const check = (text) => {
    if (!text.trim()) return clearable ? { iso: "" } : { error: "Enter a date like 15/03/2027." };
    const iso = parseTypedDate(text);
    if (!iso) return { error: "Enter a date like 15/03/2027." };
    const d = parseIso(iso);
    if (isClosed(d)) return { error: "The clinic is closed on that day." };
    if (isDisabled(d)) return { error: outOfRangeMessage() };
    return { iso };
  };

  const commit = () => {
    if (draft === null) return true;
    const result = check(draft);
    if (result.error) {
      setError(result.error);
      return false;
    }
    if (result.iso !== (value || "")) onChange(result.iso);
    setDraft(null);
    setError("");
    return true;
  };

  const onInputChange = (e) => {
    setDraft(e.target.value);
    setError("");
    const iso = /\d{4}/.test(e.target.value) && parseTypedDate(e.target.value);
    if (iso) setView(startOfMonth(parseIso(iso)));
  };

  const firstEnabled = () => days.find((d) => d && !isDisabled(d));

  const moveTo = (d) => {
    focusDay.current = true;
    setView(startOfMonth(d));
    setActiveIso(toIso(d));
  };

  const enterGrid = () => {
    const typedIso = draft ? parseTypedDate(draft) : "";
    const start = [parseIso(typedIso), parseIso(value), new Date()].find(
      (d) => d && !isDisabled(d),
    );
    if (start) {
      moveTo(start);
      return;
    }
    const first = firstEnabled();
    if (first) moveTo(first);
  };

  const onInputKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (commit()) setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      enterGrid();
    } else if (e.key === "Escape" && !open && draft !== null) {
      setDraft(null);
      setError("");
    }
  };

  const onInputBlur = (e) => {
    setFocused(false);
    const next = e.relatedTarget;
    if (next && (calRef.current?.contains(next) || wrapperRef.current?.contains(next))) return;
    commit();
    setOpen(false);
  };

  const onGridKeyDown = (e) => {
    const step = GRID_KEYS[e.key];
    const from = parseIso(e.target?.dataset?.iso);
    if (!step || !from) return;
    e.preventDefault();
    let next = step(from);
    for (let i = 0; i < 400 && isDisabled(next); i++) {
      if ((min && next < min) || (max && next > max)) return;
      next = step(next);
    }
    if (!isDisabled(next)) moveTo(next);
  };

  const rovingIso =
    activeIso ||
    [selectedIso, todayIso].find((iso) =>
      days.some((d) => d && toIso(d) === iso && !isDisabled(d)),
    ) ||
    (firstEnabled() ? toIso(firstEnabled()) : "");

  const goPrevMonth = () => setView(new Date(view.getFullYear(), view.getMonth() - 1, 1));
  const goNextMonth = () => setView(new Date(view.getFullYear(), view.getMonth() + 1, 1));
  const goPrevYear = () => setView(new Date(view.getFullYear() - 1, view.getMonth(), 1));
  const goNextYear = () => setView(new Date(view.getFullYear() + 1, view.getMonth(), 1));
  const canPrevYear = !min || new Date(view.getFullYear() - 1, view.getMonth() + 1, 0) >= min;
  const canNextYear = !max || new Date(view.getFullYear() + 1, view.getMonth(), 1) <= max;

  const canPrev =
    !min ||
    new Date(view.getFullYear(), view.getMonth(), 0) >=
      new Date(min.getFullYear(), min.getMonth(), 1);
  const canNext =
    !max ||
    new Date(view.getFullYear(), view.getMonth() + 1, 1) <=
      new Date(max.getFullYear(), max.getMonth(), 1);

  const baseStyle = {
    width: "100%",
    padding: "9px 32px 9px 34px",
    border: "1px solid #e2e8f0",
    borderRadius: 10,
    fontSize: 13,
    color: value ? "#0f172a" : "#64748b",
    background: "#fff",
    outline: "none",
    WebkitAppearance: "none",
    appearance: "none",
    WebkitTapHighlightColor: "transparent",
    boxSizing: "border-box",
    cursor: disabled ? "not-allowed" : "pointer",
    textAlign: "left",
    fontFamily: "inherit",
    fontWeight: 400,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    transition: "border-color 0.15s, box-shadow 0.15s, background 0.15s",
    ...style,
  };

  return (
    <div ref={wrapperRef} style={{ position: "relative" }}>
      {label && (
        <label
          htmlFor={inputId}
          style={{
            display: "block",
            fontSize: 10,
            fontWeight: 800,
            color: "#64748b",
            letterSpacing: 0.5,
            marginBottom: 4,
          }}
        >
          {label}
        </label>
      )}
      <div style={{ position: "relative" }}>
        <input
          ref={inputRef}
          type="text"
          id={inputId}
          autoComplete="off"
          spellCheck={false}
          value={draft ?? (value ? fmtDisplay(value) : "")}
          placeholder={focused ? "DD/MM/YYYY" : placeholder}
          disabled={disabled}
          aria-label={ariaLabel || (!id && !label ? placeholder : undefined)}
          aria-invalid={error ? true : ariaInvalid}
          aria-describedby={
            [ariaDescribedBy, error ? errorId : null].filter(Boolean).join(" ") || undefined
          }
          aria-haspopup="dialog"
          aria-expanded={open}
          onChange={onInputChange}
          onKeyDown={onInputKeyDown}
          onFocus={(e) => {
            setFocused(true);
            e.target.select();
          }}
          onBlur={onInputBlur}
          onClick={() => setOpen(true)}
          style={{
            ...baseStyle,
            cursor: disabled ? "not-allowed" : "text",
            ...(error
              ? { borderColor: "#dc2626", boxShadow: "0 0 0 3px rgba(220,38,38,0.15)" }
              : focused
                ? { borderColor: "#0d9488", boxShadow: "0 0 0 3px rgba(13,148,136,0.15)" }
                : null),
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label="Open calendar"
          title="Open calendar"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setOpen((o) => !o);
            inputRef.current?.focus();
          }}
          style={{
            position: "absolute",
            left: 4,
            top: "50%",
            transform: "translateY(-50%)",
            width: 26,
            height: 26,
            padding: 0,
            border: "none",
            borderRadius: 6,
            background: "transparent",
            color: "#64748b",
            cursor: disabled ? "not-allowed" : "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <CalendarDays size={14} aria-hidden="true" />
        </button>
        {value && !disabled && clearable && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDraft(null);
              setError("");
              onChange("");
            }}
            aria-label="Clear date"
            title="Clear"
            style={{
              position: "absolute",
              right: 6,
              top: "50%",
              transform: "translateY(-50%)",
              width: 22,
              height: 22,
              borderRadius: 999,
              background: "#f1f5f9",
              color: "#64748b",
              cursor: "pointer",
              border: "none",
              padding: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "background 0.15s ease, color 0.15s ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "#fee2e2";
              e.currentTarget.style.color = "#b91c1c";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "#f1f5f9";
              e.currentTarget.style.color = "#64748b";
            }}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path
                d="M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}
      </div>

      {error && (
        <p
          id={errorId}
          role="alert"
          style={{
            position: "absolute",
            top: "calc(100% + 2px)",
            left: 0,
            zIndex: 5,
            margin: 0,
            padding: "2px 6px",
            fontSize: 11,
            lineHeight: "16px",
            color: "#b91c1c",
            background: "#fff",
            borderRadius: 4,
            whiteSpace: "nowrap",
          }}
        >
          {error}
        </p>
      )}
      {open && (
        <AnchoredPopover anchorRef={wrapperRef} popoverRef={calRef} width={280} gap={6}>
          <div
            style={{
              background: "#fff",
              border: "1px solid #e2e8f0",
              borderRadius: 12,
              boxShadow: "0 10px 30px rgba(15,23,42,0.12), 0 2px 8px rgba(15,23,42,0.06)",
              padding: 12,
              width: 280,
              boxSizing: "border-box",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 10,
              }}
            >
              {yearNav ? (
                <button
                  type="button"
                  onClick={goPrevYear}
                  disabled={!canPrevYear}
                  style={navBtnStyle(canPrevYear)}
                  aria-label="Previous year"
                >
                  <ChevronsLeft size={16} aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={goPrevMonth}
                disabled={!canPrev}
                style={navBtnStyle(canPrev)}
                aria-label="Previous month"
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <div style={{ fontSize: 13, fontWeight: 800, color: "#0f172a" }}>
                {MONTH_NAMES[view.getMonth()]} {view.getFullYear()}
              </div>
              <button
                type="button"
                onClick={goNextMonth}
                disabled={!canNext}
                style={navBtnStyle(canNext)}
                aria-label="Next month"
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
              {yearNav ? (
                <button
                  type="button"
                  onClick={goNextYear}
                  disabled={!canNextYear}
                  style={navBtnStyle(canNextYear)}
                  aria-label="Next year"
                >
                  <ChevronsRight size={16} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(7,1fr)",
                gap: 2,
                marginBottom: 4,
              }}
            >
              {WEEK_DAYS.map((w, i) => (
                <div
                  key={i}
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    color: "#64748b",
                    textAlign: "center",
                    padding: "4px 0",
                    letterSpacing: 0.4,
                  }}
                >
                  {w}
                </div>
              ))}
            </div>

            <div
              ref={gridRef}
              onKeyDown={onGridKeyDown}
              style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 2 }}
            >
              {days.map((d, i) => {
                if (!d) return <div key={i} style={{ height: 32 }} />;
                const iso = toIso(d);
                const isSelected = iso === selectedIso;
                const isToday = iso === todayIso;
                const dis = isDisabled(d);
                return (
                  <button
                    type="button"
                    key={iso}
                    disabled={dis}
                    data-iso={iso}
                    tabIndex={iso === rovingIso ? 0 : -1}
                    aria-current={isToday ? "date" : undefined}
                    aria-pressed={isSelected}
                    title={isClosed(d) ? "Clinic is closed on this day" : undefined}
                    onClick={() => choose(iso)}
                    style={{
                      height: 32,
                      border:
                        isToday && !isSelected ? "1px solid #c7d2fe" : "1px solid transparent",
                      borderRadius: 8,
                      background: isSelected ? "#7c3aed" : dis ? "transparent" : "#fff",
                      color: isSelected
                        ? "#fff"
                        : dis
                          ? "#cbd5e1"
                          : isToday
                            ? "#4338ca"
                            : "#0f172a",
                      fontSize: 12,
                      fontWeight: isSelected || isToday ? 800 : 600,
                      cursor: dis ? "not-allowed" : "pointer",
                      padding: 0,
                      transition: "background 0.12s ease",
                    }}
                    onMouseEnter={(e) => {
                      if (!dis && !isSelected) e.currentTarget.style.background = "#f5f3ff";
                    }}
                    onMouseLeave={(e) => {
                      if (!dis && !isSelected) e.currentTarget.style.background = "#fff";
                    }}
                  >
                    {d.getDate()}
                  </button>
                );
              })}
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginTop: 10,
                paddingTop: 10,
                borderTop: "1px solid #f1f5f9",
              }}
            >
              {(() => {
                const now = new Date();
                const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
                const todayDisabled =
                  (!!min && today < min) || (!!max && today > max) || isClosed(today);
                return (
                  <button
                    type="button"
                    disabled={todayDisabled}
                    onClick={() => {
                      if (todayDisabled) return;
                      choose(toIso(today));
                    }}
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      color: todayDisabled ? "#cbd5e1" : "#7c3aed",
                      background: "transparent",
                      border: "none",
                      cursor: todayDisabled ? "not-allowed" : "pointer",
                      padding: "4px 6px",
                    }}
                    title={todayDisabled ? "Today is outside the allowed range" : "Jump to today"}
                  >
                    Today
                  </button>
                );
              })()}
              {clearable && (
                <button
                  type="button"
                  onClick={() => choose("")}
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: "#475569",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    padding: "4px 6px",
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </AnchoredPopover>
      )}
    </div>
  );
}

function navBtnStyle(enabled) {
  return {
    width: 28,
    height: 28,
    borderRadius: 8,
    border: "1px solid #e2e8f0",
    background: enabled ? "#fff" : "#f8fafc",
    color: enabled ? "#475569" : "#cbd5e1",
    cursor: enabled ? "pointer" : "not-allowed",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  };
}
