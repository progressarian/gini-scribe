import { useId, useState } from "react";
import { useUndoClear } from "../../../queries/hooks/useBillingClaims";
import BillDialogLayer from "../BillDialogLayer";
import { fromPaise, requestErrorOf } from "../format";
import useDialog from "../useDialog";
import { billsText } from "./claimText";
import TextArea from "../../ui/TextArea.jsx";
import { formatDate } from "../../../../shared/dateFormat.js";

export default function UndoClearDialog({ row, onClose, onDone }) {
  const undo = useUndoClear();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const ref = useDialog(true, onClose);
  const titleId = useId();
  const reasonId = useId();
  const settlement = row.settlement;

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const undone = await undo.mutateAsync({ id: settlement.id, reason: reason.trim() });
      onDone(
        `Undone — ${billsText(undone.bills.length)} of reference ${undone.reference} are pending again`,
      );
    } catch (err) {
      setError(requestErrorOf(err, "Could not undo the payment"));
    }
  };

  return (
    <BillDialogLayer>
      <div className="flow-dialog-backdrop" onClick={onClose} role="presentation">
        <form
          ref={ref}
          className="flow-card bill-dialog cghs-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(e) => e.stopPropagation()}
          onSubmit={submit}
        >
          <h2 id={titleId} className="bill-dialog__title">
            Undo payment {settlement.reference}?
          </h2>
          <p className="cghs-dialog__summary cghs-dialog__summary--warn">
            Every bill this payment cleared ({fromPaise(settlement.total)} received on{" "}
            {formatDate(settlement.received_on)}) goes back to Pending. Use this only for a wrong
            entry.
          </p>
          <div className="fset__field">
            <label htmlFor={reasonId}>Reason</label>
            <TextArea
              id={reasonId}
              className="jb-assign"
              rows={3}
              maxLength={1000}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          {error ? (
            <p className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="bill-dialog__actions">
            <button type="button" className="flow-btn flow-btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="flow-btn flow-btn-red"
              disabled={!reason.trim() || undo.isPending}
            >
              {undo.isPending ? "Undoing…" : "Undo payment"}
            </button>
          </div>
        </form>
      </div>
    </BillDialogLayer>
  );
}
