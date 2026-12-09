import { useEffect, useState } from "react";
import api from "../../../services/api.js";
import ConfirmModal from "../../ui/ConfirmModal.jsx";
import Dropdown from "../../ui/Dropdown.jsx";
import DatePicker from "../../DatePicker.jsx";
import { errorText } from "../import/importText.js";
import { dayText } from "../progress/progressText.js";
import { countDays } from "./dayOffText.js";

const EMPTY = { user_id: "", from: "", to: "", half_day: false, note: "", kind: "leave" };

const STAFF_KINDS = [
  { value: "leave", label: "Leave (needs approval)" },
  { value: "emergency", label: "Emergency leave (counts now)" },
  { value: "activity", label: "Activity, no doctor visits (counts now)" },
];

const ADMIN_KINDS = [
  { value: "leave", label: "Leave" },
  { value: "activity", label: "Activity, no doctor visits" },
];

const KIND_HINT = {
  leave: "Your admin approves the request. Until then it does not count as leave.",
  emergency: "Counts straight away. Your admin sees it marked as emergency leave.",
  activity:
    "For days you work but cannot visit doctors, like a meeting, training or camp. Counts straight away and your admin can see it.",
};

const SUNDAY = [0];

const kindOf = (row) =>
  row.category === "activity" ? "activity" : row.emergency ? "emergency" : "leave";

const fromRow = (row) => ({
  user_id: row.user_id,
  from: row.from_day,
  to: row.to_day,
  half_day: row.portion === "half",
  note: row.note ?? "",
  kind: kindOf(row),
});

