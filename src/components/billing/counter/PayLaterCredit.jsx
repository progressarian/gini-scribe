import { useId, useState } from "react";
import { HandCoins } from "lucide-react";
import { useAskCreditLimit } from "../../../queries/hooks/useBilling";
import TextArea from "../../ui/TextArea.jsx";
import RequestDialog, { RequestFacts } from "../RequestDialog";
import { errorOf, fromPaise, moneyTyped } from "../format";

const paiseOf = (typed) => Math.round(Number(typed || 0) * 100);

export const overLimit = (credit, amount) =>
  Boolean(credit) && credit.limit !== null && amount > credit.room;

function AskDialog({ bill, credit, needed, onClose }) {
  const ask = useAskCreditLimit();
  const [amount, setAmount] = useState(String(Math.ceil(needed / 100)));
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const amountId = useId();
  const reasonId = useId();
  const errorId = useId();
  const tooLow = paiseOf(amount) < needed;

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await ask.mutateAsync({
        patientId: bill.patient_id,
        bill_id: bill.id,
        amount,
        reason: reason.trim(),
      });
      onClose();
    } catch (err) {
      setError(errorOf(err, "The request could not be sent"));
    }
  };

  return (
    <RequestDialog
      title="Ask for a higher pay later limit"
      icon={HandCoins}
      error={error}
      errorId={errorId}
      submitLabel={ask.isPending ? "Sending…" : "Send to admin"}
      submitDisabled={ask.isPending || tooLow || !reason.trim()}
      onClose={onClose}
      onSubmit={submit}
    >
      <RequestFacts
        facts={[
          ["Patient", [credit.patient.name, credit.patient.file_no].filter(Boolean).join(" · ")],
          ["Credit used now", fromPaise(credit.owed)],
          ["Limit now", fromPaise(credit.limit)],
          ["Needed with this bill", fromPaise(needed)],
        ]}
      />
      <div className="fset__field">
        <label htmlFor={amountId}>New limit for this patient (₹)</label>
        <input
          id={amountId}
          className="jb-assign"
          inputMode="decimal"
          required
          value={amount}
          aria-invalid={tooLow}
          aria-describedby={`${amountId}-hint`}
          onChange={(e) => setAmount(moneyTyped(e.target.value))}
        />
        <small id={`${amountId}-hint`} className="flow-muted">
          {tooLow
            ? `Enter at least ${fromPaise(needed)} to cover this bill.`
            : "The total credit for this patient, not only this bill."}
        </small>
      </div>
      <div className="fset__field">
        <label htmlFor={reasonId}>Reason (required)</label>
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
    </RequestDialog>
  );
}

export default function PayLaterCredit({ bill, credit, amount }) {
  const [asking, setAsking] = useState(false);
  if (!credit || credit.limit === null) return null;
  const over = overLimit(credit, amount);
  const waiting = credit.request?.status === "pending" ? credit.request : null;
  const refused = credit.request?.status === "rejected" ? credit.request : null;
  return (
    <div
      className={`bc-credit${over ? " bc-credit--over" : ""}`}
      role={over ? "alert" : "status"}
      aria-label="Pay later limit"
    >
      <dl className="bc-credit__facts">
        <div>
          <dt>Credit used</dt>
          <dd>{fromPaise(credit.owed)}</dd>
        </div>
        <div>
          <dt>Pay later limit</dt>
          <dd>{fromPaise(credit.limit)}</dd>
        </div>
        <div>
          <dt>Can still take</dt>
          <dd>{fromPaise(credit.room)}</dd>
        </div>
      </dl>
      {over ? (
        <p className="bc-credit__text">
          This bill leaves {fromPaise(amount)} to pay later, {fromPaise(amount - credit.room)} over
          the limit. Take a payment or ask an admin for a higher limit.
        </p>
      ) : null}
      {over && waiting ? (
        <p className="bc-credit__text">
          Waiting for an admin: new limit of {fromPaise(waiting.credit_limit.asked)} asked for.
        </p>
      ) : null}
      {over && refused ? (
        <p className="bc-credit__text">Last request rejected: {refused.decision_note}</p>
      ) : null}
      {over && !waiting ? (
        <button type="button" className="st-btn st-btn-blu" onClick={() => setAsking(true)}>
          Ask admin for more
        </button>
      ) : null}
      {asking ? (
        <AskDialog
          bill={bill}
          credit={credit}
          needed={credit.owed + amount}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </div>
  );
}
