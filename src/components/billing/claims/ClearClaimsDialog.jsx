import { useId, useState } from "react";
import { CLAIM_BILLS_AT_ONCE } from "../../../../shared/claimsRegister";
import { useClearClaims } from "../../../queries/hooks/useBillingClaims";
import BillDialogLayer from "../BillDialogLayer";
import { fromPaise, moneyTyped, requestErrorOf } from "../format";
import useDialog from "../useDialog";
import { billsText, indiaToday, paiseOf, rupeeText } from "./claimText";
import TextArea from "../../ui/TextArea.jsx";
import DatePicker from "../../DatePicker.jsx";

export default function ClearClaimsDialog({ bills, onClose, onDone }) {
  const clear = useClearClaims();
  const selected = bills.reduce((sum, bill) => sum + bill.claim, 0);
  const payers = [...new Set(bills.map((bill) => bill.payer_name))];
  const tooMany = bills.length > CLAIM_BILLS_AT_ONCE;
  const [receivedOn, setReceivedOn] = useState(indiaToday());
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState(rupeeText(selected));
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const ref = useDialog(true, onClose);
  const titleId = useId();
  const id = useId();

  const received = paiseOf(amount);
  const difference = received === null ? null : received - selected;
  const ready =
    !tooMany &&
    payers.length === 1 &&
    difference === 0 &&
    reference.trim() !== "" &&
    receivedOn !== "" &&
    !clear.isPending;

  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setError("");
    try {
      const saved = await clear.mutateAsync({
        bill_ids: bills.map((bill) => bill.bill_id),
        received_on: receivedOn,
        reference: reference.trim(),
        amount,
        note: note.trim() || null,
      });
      onDone(`Cleared ${billsText(saved.bills.length)} — reference ${saved.reference}`);
    } catch (err) {
      setError(requestErrorOf(err, "Could not clear the bills"));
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
            {bills.length === 1 ? `Mark bill ${bills[0].bill_no} cleared` : "Clear selected bills"}
          </h2>
          <p className="cghs-dialog__summary">
            {billsText(bills.length)} · {fromPaise(selected)} claimed from{" "}
            {payers.length === 1 ? payers[0] : "more than one payer"}.
          </p>
          <ul className="cghs-dialog__bills" aria-label="Bills in this payment">
            {bills.map((bill) => (
              <li key={bill.bill_id}>
                <span>
                  <strong>{bill.patient_name}</strong>
                  <span className="cghs-dialog__meta">
                    {[bill.uhid, bill.bill_no].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="cghs-dialog__amount">{fromPaise(bill.claim)}</span>
              </li>
            ))}
          </ul>
          {payers.length > 1 ? (
            <p className="bill-dialog__error" role="alert">
              These bills are claimed from different payers ({payers.join(", ")}) — clear each
              payer's bills separately.
            </p>
          ) : null}
          {tooMany ? (
            <p className="bill-dialog__error" role="alert">
              One payment can clear at most {CLAIM_BILLS_AT_ONCE} bills — narrow the filters and
              clear this payment in parts, each part under the same reference.
            </p>
          ) : null}
          <div className="bill-form">
            <div className="fset__field">
              <label htmlFor={`${id}-on`}>Date received</label>
              <DatePicker
                id={`${id}-on`}
                className="jb-assign"
                maxDate={indiaToday()}
                required
                value={receivedOn}
                onChange={setReceivedOn}
                yearNav
              />
            </div>
            <div className="fset__field">
              <label htmlFor={`${id}-ref`}>Reference (UTR)</label>
              <input
                id={`${id}-ref`}
                className="jb-assign"
                maxLength={60}
                required
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
            <div className="fset__field">
              <label htmlFor={`${id}-amt`}>Amount received (₹)</label>
              <input
                id={`${id}-amt`}
                className="jb-assign"
                inputMode="decimal"
                required
                value={amount}
                onChange={(e) => setAmount(moneyTyped(e.target.value))}
              />
            </div>
            <div className="fset__field">
              <label htmlFor={`${id}-note`}>Note</label>
              <TextArea
                id={`${id}-note`}
                className="jb-assign"
                rows={2}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          <p
            className={`cghs-difference${difference === 0 ? " cghs-difference--ok" : ""}`}
            aria-live="polite"
          >
            {difference === null
              ? "Enter the amount received."
              : difference === 0
                ? "The amount matches the selected claims."
                : `Difference ${fromPaise(Math.abs(difference))} ${difference > 0 ? "more" : "less"} than claimed — CGHS pays each claim in full, so check the amount and the bills chosen.`}
          </p>
          {error ? (
            <p className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="bill-dialog__actions">
            <button type="button" className="flow-btn flow-btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="flow-btn flow-btn-primary" disabled={!ready}>
              {clear.isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </div>
    </BillDialogLayer>
  );
}