export default function DayOffDialog({
  open,
  isAdmin,
  staff,
  limits,
  emergencyLimits,
  activityLimits,
  editing,
  onClose,
  onSaved,
}) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    if (!open) return;
    setForm(editing ? fromRow(editing) : EMPTY);
    setErrors({});
    setErr(null);
  }, [open, editing]);

  const activity = form.kind === "activity";
  const range =
    isAdmin || editing
      ? limits
      : form.kind === "emergency"
        ? (emergencyLimits ?? limits)
        : activity
          ? (activityLimits ?? limits)
          : limits;

  const change = (key, value) => {
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (key === "from" && value && (!f.to || f.to < value)) next.to = value;
      if ((key === "from" || key === "to") && next.from !== next.to) next.half_day = false;
      return next;
    });
    setErrors((x) =>
      key === "kind"
        ? {}
        : { ...x, [key]: undefined, ...(key === "from" ? { to: undefined } : {}) },
    );
  };

  const to = form.to || form.from;
  const count = form.from && to >= form.from ? countDays(form.from, to) : null;
  const single = form.from && to === form.from;

  const check = () => {
    const next = {};
    if (isAdmin && !editing && !form.user_id) {
      next.user_id = activity ? "Choose who has the activity." : "Choose who is on leave.";
    }
    if (!form.from) next.from = "Choose the first day.";
    else if (form.from < range.from || form.from > range.to) {
      next.from = `Choose a date from ${dayText(range.from)} to ${dayText(range.to)}.`;
    }
    if (form.from && to < form.from) next.to = "The last day must be on or after the first day.";
    else if (to && to > range.to) next.to = `Choose a date up to ${dayText(range.to)}.`;
    else if (count && count.span > 31) next.to = "Choose 31 days or fewer at a time.";
    if (!next.from && !next.to && count && count.working === 0) {
      next.from = "Pick at least one day that is not a Sunday.";
    }
    if (activity && !form.note.trim()) {
      next.note = "Write what the activity is, like Training at head office.";
    } else if (form.note.trim().length > 200) next.note = "Keep it under 200 letters.";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const save = async () => {
    if (!check()) return;
    setBusy(true);
    setErr(null);
    try {
      const body = {
        from: form.from,
        to,
        half_day: single && form.half_day,
        note: form.note.trim(),
      };
      const { data } = editing
        ? await api.post(`/api/crm/leave/${editing.request_id}/edit`, body)
        : await api.post("/api/crm/leave", {
            ...body,
            user_id: isAdmin ? form.user_id : undefined,
            category: activity ? "activity" : "leave",
            emergency: !isAdmin && form.kind === "emergency",
          });
      onSaved({ ...data, edited: Boolean(editing) });
    } catch (e) {
      if (e?.response?.data?.fields) setErrors(e.response.data.fields);
      setErr(errorText(e, activity ? "Unable to save the activity." : "Unable to save the leave."));
    } finally {
      setBusy(false);
    }
  };

  const fieldErr = (key) =>
    errors[key] && (
      <span className="dfm__err" id={`off-${key}-err`}>
        {errors[key]}
      </span>
    );
  const invalid = (key) => ({
    "aria-invalid": Boolean(errors[key]),
    "aria-describedby": errors[key] ? `off-${key}-err` : undefined,
  });
  const fieldClass = (key) => `dfm__field ${errors[key] ? "dfm__field--err" : ""}`;

  const summary = !count
    ? null
    : single && form.half_day
      ? "Half day"
      : `${count.working} working day${count.working === 1 ? "" : "s"}${
          count.sundays ? ` · ${count.sundays} Sunday${count.sundays === 1 ? "" : "s"} skipped` : ""
        }`;

  const noun = activity ? "activity" : "leave";
  const title = editing
    ? `Change ${editing.full_name}'s ${noun}`
    : isAdmin
      ? activity
        ? "Add activity"
        : "Add leave"
      : { leave: "Request leave", emergency: "Add emergency leave", activity: "Add activity" }[
          form.kind
        ];
  const action = editing
    ? "Save changes"
    : isAdmin
      ? activity
        ? "Add activity"
        : "Add leave"
      : { leave: "Send request", emergency: "Add emergency leave", activity: "Add activity" }[
          form.kind
        ];
  const hint = editing
    ? `The status stays ${editing.status === "pending" ? "waiting for approval" : "approved"}. The change is recorded with your name.`
    : isAdmin
      ? `${activity ? "An activity" : "Leave"} you add is approved straight away.`
      : KIND_HINT[form.kind];

  return (
    <ConfirmModal
      open={open}
      variant="primary"
      title={title}
      cancelLabel="Cancel"
      confirmLabel={busy ? "Saving…" : action}
      onCancel={onClose}
      onConfirm={save}
      busy={busy}
      error={err}
      message={
        <div className="dfm__dialog">
          {editing ? (
            <p className="dfm__hint">
              <strong>{editing.full_name}</strong> ·{" "}
              {activity ? "Activity" : form.kind === "emergency" ? "Emergency leave" : "Leave"}
            </p>
          ) : (
            <div className="dfm__field crm-dd">
              <label className="dfm__label" id="off-kind-label" htmlFor="off-kind">
                Type
              </label>
              <Dropdown
                id="off-kind"
                value={form.kind}
                options={isAdmin ? ADMIN_KINDS : STAFF_KINDS}
                onChange={(v) => change("kind", v)}
              />
            </div>
          )}
          {hint && <p className="dfm__hint">{hint}</p>}
          {isAdmin && !editing && (
            <div className={`${fieldClass("user_id")} crm-dd`}>
              <label className="dfm__label" id="off-user-label" htmlFor="off-user">
                Who
              </label>
              <Dropdown
                id="off-user"
                value={form.user_id}
                placeholder="Choose a person"
                options={staff.map((s) => ({ value: s.id, label: s.full_name }))}
                onChange={(v) => change("user_id", v)}
                {...invalid("user_id")}
              />
              {fieldErr("user_id")}
            </div>
          )}
          <div className="tsk__pair">
            <div className={fieldClass("from")}>
              <label className="dfm__label" htmlFor="off-from">
                First day
              </label>
              <DatePicker
                id="off-from"
                value={form.from}
                minDate={range.from}
                maxDate={range.to}
                closedWeekdays={SUNDAY}
                clearable={false}
                placeholder="Choose a date"
                onChange={(v) => change("from", v)}
                {...invalid("from")}
              />
              {fieldErr("from")}
            </div>
            <div className={fieldClass("to")}>
              <label className="dfm__label" htmlFor="off-to">
                Last day
              </label>
              <DatePicker
                id="off-to"
                value={form.to}
                minDate={form.from || range.from}
                maxDate={range.to}
                closedWeekdays={SUNDAY}
                clearable={false}
                placeholder="Same as first day"
                onChange={(v) => change("to", v)}
                {...invalid("to")}
              />
              {fieldErr("to")}
            </div>
          </div>
          <label className="rep__check dfm__check">
            <input
              type="checkbox"
              checked={form.half_day}
              disabled={!single}
              onChange={(e) => change("half_day", e.target.checked)}
            />
            Half day {single ? "" : "(only for a single date)"}
          </label>
          {fieldErr("half_day")}
          <div className={fieldClass("note")}>
            <label className="dfm__label" htmlFor="off-note">
              {activity ? "What is the activity" : "Reason (optional)"}
              {activity && <span aria-hidden="true"> *</span>}
            </label>
            <textarea
              id="off-note"
              className="rep__notes"
              rows={2}
              maxLength={200}
              required={activity}
              value={form.note}
              placeholder={activity ? "Training at head office" : "Family function"}
              onChange={(e) => change("note", e.target.value)}
              {...invalid("note")}
            />
            {fieldErr("note")}
          </div>
          {summary && (
            <p className="dfm__hint" role="status">
              {summary}
            </p>
          )}
        </div>
      }
    />
  );
}
