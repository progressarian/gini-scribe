import { useState } from "react";
import { DEPOSIT_MODE } from "../../../../shared/billingVocab.js";
import { useChangeRefundMode } from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise } from "../format";
import { CounterSelectField } from "./CounterSelect";
import { refundLegsText, refundModeText } from "./lineText";

const REASON_MIN = 5;

const takesReference = (mode) => mode === "card" || mode === "upi";

function currentModeOf({ due, paid, approved_mode: approved }) {
  if (due) return approved;
  const modes = new Set(paid.map((payment) => payment.mode));
  return modes.size === 1 ? paid[0].mode : "";
}

function currentText({ due, paid }) {
  return due
    ? `${fromPaise(due)} still to pay back. Choose another method to change it.`
    : `Already paid back: ${refundLegsText(paid, fromPaise)}. Choose another method to correct it.`;
}

function outcomeText({ due, paid }, mode) {
  if (!due) {
    return `Already paid back: ${refundLegsText(paid, fromPaise)}. This corrects the record to ${refundModeText(mode)}, including the collection and cash drawer totals. The amount stays the same.`;
  }
  const already = paid.length
    ? ` ${refundLegsText(paid, fromPaise)} already paid back stays as it is.`
    : "";
  if (mode === DEPOSIT_MODE) {
    return `${fromPaise(due)} is kept as the patient's deposit as soon as you save.${already}`;
  }
  return `${fromPaise(due)} still to pay back: ${refundModeText(mode)}.${already}`;
}

const payoutRefund = (payout) => ({
  due: 0,
  paid: [{ mode: payout.mode, amount: payout.amount, reference: payout.reference }],
  approved_mode: payout.mode,
  mode_choices: payout.mode_choices,
});

export default function RefundModeForm({ note, payout, bill, patientName, onSaved, onCancel }) {
  const change = useChangeRefundMode();
  const refund = payout ? payoutRefund(payout) : note.refund;
  const settled = !refund.due;
  const current = currentModeOf(refund);
  const [mode, setMode] = useState(current);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const asksReference = settled && takesReference(mode);
  const unchanged = !mode || (mode === current && !(asksReference && reference.trim()));

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await change.mutateAsync({
        creditNoteId: note.id,
        billId: bill.id,
        visitId: bill.visit_id,
        version: note.version,
        mode,
        ...(payout ? { payment_id: payout.payment_id } : {}),
        reference: asksReference ? reference.trim() || null : null,
        reason: reason.trim(),
      });
      onSaved(`Refund method on ${note.bill_no} changed to ${refundModeText(mode)}.`);
    } catch (err) {
      setError(errorOf(err, "The refund method could not be changed"));
    }
  };

  return (
    <form className="bc-head__row" onSubmit={save} aria-label={`Refund method on ${note.bill_no}`}>
      <CounterSelectField
        label="Refund method"
        value={mode}
        placeholder="Choose the method"
        options={refund.mode_choices.map((value) => ({
          value,
          label: `${refundModeText(value)}${value === current ? " (current)" : ""}`,
        }))}
        onChange={setMode}
      />
      {asksReference && (
        <label className="bc-field">
          <span className="bc-field__lbl">Reference (optional)</span>
          <input
            className="bc-field__in"
            maxLength={60}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
      )}
      <label className="bc-field">
        <span className="bc-field__lbl">Reason (required)</span>
        <input
          className="bc-field__in"
          required
          minLength={REASON_MIN}
          maxLength={300}
          placeholder="e.g. Paid back by UPI, entered as cash"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <span className="bc-head__hint">
        {patientName ? `${patientName} · ` : ""}
        {note.bill_no} · {unchanged ? currentText(refund) : outcomeText(refund, mode)}
      </span>
      <button
        type="submit"
        className="st-btn st-btn-grn"
        disabled={change.isPending || unchanged || reason.trim().length < REASON_MIN}
      >
        {change.isPending ? "Saving…" : "Save refund method"}
      </button>
      <button
        type="button"
        className="st-btn st-btn-g"
        disabled={change.isPending}
        onClick={onCancel}
      >
        Cancel
      </button>
      {error && (
        <span className="bc-err" role="alert">
          {error}
        </span>
      )}
    </form>
  );
}
