import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  FOLLOW_UP_UNITS,
  followUpDueDate,
  followUpIntervalLabel,
  intervalEndDate,
  isOffDay,
  parseFollowUpInterval,
} from "../../../shared/followUp.js";
import FollowUpCalendar, { monthOf, monthRange } from "./FollowUpCalendar.jsx";
import LabPlanField from "./LabPlanField.jsx";
import OnlineConsultField from "./OnlineConsultField.jsx";
import useDismissOnOutside from "../../hooks/useDismissOnOutside.js";
import { followUpLoadQuery, useFollowUpLoad } from "../../queries/hooks/useFollowUpLoad.js";

const COUNTS = Array.from({ length: 50 }, (_, i) => String(i + 1));

const UNIT_LABEL = { days: "Days", weeks: "Weeks", months: "Months" };

const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

const longDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const daysBetween = (from, to) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const nextDay = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

function intervalFor(from, date) {
  const days = daysBetween(from, date);
  if (days < 1) return "";
  if (days % 7 === 0 && days / 7 <= 50) return followUpIntervalLabel(days / 7, "weeks");
  return days <= 50 ? followUpIntervalLabel(days, "days") : "";
}

function dayState(count, limits) {
  const { allowedPerDay: allowed, maxPerDay: max } = limits || {};
  if (max && count >= max) return "full";
  if (allowed && count + 1 > allowed) return "over";
  return null;
}

