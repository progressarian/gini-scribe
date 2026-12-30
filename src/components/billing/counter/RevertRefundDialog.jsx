import { useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, RotateCcw } from "lucide-react";
import useDialog from "../useDialog";
import { useRevertRefund } from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise } from "../format";
import { refundLegsText } from "./lineText";
import Checkbox from "../../ui/Checkbox.jsx";
import TextArea from "../../ui/TextArea.jsx";
import "./revertRefund.css";

const REASON_MIN = 5;

const paidBackText = (note) => {
  const { refunded } = note.totals;
  if (!refunded) return "Nothing yet";
  const legs = refundLegsText(note.refund.paid, fromPaise);
  if (!legs) return fromPaise(refunded);
  return note.refund.paid.length === 1 ? legs : `${fromPaise(refunded)} (${legs})`;
};

export default function RevertRefundDialog({ note, bill, patientName, onClose, onReverted }) {
  const revert = useRevertRefund();
  const [reason, setReason] = useState("");
  const [moneyHeld, setMoneyHeld] = useState(false);
  const [error, setError] = useState(null);
  const isDiscount = note.credit_kind === "discount";
  const kind = isDiscount ? "discount" : "refund";
  const busy = revert.isPending;
  const close = busy ? () => {} : onClose;
  const ref = useDialog(true, close);
  const paidBack = note.totals.refunded;
  const reasonShort = reason.length > 0 && reason.trim().length < REASON_MIN;
  const ready = reason.trim().length >= REASON_MIN && (!paidBack || moneyHeld) && !busy;

  const submit = async (event) => {
    event.preventDefault();
    if (!ready) return;
    setError(null);
    try {
      await revert.mutateAsync({
        creditNoteId: note.id,
        billId: bill.id,
        visitId: bill.visit_id,
        version: note.version,
        reason: reason.trim(),
        money_held: moneyHeld,
      });
      onReverted(
        isDiscount
          ? `Discount ${note.bill_no} reverted. ${fromPaise(note.totals.payable)} is back on ${bill.bill_no}.`
          : `Refund ${note.bill_no} reverted. The items are back on ${bill.bill_no}.`,
      );
    } catch (e) {
      setError(errorOf(e, `The ${kind} could not be reverted`));
    }
  };

  return createPortal(
    <div className="gf">
      <div className="modal-back" onClick={close} role="presentation">
        <form
          ref={ref}
          className="modal-card bc-revert"
          role="dialog"
          aria-modal="true"
          aria-labelledby="revert-refund-title"
          aria-describedby="revert-refund-effects"
          onClick={(e) => e.stopPropagation()}
          onSubmit={submit}
        >
          <header className="bc-revert__head">
            <span className="bc-revert__icon" aria-hidden="true">
              <RotateCcw size={18} />
            </span>
            <div>
              <h2 id="revert-refund-title" className="bc-revert__title">
                Revert {kind} {note.bill_no}?
              </h2>
              <p className="bc-revert__patient">{patientName || "—"}</p>
            </div>
          </header>
          <div className="bc-revert__body">
            <dl className="bc-revert__facts">
              <div>
                <dt>Bill</dt>
                <dd>{bill.bill_no}</dd>
              </div>
              <div>
                <dt>Items</dt>
                <dd>{note.lines.map((line) => line.bill_name).join(", ")}</dd>
              </div>
              <div>
                <dt>Paid back</dt>
                <dd>{paidBackText(note)}</dd>
              </div>
              <div className="bc-revert__total">
                <dt>{isDiscount ? "Discount to cancel" : "Credit to cancel"}</dt>
                <dd>{fromPaise(note.totals.payable)}</dd>
              </div>
            </dl>
            <section id="revert-refund-effects" className="bc-revert__effects">
              <h3>What happens</h3>
              <ul>
                <li>
                  {isDiscount
                    ? `The credit note is cancelled and ${fromPaise(note.totals.payable)} goes back on the bill. Anything not already paid is due from the patient again.`
                    : "The items go back on the bill and the credit note is cancelled."}
                </li>
                {paidBack > 0 && <li>Collection and cash drawer totals are corrected.</li>}
                {!isDiscount && (
                  <li>
                    A test cancelled at its station stays cancelled. Order it again there if it is
                    needed.
                  </li>
                )}
              </ul>
              <p>This stays on record and can&apos;t be undone.</p>
            </section>
            {paidBack > 0 && (
              <label className="bc-revert__confirm">
                <Checkbox
                  checked={moneyHeld}
                  disabled={busy}
                  onChange={(checked) => {
                    setMoneyHeld(checked);
                    setError(null);
                  }}
                />
                <span>
                  <strong>The hospital has this {fromPaise(paidBack)}</strong>
                  <small>It was never handed over, or the patient has returned it.</small>
                </span>
              </label>
            )}
            <div className="bc-field">
              <label className="bc-field__lbl" htmlFor="revert-refund-reason">
                Reason (required)
              </label>
              <TextArea
                id="revert-refund-reason"
                className="bc-field__in"
                rows={2}
                maxLength={300}
                placeholder={`e.g. ${isDiscount ? "Discount given" : "Refund created"} by mistake`}
                value={reason}
                disabled={busy}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(null);
                }}
                aria-invalid={reasonShort}
                aria-describedby="revert-refund-reason-hint"
              />
              <small
                id="revert-refund-reason-hint"
                className={`bc-revert__hint${reasonShort ? " is-short" : ""}`}
              >
                Write at least {REASON_MIN} characters.
              </small>
            </div>
            {error && (
              <div className="bc-revert__error" role="alert">
                {error}
              </div>
            )}
          </div>
          <footer className="modal-acts bc-revert__foot">
            <button type="button" className="st-btn st-btn-g" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="st-btn st-btn-red" disabled={!ready}>
              {busy && <LoaderCircle className="bc-revert__spin" size={15} aria-hidden="true" />}
              {busy ? "Reverting…" : `Revert ${kind}`}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
