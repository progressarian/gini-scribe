import { Check, RotateCcw } from "lucide-react";
import Ico from "../giniflow/Ico";
import StatusTag from "./StatusTag";
import TimeStamp from "./TimeStamp";
import { SEVERITIES, SIDE_EFFECT_STATES, stateIn } from "./requestStates";
import { patientName } from "./requestText";

export default function SideEffectRow({ report, saving, onDecide }) {
  const resolved = report.status === "resolved";
  return (
    <li className="mreq-row">
      <div className="mreq-row__body">
        <div className="mreq-row__head">
          <StatusTag state={stateIn(SIDE_EFFECT_STATES, report.status, "active")} />
          <StatusTag state={stateIn(SEVERITIES, report.severity, "common")} />
          <TimeStamp prefix="Reported" at={report.reported_at} />
        </div>
        <p className="mreq-title">
          {report.name}
          {report.medication_name ? <small>· {report.medication_name}</small> : null}
        </p>
        {report.patient_note ? (
          <p className="mreq-note">
            <strong>Patient note</strong>
            {report.patient_note}
          </p>
        ) : null}
      </div>
      <div className="mreq-actions">
        <button
          type="button"
          className={`mreq-btn${resolved ? "" : " mreq-btn--primary"}`}
          disabled={saving}
          aria-label={`${resolved ? "Re-open" : "Mark resolved"}: ${report.name}, ${patientName(report)}`}
          onClick={() => onDecide(report, resolved ? "active" : "resolved")}
        >
          <Ico as={resolved ? RotateCcw : Check} />
          {saving ? "Saving…" : resolved ? "Re-open" : "Mark resolved"}
        </button>
      </div>
    </li>
  );
}
