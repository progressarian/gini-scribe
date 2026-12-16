import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, X } from "lucide-react";
import FollowUpCalendar, { monthOf, monthRange } from "../giniflow/FollowUpCalendar.jsx";
import useDismissOnOutside from "../../hooks/useDismissOnOutside.js";
import { followUpLoadQuery, useFollowUpLoad } from "../../queries/hooks/useFollowUpLoad.js";
import { toast } from "../../stores/uiStore";
import "./PreferredDateCell.css";

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const shortDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function PreferredDateCell({
  value,
  patientId,
  doctor,
  mode,
  disabled,
  title,
  onChange,
  label = "Preferred date",
}) {
  const queryClient = useQueryClient();
  const today = todayIst();
  const day = value ? String(value).slice(0, 10) : "";
  const startMonth = () => monthOf(day && day >= today ? day : today);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(startMonth);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);

  const online = mode === "online";
  const noun = online ? "online follow-up" : "follow-up";
  const month = useFollowUpLoad({ ...monthRange(view), patientId, doctor, mode, enabled: open });

  const close = useCallback((returnFocus) => {
    setOpen(false);
    if (returnFocus === true) triggerRef.current?.focus();
  }, []);

  useDismissOnOutside([wrapRef, popoverRef], close, open);

  const toggle = () => {
    if (!open) setView(startMonth());
    setOpen((v) => !v);
  };

  const bookedOn = async (iso) => {
    try {
      const load = await queryClient.fetchQuery(
        followUpLoadQuery({ from: iso, to: iso, patientId, doctor, mode }),
      );
      return { count: load.days?.[iso] || 0, limits: load.limits || {} };
    } catch {
      return { count: 0, limits: {} };
    }
  };

  const pick = async (iso) => {
    close(true);
    if (iso === day) return;
    const { count, limits } = await bookedOn(iso);
    if (limits.maxPerDay && count >= limits.maxPerDay) {
      toast(
        `${shortDate(iso)} is full — ${plural(count, noun)} booked (max ${limits.maxPerDay} a day). Pick another date.`,
        "error",
        8000,
      );
      return;
    }
    if (limits.allowedPerDay && count + 1 > limits.allowedPerDay) {
      toast(
        `${shortDate(iso)} already has ${plural(count, noun)} — the allowed number is ${limits.allowedPerDay} a day. You can still book it.`,
        "warn",
        8000,
      );
    }
    onChange(iso);
  };

  const clear = () => {
    close(true);
    onChange("");
  };

  return (
    <div className="pref-date" ref={wrapRef}>
      <button
        type="button"
        ref={triggerRef}
        className={`pref-date__btn${day ? "" : " is-empty"}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${day ? shortDate(day) : "not set"}. Show ${noun}s booked per date`}
        disabled={disabled}
        title={title}
        onClick={toggle}
      >
        <CalendarDays size={13} aria-hidden="true" />
        <span>{day ? shortDate(day) : "—"}</span>
      </button>
      {day && !disabled && (
        <button
          type="button"
          className="pref-date__clear"
          aria-label={`Clear ${label.toLowerCase()}`}
          title="Clear"
          onClick={clear}
        >
          <X size={12} aria-hidden="true" />
        </button>
      )}
      {open && (
        <FollowUpCalendar
          mode={mode}
          anchorRef={triggerRef}
          popoverRef={popoverRef}
          value={day}
          minDate={today}
          today={today}
          view={view}
          onViewChange={setView}
          counts={month.data?.days}
          limits={month.data?.limits}
          offWeekdays={month.data?.offWeekdays}
          openDates={month.data?.openDates}
          loading={month.isFetching && !month.data}
          error={month.isError}
          onRetry={() => month.refetch()}
          onSelect={pick}
          onClose={close}
          onClear={day ? clear : undefined}
        />
      )}
    </div>
  );
}
