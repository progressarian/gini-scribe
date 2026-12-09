import { useId } from "react";
import ConfirmModal from "../ui/ConfirmModal";
import { TEST_URGENCY, monthLabel } from "../../pages/giniflow/consult/testSearch";
import "./testOrderDialog.css";

const OUTCOME = {
  today: "Goes to reception and the lab now.",
  tomorrow: "Goes to reception for tomorrow.",
  next_visit: "Goes to reception and the lab when the follow-up visit is confirmed.",
};

export const urgencyWhen = (key, nextVisitDate) => {
  const u = TEST_URGENCY.find((item) => item.key === key);
  const label = u?.label || String(key || "").replace(/_/g, " ");
  return key === "next_visit" && nextVisitDate ? `${label} · ${monthLabel(nextVisitDate)}` : label;
};

const plural = (n) => `${n} test${n === 1 ? "" : "s"}`;

export default function TestOrderDialog({
  open,
  moving = false,
  patient,
  tests = [],
  urgency,
  currentUrgency = null,
  allowToday = true,
  nextVisitDate = null,
  busy = false,
  error = null,
  onUrgency,
  onConfirm,
  onCancel,
}) {
  const name = useId();
  const options = TEST_URGENCY.filter((u) => allowToday || u.key !== "today");
  const when = urgencyWhen(urgency, nextVisitDate);
  const unchanged = moving && urgency === currentUrgency;
  const who = [patient?.name, patient?.fileNo].filter(Boolean).join(" · ");

  return (
    <ConfirmModal
      open={open}
      title={
        moving ? `Change the date for ${plural(tests.length)}` : `Order ${plural(tests.length)}`
      }
      variant="primary"
      busy={busy}
      error={error}
      confirmDisabled={!urgency || unchanged}
      confirmLabel={
        busy
          ? moving
            ? "Changing…"
            : "Ordering…"
          : moving
            ? `Move to ${when}`
            : `Order for ${when}`
      }
      cancelLabel="Back"
      onConfirm={onConfirm}
      onCancel={() => {
        if (!busy) onCancel();
      }}
      message={
        <div className="tod">
          {who && (
            <p className="tod-patient">
              Patient <strong>{who}</strong>
            </p>
          )}
          <ul className="tod-tests" aria-label="Tests">
            {tests.map((test) => (
              <li key={test}>{test}</li>
            ))}
          </ul>
          <fieldset className="tod-when" disabled={busy}>
            <legend>When are these needed?</legend>
            {options.map((u) => {
              const current = moving && u.key === currentUrgency;
              return (
                <label key={u.key} className={`tod-opt${urgency === u.key ? " is-on" : ""}`}>
                  <input
                    type="radio"
                    name={name}
                    value={u.key}
                    checked={urgency === u.key}
                    disabled={current}
                    onChange={() => onUrgency(u.key)}
                  />
                  <span className="tod-opt-label">
                    {urgencyWhen(u.key, nextVisitDate)}
                    {current && " — current"}
                  </span>
                  <em>{u.sub}</em>
                </label>
              );
            })}
          </fieldset>
          {urgency && !unchanged && (
            <p className="tod-outcome" role="status">
              {OUTCOME[urgency]}
              {moving && " The old order is cancelled and a new one is made with the same tests."}
            </p>
          )}
        </div>
      }
    />
  );
}
