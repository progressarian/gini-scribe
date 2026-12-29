import { useState } from "react";
import { createPortal } from "react-dom";
import { Ban } from "lucide-react";
import useDialog from "../useDialog";
import { useVoidDeposit } from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise } from "../format";
import { when } from "../importText";
import { takenModeText } from "./lineText";
import TextArea from "../../ui/TextArea.jsx";
import "./cardConfirm.css";
import "./deposits.css";

const REASON_MIN = 5;

export default function VoidDepositDialog({ entry, patient, balance, onClose, onVoided }) {
  const voiding = useVoidDeposit();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const busy = voiding.isPending;
  const close = busy ? () => {} : onClose;
  const ref = useDialog(true, close);
  const ready = reason.trim().length >= REASON_MIN && !busy;

  const submit = async (event) => {
    event.preventDefault();
    if (!ready) return;
    setError(null);
    try {
      const done = await voiding.mutateAsync({ entryId: entry.id, reason: reason.trim() });
      onVoided(done);
    } catch (e) {
      setError(errorOf(e, "The receipt could not be voided"));
    }
  };

  return createPortal(
    <div className="gf">
      <div className="modal-back" onClick={close} role="presentation">
        <form
          ref={ref}
          className="modal-card void-deposit"
          role="dialog"
          aria-modal="true"
          aria-labelledby="void-deposit-title"
          onClick={(e) => e.stopPropagation()}
          onSubmit={submit}
        >
          <h2 id="void-deposit-title" className="modal-title">
            Void deposit receipt {entry.receipt_no}?
          </h2>
          <div className="card-confirm">
            <div className="card-confirm__who">
              <strong>{patient?.name || "—"}</strong>
              {patient?.file_no && <span>{patient.file_no}</span>}
            </div>
            <dl className="card-confirm__rows">
              <div>
                <dt>Paid by</dt>
                <dd>
                  {[takenModeText(entry.mode, entry.upi_app), entry.reference]
                    .filter(Boolean)
                    .join(" · ")}
                </dd>
              </div>
              <div>
                <dt>Taken</dt>
                <dd>
                  {when(entry.created_at)}
                  {entry.created_by_name ? ` · ${entry.created_by_name}` : ""}
                </dd>
              </div>
              <div>
                <dt>Receipt amount</dt>
                <dd>
                  <strong>{fromPaise(entry.amount)}</strong>
                </dd>
              </div>
              <div>
                <dt>Deposit balance</dt>
                <dd>
                  <strong>
                    {fromPaise(balance)} → {fromPaise(balance - entry.amount)}
                  </strong>
                </dd>
              </div>
            </dl>
            <ul className="void-choice" aria-label="When to void">
              <li>
                <strong>No money was received?</strong> Void it here. The receipt was a mistake.
              </li>
              <li>
                <strong>The patient really paid?</strong> Cancel, then use <strong>Pay back</strong>{" "}
                to return the money.
              </li>
            </ul>
            <p className="card-confirm__warn">
              This can&apos;t be undone. The receipt stays on record as voided and no longer counts
              in collections.
            </p>
          </div>
          <label className="bc-field">
            <span className="bc-field__lbl">Reason *</span>
            <TextArea
              className="bc-field__in"
              rows={2}
              maxLength={300}
              placeholder="e.g. Entered by mistake — bill already settled in cash"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
              aria-invalid={reason.length > 0 && reason.trim().length < REASON_MIN}
              aria-describedby="void-deposit-hint"
              autoFocus
            />
          </label>
          <p className="card-confirm__note" id="void-deposit-hint">
            At least {REASON_MIN} letters. It is saved with your name.
          </p>
          {error && (
            <div className="bc-err" role="alert">
              {error}
            </div>
          )}
          <div className="modal-acts">
            <button type="button" className="st-btn st-btn-g" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="st-btn st-btn-red" disabled={!ready}>
              <Ban size={15} aria-hidden="true" />
              {busy ? "Voiding…" : "Void receipt"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
