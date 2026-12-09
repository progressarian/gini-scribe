import { useId } from "react";
import { LAB_PLAN_MESSAGES, labPlanProblem, labPlanWarning } from "../../../shared/followUp.js";
import "./LabPlanField.css";

const CHOICES = [
  { value: true, label: "Yes" },
  { value: false, label: "No" },
];

export default function LabPlanField({
  value,
  onChange,
  fromDate,
  nextVisitDate,
  disabled = false,
  required = true,
}) {
  const id = useId();
  const labAtGini = value?.labAtGini ?? null;
  const labTestDate = value?.labTestDate || "";
  const problem = labPlanProblem({ labAtGini, labTestDate, fromDate });
  const shownProblem = disabled || (!required && problem === "unanswered") ? null : problem;
  const warning = labPlanWarning({ labAtGini, labTestDate, nextVisitDate });
  const message = shownProblem || warning;

  const choose = (next) => onChange({ labAtGini: next, labTestDate: next ? labTestDate : "" });

  return (
    <fieldset className={`lab-plan${shownProblem ? " is-missing" : ""}`} disabled={disabled}>
      <legend className="lab-plan-legend">
        Lab tests at Gini?
        {required && (
          <em className="lab-plan-req" aria-hidden="true">
            {" "}
            *
          </em>
        )}
        <span className="lab-plan-hint"> — so the team can book the tests before the visit</span>
      </legend>
      <div className="lab-plan-row">
        {CHOICES.map((choice) => (
          <label key={choice.label} className="lab-plan-choice">
            <input
              type="radio"
              name={`${id}-lab`}
              checked={labAtGini === choice.value}
              required={required}
              aria-describedby={message ? `${id}-msg` : undefined}
              onChange={() => choose(choice.value)}
            />
            {choice.label}
          </label>
        ))}
        {labAtGini === true && (
          <label className="lab-plan-date">
            Lab test date
            <em className="lab-plan-req" aria-hidden="true">
              {" "}
              *
            </em>
            <input
              type="date"
              className="lab-plan-input"
              required
              min={fromDate || undefined}
              value={labTestDate}
              aria-invalid={shownProblem === "dateMissing" || shownProblem === "datePast"}
              aria-describedby={message ? `${id}-msg` : undefined}
              onChange={(e) => onChange({ labAtGini: true, labTestDate: e.target.value })}
            />
          </label>
        )}
      </div>
      {message && (
        <span
          id={`${id}-msg`}
          className={shownProblem ? "lab-plan-need" : "lab-plan-warn"}
          role={shownProblem ? "note" : "alert"}
        >
          {LAB_PLAN_MESSAGES[message]}
        </span>
      )}
    </fieldset>
  );
}
