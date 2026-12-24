import { FlaskConical } from "lucide-react";
import SwitchRow from "./SwitchRow";
import { useId } from "react";
import DatePicker from "../DatePicker.jsx";
import {
  LAB_CLOSED_WEEKDAYS,
  LAB_PLAN_MESSAGES,
  defaultLabDate,
  labPlanProblem,
  labPlanWarning,
} from "../../../shared/followUp.js";

export default function LabPlanField({
  value,
  onChange,
  fromDate,
  nextVisitDate,
  disabled = false,
}) {
  const id = useId();
  const on = value?.labAtGini === true;
  const labTestDate = value?.labTestDate || "";
  const problem = disabled ? null : labPlanProblem({ labAtGini: on, labTestDate, fromDate });
  const warning = labPlanWarning({ labAtGini: on, labTestDate, nextVisitDate });
  const message = problem || warning;
  const messageId = message ? `${id}-msg` : undefined;

  const toggle = () =>
    onChange(
      on
        ? { labAtGini: false, labTestDate: "" }
        : { labAtGini: true, labTestDate: labTestDate || defaultLabDate(nextVisitDate, fromDate) },
    );

  return (
    <div className={`lab-plan${problem ? " is-missing" : ""}`}>
      <SwitchRow
        icon={FlaskConical}
        title="Lab tests at Gini"
        hint="so the team can book them before the visit"
        checked={on}
        onToggle={toggle}
        disabled={disabled}
      >
        {on && (
          <div className="lab-plan-date">
            <label htmlFor={`${id}-date`}>
              Lab test date
              <em className="lab-plan-req" aria-hidden="true">
                {" "}
                *
              </em>
            </label>
            <DatePicker
              id={`${id}-date`}
              value={labTestDate}
              minDate={fromDate || undefined}
              closedWeekdays={LAB_CLOSED_WEEKDAYS}
              disabled={disabled}
              clearable={false}
              placeholder="Choose a date"
              aria-invalid={problem === "dateMissing" || problem === "datePast"}
              aria-describedby={messageId}
              onChange={(date) => onChange({ labAtGini: true, labTestDate: date || "" })}
            />
          </div>
        )}
      </SwitchRow>
      {message && (
        <span
          id={messageId}
          className={problem ? "lab-plan-need" : "lab-plan-warn"}
          role={problem ? "note" : "alert"}
        >
          {LAB_PLAN_MESSAGES[message]}
        </span>
      )}
    </div>
  );
}
