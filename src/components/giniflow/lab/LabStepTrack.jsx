import { Check } from "lucide-react";
import Ico from "../Ico";

const STATE_TEXT = { done: "done", now: "current step", next: "not started" };

const nameOf = (step) => step.name.replace(/\s*✓$/, "");

export default function LabStepTrack({ steps = [], full = false }) {
  if (!steps.length) return null;
  const current = steps.find((step) => step.state !== "done");
  const position = current ? steps.indexOf(current) + 1 : steps.length;
  return (
    <div className={`lab-track${full ? " lab-track--full" : ""}`}>
      <ol className="lab-track__steps" aria-label="Sample progress">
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
      {!full && (
        <span className="lab-track__now" aria-hidden="true">
          {current ? (
            <>
              <strong>{nameOf(current)}</strong> {position} of {steps.length}
            </>
          ) : (
            <strong>All steps done</strong>
          )}
        </span>
      )}
    </div>
  );
}
