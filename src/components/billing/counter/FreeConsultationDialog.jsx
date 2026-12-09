import { useEffect, useId, useState } from "react";
import useDialog from "../useDialog";
import BillDialogLayer from "../BillDialogLayer";
import "../../../styles/flow.css";
import "../../../pages/billing/billing.css";
import "../../../pages/billing/billingUi.css";
import "../../giniflow/cancelRequests.css";
import "./freeConsultation.css";

const OTHER = "other";

const REASONS = ["Follow-up within 3 days", "Doctor's relative", "Hospital staff or staff family"];

export default function FreeConsultationDialog({ name, ...props }) {
  return name ? <FreeDialog key={name} name={name} {...props} /> : null;
}

function FreeDialog({ name, busy, error, onConfirm, onCancel }) {
  const [choice, setChoice] = useState(REASONS[0]);
  const [other, setOther] = useState("");
  const ref = useDialog(true, () => !busy && onCancel());
  const titleId = useId();
  const otherId = useId();
  const errorId = useId();

  useEffect(() => {
    if (choice === OTHER) document.getElementById(otherId)?.focus();
  }, [choice, otherId]);

  const reason = choice === OTHER ? other.trim() : choice;

  return (
    <BillDialogLayer>
      <div className="flow-dialog-backdrop" onClick={() => !busy && onCancel()} role="presentation">
        <form
          ref={ref}
          className="flow-card bill-dialog free-dlg"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={error ? errorId : undefined}
          onClick={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            if (reason && !busy) onConfirm(reason);
          }}
          noValidate
        >
          <h2 id={titleId} className="bill-dialog__title">
            Add this consultation free?
          </h2>

          <div className="free-dlg__item">
            <span className="free-dlg__name">{name}</span>
            <span className="free-dlg__price">₹0</span>
          </div>
          <p className="free-dlg__note">The reason is saved on the bill and in the audit log.</p>

          <fieldset className="free-dlg__reasons" disabled={busy}>
            <legend>Why is it free?</legend>
            {[...REASONS, OTHER].map((option) => (
              <label key={option} className="free-dlg__choice">
                <input
                  type="radio"
                  name="free-consultation-reason"
                  value={option}
                  checked={choice === option}
                  onChange={() => setChoice(option)}
                />
                {option === OTHER ? "Other reason" : option}
              </label>
            ))}
          </fieldset>

          {choice === OTHER ? (
            <div className="fset__field free-dlg__other">
              <label htmlFor={otherId}>
                Describe the reason<span aria-hidden="true"> *</span>
              </label>
              <textarea
                id={otherId}
                className="jb-assign"
                rows={2}
                maxLength={200}
                required
                disabled={busy}
                value={other}
                placeholder="e.g. Camp patient"
                onChange={(e) => setOther(e.target.value)}
              />
            </div>
          ) : null}

          {error ? (
            <p id={errorId} className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="bill-dialog__actions">
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              disabled={busy}
              onClick={onCancel}
            >
              Cancel
            </button>
            <button type="submit" className="flow-btn flow-btn-primary" disabled={!reason || busy}>
              {busy ? "Adding…" : "Add free"}
            </button>
          </div>
        </form>
      </div>
    </BillDialogLayer>
  );
}
