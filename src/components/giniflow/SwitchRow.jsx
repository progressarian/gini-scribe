import { useId } from "react";
import Ico from "./Ico";
import "./LabPlanField.css";

export default function SwitchRow({ icon, title, hint, checked, onToggle, disabled, children }) {
  const id = useId();
  return (
    <div className="lab-plan-row">
      {icon && (
        <span className="lab-plan-icon">
          <Ico as={icon} size={15} />
        </span>
      )}
      <span className="lab-plan-legend" id={id}>
        {title}
        <span className="lab-plan-hint"> {hint}</span>
      </span>
      <button
        type="button"
        role="switch"
        className="lab-plan-switch"
        aria-checked={checked}
        aria-labelledby={id}
        disabled={disabled}
        onClick={onToggle}
      >
        <span className="lab-plan-track" aria-hidden="true">
          <span className="lab-plan-knob" />
        </span>
        <span className="lab-plan-state">{checked ? "Yes" : "No"}</span>
      </button>
      {children}
    </div>
  );
}
