import { useId } from "react";
import { SEVERITY_UI } from "../../../shared/giniflowInteractions.js";
import "./interactionWarning.css";

export default function InteractionWarning({ patient, interactions, actionLabel, onReason }) {
  const reasonId = useId();
  return (
    <div className="iw">
      <p className="iw-patient">
        <strong>{patient.name}</strong>
        {patient.fileNo ? ` · ${patient.fileNo}` : ""}
      </p>
      <ul className="iw-list">
        {interactions.map((finding) => {
          const ui = SEVERITY_UI[finding.severity] || SEVERITY_UI.severe;
          return (
            <li key={finding.key} className="iw-item">
              <span className="iw-sev">
                {ui.icon} {ui.label}
              </span>
              <span className="iw-meds">{finding.medicines.join(" + ")}</span>
              <span className="iw-note">{finding.note}</span>
            </li>
          );
        })}
      </ul>
      <p className="iw-hint">
        If this combination is intended, {actionLabel.toLowerCase()} anyway. It is recorded as
        prescribed deliberately, with your name and the reason below.
      </p>
      <label className="iw-label" htmlFor={reasonId}>
        Reason (optional)
      </label>
      <input
        id={reasonId}
        className="iw-input"
        maxLength={300}
        placeholder="e.g. heart failure — potassium check in 1 week"
        onChange={(e) => onReason(e.target.value)}
      />
    </div>
  );
}
