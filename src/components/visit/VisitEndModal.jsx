import { CircleCheck } from "lucide-react";
import Ico from "../giniflow/Ico";
import { memo, useState } from "react";
import DatePicker from "../DatePicker.jsx";

const VisitEndModal = memo(function VisitEndModal({ patient, summary, onClose, onConfirm }) {
  const [nextVisit, setNextVisit] = useState("");
  return (
    <div className="mo open" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mbox" style={{ width: 430 }}>
        <div className="mttl">
          <Ico as={CircleCheck} size={14} /> Complete &amp; Save Visit #{summary.totalVisits}
        </div>
        <div style={{ fontSize: 13, color: "var(--t2)", marginBottom: 14, lineHeight: 1.6 }}>
          Finalise Visit #{summary.totalVisits} for <strong>{patient.name}</strong>.
        </div>
        <div style={{ background: "var(--bg)", borderRadius: 8, padding: 12, marginBottom: 12 }}>
          <div className="mf" style={{ marginBottom: 10 }}>
            <label className="ml">Visit classification</label>
            <select className="ms">
              <option>Improving — Continuous Care</option>
              <option>Stable — Routine follow-up</option>
              <option>Worsening — Needs attention</option>
            </select>
          </div>
          <div className="mf" style={{ marginBottom: 0 }}>
            <label className="ml">Next Visit Date</label>
            <DatePicker
              value={nextVisit}
              onChange={setNextVisit}
              className="mi"
              style={{ height: 36 }}
              ariaLabel="Next Visit Date"
              yearNav
            />
          </div>
        </div>
        <div className="macts">
          <button className="btn" onClick={onClose}>
            Back
          </button>
          <button className="btn-p" onClick={onConfirm}>
            Save &amp; Complete
          </button>
        </div>
      </div>
    </div>
  );
});

export default VisitEndModal;