export default function NextVisitPicker({
  fromDate,
  interval,
  date,
  disabled,
  onChange,
  required = false,
  visitId,
  smbg = false,
  onSmbgChange,
  monitoringNote = "",
  onMonitoringNoteChange,
  needsAdmission = false,
  onNeedsAdmissionChange,
  labPlan,
  onLabPlanChange,
  onlineConsult,
  onOnlineConsultChange,
}) {
  const labelId = useId();
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState(() => parseFollowUpInterval(interval));
  const [blocked, setBlocked] = useState(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const from = fromDate || todayIst();
  const today = todayIst();
  const [view, setView] = useState(() => monthOf(date || today));
  const calendarRef = useRef(null);
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);
  const firstBookable = nextDay(from > today ? from : today);

  useEffect(() => {
    const saved = parseFollowUpInterval(interval);
    if (saved.count && saved.unit) setPicked(saved);
  }, [interval]);

  useEffect(() => {
    if (date) setView(monthOf(date));
  }, [date]);

  const month = useFollowUpLoad({ ...monthRange(view), visitId, enabled: !disabled });
  const chosen = useFollowUpLoad({ from: date, to: date, visitId, enabled: !disabled && !!date });
  const limits = month.data?.limits || chosen.data?.limits;
  const offWeekdays = month.data?.offWeekdays || chosen.data?.offWeekdays || [];
  const openDates = month.data?.openDates || chosen.data?.openDates || [];

  const closeCalendar = useCallback((returnFocus) => {
    setCalendarOpen(false);
    if (returnFocus === true) triggerRef.current?.focus();
  }, []);

  useDismissOnOutside([calendarRef, popoverRef], closeCalendar, calendarOpen);

  const toggleCalendar = () => {
    if (!calendarOpen) setView(monthOf(date && date >= firstBookable ? date : firstBookable));
    setCalendarOpen((open) => !open);
  };

  const bookedOn = async (day) => {
    try {
      const load = await queryClient.fetchQuery(followUpLoadQuery({ from: day, to: day, visitId }));
      return { count: load.days[day] || 0, limits: load.limits };
    } catch {
      return { count: 0, limits: {} };
    }
  };

  const send = async (next) => {
    if (next.date) {
      const { count, limits: current } = await bookedOn(next.date);
      if (next.date !== date && dayState(count, current) === "full") {
        setBlocked({ date: next.date, count, max: current.maxPerDay });
        return;
      }
    }
    setBlocked(null);
    onChange(next);
  };

  const pick = (next) => {
    setPicked(next);
    const label = followUpIntervalLabel(next.count, next.unit);
    if (!label && !interval && !date) return;
    send({
      interval: label,
      date: label ? followUpDueDate(from, label, offWeekdays, openDates) : "",
    });
  };

  const pickDay = (day) => {
    closeCalendar(true);
    const label = intervalFor(from, day);
    setPicked(label ? parseFollowUpInterval(label) : { count: "", unit: "" });
    send({ interval: label, date: day });
  };

  const clear = () => {
    setPicked({ count: "", unit: "" });
    setBlocked(null);
    if (interval || date) onChange({ interval: "", date: "" });
  };
  const hasValue = !!(date || interval || picked.count || picked.unit);

  const end = intervalEndDate(from, interval);
  const movedOffDay = !!date && isOffDay(end, offWeekdays, openDates) && date !== end;
  const movedFrom = movedOffDay
    ? new Date(`${end}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" })
    : "";

  const missing = required && !date;
  const farOff = !!date && date > followUpDueDate(from, "3 months");
  const dateCount = date ? chosen.data?.days?.[date] : undefined;
  const overAllowed =
    !!date &&
    dateCount !== undefined &&
    !!limits?.allowedPerDay &&
    dateCount + 1 > limits.allowedPerDay;

  const hasExtras = !!(
    onLabPlanChange ||
    onOnlineConsultChange ||
    onSmbgChange ||
    onNeedsAdmissionChange
  );

  return (
    <div className={`cp-next-box${missing ? " is-missing" : ""}`}>
      <div className="nv-head">
        <span className="nv-title" id={labelId}>
          Next clinic visit
          {required && (
            <em className="cp-req" aria-hidden="true">
              {" "}
              *
            </em>
          )}
        </span>
        <output className="cp-next-date nv-date" aria-live="polite">
          {date ? longDate(date) : "Not set"}
          {movedOffDay && <em> · moved from {movedFrom}, doctor not available</em>}
          {date && dateCount !== undefined && (
            <em> · {plural(dateCount, "other follow-up")} booked</em>
          )}
        </output>
      </div>

      <div className="nv-main">
        <div className="nv-field">
          <span className="cp-lab" id={`${labelId}-after`}>
            After
          </span>
          <div className="cp-next" role="group" aria-label="Next visit after">
            <select
              className="cp-inp"
              aria-label="Number"
              disabled={disabled}
              value={picked.count}
              onChange={(e) => pick({ ...picked, count: e.target.value })}
            >
              <option value="">—</option>
              {COUNTS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <select
              className="cp-inp"
              aria-label="Days, weeks or months"
              disabled={disabled}
              value={picked.unit}
              onChange={(e) => pick({ ...picked, unit: e.target.value })}
            >
              <option value="">—</option>
              {FOLLOW_UP_UNITS.map((u) => (
                <option key={u} value={u}>
                  {UNIT_LABEL[u]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {!disabled && (
          <div className="nv-field nv-actions">
            <span className="cp-lab" aria-hidden="true">
              Or pick a day
            </span>
            <div className="cp-next-val">
              <div className="cp-next-cal" ref={calendarRef}>
                <button
                  type="button"
                  ref={triggerRef}
                  className="btn-sm cp-next-calbtn"
                  aria-expanded={calendarOpen}
                  aria-haspopup="dialog"
                  onClick={toggleCalendar}
                >
                  Follow-ups by date
                </button>
                {calendarOpen && (
                  <FollowUpCalendar
                    anchorRef={triggerRef}
                    popoverRef={popoverRef}
                    value={date || ""}
                    minDate={firstBookable}
                    today={today}
                    view={view}
                    onViewChange={setView}
                    counts={month.data?.days}
                    limits={limits}
                    offWeekdays={offWeekdays}
                    openDates={openDates}
                    loading={month.isFetching && !month.data}
                    error={month.isError}
                    onRetry={() => month.refetch()}
                    onSelect={pickDay}
                    onClose={closeCalendar}
                  />
                )}
              </div>
              {hasValue && (
                <button
                  type="button"
                  className="btn-sm"
                  aria-label="Clear the next visit"
                  onClick={clear}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {blocked && (
        <span className="cp-next-full" role="alert">
          {longDate(blocked.date)} is full ({plural(blocked.count, "follow-up")}, max {blocked.max}{" "}
          a day). Pick another date.
        </span>
      )}
      {overAllowed && (
        <span className="cp-next-over" role="alert">
          This date already has {plural(dateCount, "follow-up")} — the allowed number is{" "}
          {limits.allowedPerDay} a day. You can still book it.
        </span>
      )}
      {farOff && (
        <span className="cp-next-far" role="alert">
          ⚠ More than 3 months away — check this follow-up is intended
        </span>
      )}
      {missing && (
        <span className="cp-next-need" role="note">
          Required — set the next visit before you finalize
        </span>
      )}

      {hasExtras && (
        <div className="nv-extras">
          {onLabPlanChange && (
            <div className="nv-tile">
              <LabPlanField
                value={labPlan}
                onChange={onLabPlanChange}
                fromDate={from}
                nextVisitDate={date}
                disabled={disabled}
              />
            </div>
          )}
          {onOnlineConsultChange && (
            <div className="nv-tile">
              <OnlineConsultField
                value={onlineConsult}
                onChange={onOnlineConsultChange}
                fromDate={from}
                visitId={visitId}
                disabled={disabled}
              />
            </div>
          )}
          {onSmbgChange && (
            <div className="nv-tile">
              <span className="nv-tile-title">Next visit monitoring</span>
              <label className="cp-smbg">
                <input
                  type="checkbox"
                  checked={!!smbg}
                  disabled={disabled}
                  onChange={(e) => onSmbgChange(e.target.checked)}
                />
                SMBG <em>— self-monitoring of blood glucose</em>
              </label>
              {onMonitoringNoteChange && smbg && (
                <>
                  <label className="cp-lab" htmlFor={`${labelId}-monitoring`}>
                    Monitoring instructions <em>— optional</em>
                  </label>
                  <input
                    id={`${labelId}-monitoring`}
                    className="cp-inp"
                    maxLength={300}
                    value={monitoringNote || ""}
                    disabled={disabled}
                    placeholder="e.g. Check fasting and post-lunch sugar twice a week"
                    onChange={(e) => onMonitoringNoteChange(e.target.value)}
                  />
                </>
              )}
            </div>
          )}
          {onNeedsAdmissionChange && (
            <div className={`nv-tile${needsAdmission ? " is-alert" : ""}`}>
              <span className="nv-tile-title">Admission</span>
              <label className="cp-smbg">
                <input
                  type="checkbox"
                  checked={!!needsAdmission}
                  disabled={disabled}
                  onChange={(e) => onNeedsAdmissionChange(e.target.checked)}
                />
                Needs admission <em>— printed on the prescription for the patient</em>
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
