import { Check } from "lucide-react";
import Ico from "../Ico";

const STATE_TEXT = {
  done: "done",
  now: "current step",
  due: "pending",
  next: "not started",
  skipped: "skipped",
};

const PASSED = ["done", "due", "skipped"];

const nameOf = (step) => step.name.replace(/\s*✓$/, "");

export default function LabStepTrack({
  steps = [],
  full = false,
  bar = false,
  label = "Sample progress",
}) {
  if (!steps.length) return null;
  const current = steps.find((step) => !PASSED.includes(step.state));
  const isDue = steps.some((step) => step.state === "due");
  const position = current ? steps.indexOf(current) + 1 : steps.length;
  const passed = steps.filter((step) => PASSED.includes(step.state)).length;
  const variant = full ? " lab-track--full" : bar ? " lab-track--bar" : "";
  return (
    <div className={`lab-track${variant}`}>
      <ol className="lab-track__steps" aria-label={label}>
        {steps.map((step) => (
          <li
            key={step.name}
            className={`lab-track__step is-${step.state}`}
            title={`${nameOf(step)} — ${STATE_TEXT[step.state] || step.state}`}
          >
            <span className="lab-track__name">
              {full && step.state === "done" && <Ico as={Check} size={12} />}
              {nameOf(step)}
              <span className="lab-sr"> — {STATE_TEXT[step.state] || step.state}</span>
            </span>
          </li>
        ))}
      </ol>
      {bar && (
        <span className="lab-track__now" aria-hidden="true">
          {passed}/{steps.length}
          {current
            ? ` · ${current.state === "now" ? "now" : "next"}: ${nameOf(current)}`
            : " · all stops done"}
        </span>
      )}
      {!full && !bar && (
        <span className="lab-track__now" aria-hidden="true">
          {current ? (
            <>
              <strong>{nameOf(current)}</strong> {position} of {steps.length}
            </>
          ) : (
            <strong>{isDue ? "Report uploaded" : "All steps done"}</strong>
          )}
        </span>
      )}
    </div>
  );
}
