import { useState } from "react";
import { useCorrectPaymentMode } from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise } from "../format";
import {
  DEFAULT_UPI_APP,
  DEPOSIT_MODE,
  HEALTHRAY_MODE,
  PAY_LATER_RECEIVED_LABEL,
} from "../../../../shared/billingVocab";
import { needsUpiApp, paymentModeText, takenModeText } from "./lineText";
import PaidModeFields, { PAID_MODES, paidModeBody, paidModeProblem } from "./PaidModeFields";

const isHealthray = (payment) => payment.mode === HEALTHRAY_MODE;

const currentMode = (payment) => (isHealthray(payment) ? payment.paid_via : payment.mode);

const modeText = (payment) =>
  [
    isHealthray(payment)
      ? paymentModeText(payment.mode)
      : takenModeText(payment.mode, payment.upi_app),
    isHealthray(payment) && payment.paid_via && takenModeText(payment.paid_via, payment.upi_app),
    payment.reference,
  ]
    .filter(Boolean)
    .join(" · ");

const tookLater = (bill, payment) =>
  Boolean(bill.pay_later && bill.finalised_at) &&
  payment.mode !== DEPOSIT_MODE &&
  new Date(payment.received_at) > new Date(bill.finalised_at);

const timeOf = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

function CorrectForm({ bill, payment, onDone, onCancel }) {
  const correct = useCorrectPaymentMode();
  const healthray = isHealthray(payment);
  const [paid, setPaid] = useState(() => {
    const first = PAID_MODES.find((m) => m !== currentMode(payment)) || "cash";
    return { mode: first, upiApp: needsUpiApp(first) ? DEFAULT_UPI_APP : "", reference: "" };
  });
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const { mode, upiApp } = paid;
  const needsApp = needsUpiApp(mode);

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await correct.mutateAsync({
        paymentId: payment.id,
        billId: bill.id,
        visitId: bill.visit_id,
        ...paidModeBody(paid),
        reason: reason.trim(),
      });
      onDone();
    } catch (err) {
      setError(errorOf(err, "The payment mode could not be corrected"));
    }
  };

  return (
    <form className="bc-head__row" onSubmit={save} aria-label="Correct how it was paid">
      <PaidModeFields
        label={healthray ? "Paid in HealthRay by" : "Really paid by"}
        value={paid}
        onChange={setPaid}
        modes={PAID_MODES.filter(
          (m) =>
            m !== currentMode(payment) ||
            payment.reference ||
            (needsUpiApp(m) && payment.upi_app !== DEFAULT_UPI_APP),
        )}
      />
      <label className="bc-field">
        <span className="bc-field__lbl">Reason</span>
        <input
          className="bc-field__in"
          value={reason}
          maxLength={300}
          placeholder={
            healthray
              ? "e.g. Paid by UPI at the HealthRay counter"
              : "e.g. Paid by UPI, entered as cash"
          }
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <span className="bc-head__hint">
        {fromPaise(payment.amount)} · {modeText(payment)} →{" "}
        {healthray ? `${paymentModeText(payment.mode)} · ` : ""}
        {takenModeText(mode, needsApp ? upiApp : null)}
        {payment.receipt_no ? ` · receipt ${payment.receipt_no}` : ""}. The amount stays the same.
      </span>
      <button
        type="submit"
        className="st-btn st-btn-grn"
        disabled={correct.isPending || reason.trim().length < 5 || !!paidModeProblem(paid)}
      >
        {correct.isPending ? "Saving…" : "Save correction"}
      </button>
      <button type="button" className="st-btn st-btn-g" onClick={onCancel}>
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

export default function PaymentsReceived({ bill, payments }) {
  const [open, setOpen] = useState(null);
  const received = (payments || []).filter((payment) => payment.direction === "in");
  if (!received.length) return null;

  return (
    <section className="bc-card" aria-label="Payments received">
      <h3 className="bc-card__heading">Payments received</h3>
      <ul className="bc-paylist" aria-label="Payments received">
        {received.map((payment) => (
          <li className="bc-paylist__item" key={payment.id}>
            <span className="bc-paylist__mode">
              {modeText(payment)}
              {tookLater(bill, payment) && (
                <span className="bc-chip bc-chip--auto">{PAY_LATER_RECEIVED_LABEL}</span>
              )}
            </span>
            <span className="bc-paylist__amount">{fromPaise(payment.amount)}</span>
            <span className="bc-paylist__meta">
              {[
                payment.receipt_no && `Receipt ${payment.receipt_no}`,
                timeOf(payment.received_at),
                payment.received_by_name,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {payment.can_correct && open !== payment.id && (
              <button
                type="button"
                className="st-btn st-btn-g bc-paylist__action"
                onClick={() => setOpen(payment.id)}
                aria-label={`${isHealthray(payment) ? "Update mode of" : "Correct"} ${fromPaise(payment.amount)} ${paymentModeText(payment.mode)} payment`}
              >
                {isHealthray(payment) ? "Update mode" : "Correct mode"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {received
        .filter((payment) => payment.id === open)
        .map((payment) => (
          <CorrectForm
            key={payment.id}
            bill={bill}
            payment={payment}
            onDone={() => setOpen(null)}
            onCancel={() => setOpen(null)}
          />
        ))}
    </section>
  );
}
