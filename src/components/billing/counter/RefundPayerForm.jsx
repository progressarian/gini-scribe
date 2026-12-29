import { useState } from "react";
import { useChangeRefundPayer, useRefundPayers } from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise } from "../format";
import { when } from "../importText";
import { CounterSelectField } from "./CounterSelect";
import { refundModeText } from "./lineText";

const REASON_MIN = 5;

export default function RefundPayerForm({ note, payout, bill, patientName, onSaved, onCancel }) {
  const payers = useRefundPayers(note.id);
  const change = useChangeRefundPayer();
  const [paidBy, setPaidBy] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const staff = payers.data?.staff ?? [];
  const isCurrent = (id) => id === payout.by_id;
  const chosen = staff.find((person) => String(person.id) === paidBy);
  const unchanged = !chosen || isCurrent(chosen.id);
  const paid = `${fromPaise(payout.amount)} paid back by ${refundModeText(payout.mode)} on ${when(payout.at)}`;

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await change.mutateAsync({
        creditNoteId: note.id,
        billId: bill.id,
        visitId: bill.visit_id,
        version: note.version,
        payment_id: payout.payment_id,
        paid_by: chosen.id,
        reason: reason.trim(),
      });
      onSaved(
        `${chosen.name} is now recorded as paying back ${fromPaise(payout.amount)} on ${note.bill_no}.`,
      );
    } catch (err) {
      setError(errorOf(err, "The person who paid back could not be changed"));
    }
  };

  if (payers.isError) {
    return (
      <div className="bc-head__row" role="alert">
        <span className="bc-err">The staff list could not be loaded.</span>
        <button type="button" className="st-btn st-btn-g" onClick={() => payers.refetch()}>
          Try again
        </button>
        <button type="button" className="st-btn st-btn-g" onClick={onCancel}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <form
      className="bc-head__row"
      onSubmit={save}
      aria-label={`Paid back by for ${fromPaise(payout.amount)} on ${note.bill_no}`}
    >
      <CounterSelectField
        label="Paid back by"
        value={paidBy}
        placeholder={payers.isLoading ? "Loading staff…" : "Choose the person"}
        options={staff.map((person) => ({
          value: String(person.id),
          label: `${person.name}${isCurrent(person.id) ? " (current)" : ""}`,
        }))}
        onChange={setPaidBy}
      />
      <label className="bc-field">
        <span className="bc-field__lbl">Reason (required)</span>
        <input
          className="bc-field__in"
          required
          minLength={REASON_MIN}
          maxLength={300}
          placeholder="e.g. Cash handed over by reception, entered from admin login"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <span className="bc-head__hint">
        {patientName ? `${patientName} · ` : ""}
        {note.bill_no} · {paid}, recorded under {payout.by ?? "nobody"}.{" "}
        {unchanged
          ? "Choose another person to change it."
          : `This records ${chosen.name} as the person who paid this amount back. Other payouts, the amount, method and cash drawer stay the same.`}
      </span>
      <button
        type="submit"
        className="st-btn st-btn-grn"
        disabled={change.isPending || unchanged || reason.trim().length < REASON_MIN}
      >
        {change.isPending ? "Saving…" : "Save paid back by"}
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
