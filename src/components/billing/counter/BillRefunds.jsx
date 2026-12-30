import { useEffect, useState } from "react";
import {
  creditNotePdfHref,
  refundReceiptPdfHref,
  useBillRefunds,
  usePayOut,
} from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise, moneyTyped } from "../format";
import { when } from "../importText";
import {
  creditOutcomeText,
  payOutText,
  refundLegsText,
  refundModeText,
  revertedText,
} from "./lineText";
import CreditHistory, { Facts } from "./CreditHistory";
import InfoTip from "../../ui/InfoTip";
import { HEALTHRAY_MODE } from "../../../../shared/billingVocab.js";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES, REFUND_CAPABILITY, hasCapability } from "../../../../shared/permissions";
import RefundDialog from "./RefundDialog";
import RefundModeForm from "./RefundModeForm";
import RefundPayerForm from "./RefundPayerForm";
import RevertRefundDialog from "./RevertRefundDialog";
import { PdfButton } from "./PdfViewer";
import { discountText } from "./ManualDiscountFields";

const paiseOf = (typed) => Math.round(Number(typed || 0) * 100);

const needsReference = (mode) => mode !== "cash" && mode !== HEALTHRAY_MODE;

const toRupees = (paise) => (Math.max(0, paise) / 100).toFixed(2).replace(/\.00$/, "");

const REFERENCE_HINT = {
  card: "Card reversal reference",
  upi: "UPI reversal transaction ID",
  neft: "NEFT UTR or cheque no.",
};

const rowsFor = (note) =>
  note.refund.legs.map((leg) => ({
    mode: leg.mode,
    most: leg.amount,
    amount: toRupees(leg.amount),
    reference: "",
  }));

function PayOut({ note, bill, onPaid }) {
  const payOut = usePayOut();
  const [rows, setRows] = useState(() => rowsFor(note));
  const [error, setError] = useState(null);
  const key = `${note.id}:${note.version}:${note.refund.due}`;

  useEffect(() => {
    setRows(rowsFor(note));
  }, [key]);

  const entered = rows.reduce((sum, row) => sum + paiseOf(row.amount), 0);
  const over = rows.some((row) => paiseOf(row.amount) > row.most);

  const change = (index, patch) =>
    setRows(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));

  const setAmount = (index, typed) => {
    const amount = moneyTyped(typed);
    const most = rows[index].most;
    change(index, { amount: paiseOf(amount) > most ? toRupees(most) : amount });
  };

  const pay = async () => {
    setError(null);
    try {
      await payOut.mutateAsync({
        creditNoteId: note.id,
        billId: bill.id,
        visitId: bill.visit_id,
        version: note.version,
        payments: rows
          .filter((row) => paiseOf(row.amount) > 0)
          .map((row) => ({
            mode: row.mode,
            amount: row.amount.trim(),
            ...(row.reference.trim() ? { reference: row.reference.trim() } : {}),
          })),
      });
      onPaid(`Paid back ${fromPaise(entered)} on ${note.bill_no}.`);
    } catch (e) {
      setError(errorOf(e, "The refund could not be paid out"));
    }
  };

  return (
    <div className="bc-pay__take" aria-label={`Pay out on ${note.bill_no}`} role="group">
      <div className="bc-hint">
        {fromPaise(note.refund.due)} is due back to the patient —{" "}
        {refundLegsText(note.refund.legs, fromPaise)}.
      </div>
      <div className="bc-pay__lines">
        {rows.map((row, index) => (
          <div className="bc-pay__line" key={`${row.mode}-${index}`}>
            <div className="bc-pay__linehead">
              <span>{payOutText(row.mode)}</span>
            </div>
            <div className="bc-pay__fields">
              <label className="bc-field">
                <span className="bc-field__lbl">Amount to pay back</span>
                <span className="bc-pay__money">
                  <span aria-hidden="true">₹</span>
                  <input
                    className="bc-field__in"
                    inputMode="decimal"
                    value={row.amount}
                    onChange={(e) => setAmount(index, e.target.value)}
                  />
                </span>
              </label>
              {needsReference(row.mode) && (
                <label className="bc-field bc-pay__ref">
                  <span className="bc-field__lbl">Reference (optional)</span>
                  <input
                    className="bc-field__in"
                    maxLength={60}
                    placeholder={REFERENCE_HINT[row.mode]}
                    value={row.reference}
                    onChange={(e) => change(index, { reference: e.target.value })}
                  />
                </label>
              )}
            </div>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="bc-pay__go"
        disabled={entered <= 0 || over || payOut.isPending}
        onClick={pay}
      >
        {payOut.isPending ? "Paying out…" : `Pay out ${fromPaise(entered)}`}
      </button>
      {error && <div className="bc-err">{error}</div>}
    </div>
  );
}

function RequestState({ request }) {
  if (!request) return null;
  if (request.status === "pending") {
    return (
      <div className="bc-hint" role="status">
        <strong>Refund requested — waiting for admin.</strong> {request.reason}
        {request.refund?.preview ? (
          <> · {fromPaise(request.refund.preview.refund.due)} to go back</>
        ) : null}
      </div>
    );
  }
  if (request.status === "rejected") {
    return (
      <div className="bc-err" role="status">
        Refund rejected by {request.decided_by?.name ?? "the admin"}: {request.decision_note}
      </div>
    );
  }
  return null;
}

function CancelledNotRefunded({ lines, waiting, onRefund }) {
  if (!lines.length) return null;
  return (
    <div className="bc-refund__note" aria-label="Cancelled on the floor — not refunded yet">
      <div>
        <strong>Cancelled on the floor — not refunded yet:</strong>{" "}
        {lines.map((line) => `${line.bill_name} ${fromPaise(line.patient_payable)}`).join(", ")}
      </div>
      {waiting ? (
        <div className="bc-hint">
          Once the admin answers the waiting refund, refund {lines.length === 1 ? "it" : "these"}{" "}
          too.
        </div>
      ) : (
        <div className="bc-head__row">
          <button type="button" className="st-btn st-btn-g" onClick={onRefund}>
            Refund {lines.length === 1 ? "this" : "these"}…
          </button>
        </div>
      )}
    </div>
  );
}

const noteTitle = (cn) =>
  cn.credit_kind === "discount"
    ? "Discount credit note"
    : cn.credit_kind === "cancel_charge"
      ? "Credit note — cancelled after collection"
      : "Credit note";

const revertLabel = (cn) => (cn.credit_kind === "discount" ? "Revert discount" : "Revert refund");

const noteFacts = (cn) =>
  [
    ["Outcome", creditOutcomeText(cn, fromPaise)],
    [
      "Discount",
      cn.discount &&
        `${discountText(cn.discount)}${cn.discount.reason ? ` · ${cn.discount.reason}` : ""}`,
    ],
    ["Method reason", cn.refund.mode_reason],
    ["Reason", cn.refund.reason],
  ].filter(([, value]) => value);

const prefillFor = (lines) => ({
  lines: lines.map((line) => ({ line_id: line.line_id, quantity: line.quantity })),
  reason_code: lines.find((line) => line.reason_code)?.reason_code ?? "",
  note: [...new Set(lines.map((line) => line.note).filter(Boolean))].join("; "),
});

export default function BillRefunds({ bill, patientName, onRefunded }) {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const refundable =
    hasCapability(role, REFUND_CAPABILITY) &&
    bill.bill_type === "invoice" &&
    bill.status === "final";
  const isBillingAdmin = hasCapability(role, CAPABILITIES.BILLING_MASTER);
  const { data } = useBillRefunds(bill.id, { enabled: refundable });
  const [note, setNote] = useState(null);
  const [refunding, setRefunding] = useState(null);
  const [editing, setEditing] = useState(null);
  const [repaying, setRepaying] = useState(null);
  const [reverting, setReverting] = useState(null);
  const notes = data?.credit_notes || [];
  const reverted = data?.reverted || [];
  const latest = data?.requests?.[0] ?? null;
  const known = bill.credits?.notes?.length ?? 0;
  const cancelled = bill.credits?.cancelled_not_refunded ?? [];
  const waiting = bill.credits?.request?.status === "pending";
  const busyWith = (cn) => editing === `note:${cn.id}`;
  const saved = (close) => (message) => {
    close(null);
    setNote(message);
    onRefunded();
  };
  const start = (open, value) => () => {
    setNote(null);
    open(value);
  };

  const creditedActions = (cn) => {
    const key = `note:${cn.id}`;
    if (editing === key) {
      return (
        <RefundModeForm
          note={cn}
          bill={bill}
          patientName={patientName}
          onCancel={() => setEditing(null)}
          onSaved={saved(setEditing)}
        />
      );
    }
    const canEdit = cn.refund.due > 0 && cn.refund.mode_choices.length > 0;
    if (!canEdit && !cn.can_revert) return null;
    return (
      <div className="bc-head__row">
        {canEdit && (
          <button
            type="button"
            className="st-btn st-btn-g"
            aria-label={`Edit refund method on ${cn.bill_no}`}
            onClick={start(setEditing, key)}
          >
            Edit refund method
          </button>
        )}
        {cn.can_revert && (
          <button
            type="button"
            className="st-btn st-btn-g"
            aria-label={`${revertLabel(cn)} ${cn.bill_no}`}
            onClick={start(setReverting, cn)}
          >
            {revertLabel(cn)}
          </button>
        )}
      </div>
    );
  };

  const paidActions = (event, cn) => {
    if (!event.payment_id) return null;
    const paid = `${fromPaise(event.amount)} on ${cn.bill_no}`;
    if (editing === event.payment_id) {
      return (
        <RefundModeForm
          note={cn}
          payout={event}
          bill={bill}
          patientName={patientName}
          onCancel={() => setEditing(null)}
          onSaved={saved(setEditing)}
        />
      );
    }
    if (repaying === event.payment_id) {
      return (
        <RefundPayerForm
          note={cn}
          payout={event}
          bill={bill}
          patientName={patientName}
          onCancel={() => setRepaying(null)}
          onSaved={saved(setRepaying)}
        />
      );
    }
    return (
      <div className="bc-head__row">
        {event.mode_choices?.length > 0 && (
          <button
            type="button"
            className="st-btn st-btn-g"
            aria-label={`Edit refund method of ${paid}`}
            onClick={start(setEditing, event.payment_id)}
          >
            Edit refund method
          </button>
        )}
        <button
          type="button"
          className="st-btn st-btn-g"
          aria-label={`Change who paid back ${paid}`}
          onClick={start(setRepaying, event.payment_id)}
        >
          Change who paid back
        </button>
      </div>
    );
  };

  const actionsOf = (event) => {
    const cn = notes.find((row) => row.id === event.credit_note_id);
    if (!isBillingAdmin || !cn) return null;
    if (event.kind === "credited") return creditedActions(cn);
    return event.kind === "paid" ? paidActions(event, cn) : null;
  };

  useEffect(() => {
    if (data && notes.length !== known) onRefunded();
  }, [notes.length, known]);

  if (!refundable || (!latest && !notes.length && !cancelled.length && !reverted.length))
    return null;

  return (
    <section className="bc-card" aria-label="Refunds">
      <h3 className="bc-card__title">Refunds</h3>
      <RequestState request={latest} />
      <CancelledNotRefunded
        lines={cancelled}
        waiting={waiting}
        onRefund={() => {
          setNote(null);
          setRefunding(prefillFor(cancelled));
        }}
      />
      {notes.map((cn) => (
        <div key={cn.id} className="bc-refund__note">
          <div className="info-tip-row">
            <strong>
              {noteTitle(cn)} {cn.bill_no}
            </strong>
            {cn.refund.approved_mode && (
              <span>· Approved: {refundModeText(cn.refund.approved_mode)}</span>
            )}
            {cn.refund.due > 0 && <span>· {fromPaise(cn.refund.due)} still to pay back</span>}
            <InfoTip label={`credit note ${cn.bill_no}`}>
              <Facts facts={noteFacts(cn)} />
            </InfoTip>
          </div>
          <div className="bc-head__row">
            <PdfButton
              className="st-btn st-btn-g"
              href={creditNotePdfHref(cn.id)}
              title={`Credit note ${cn.bill_no}`}
              fileName={`CreditNote_${cn.bill_no}.pdf`}
            >
              Print credit note
            </PdfButton>
            {cn.totals.refunded > 0 && (
              <PdfButton
                className="st-btn st-btn-g"
                href={refundReceiptPdfHref(cn.id)}
                title={`Refund receipt ${cn.bill_no}`}
                fileName={`RefundReceipt_${cn.bill_no}.pdf`}
              >
                Print refund receipt
              </PdfButton>
            )}
          </div>
          {cn.refund.due > 0 && !busyWith(cn) && (
            <PayOut
              note={cn}
              bill={bill}
              onPaid={(message) => {
                setNote(message);
                onRefunded();
              }}
            />
          )}
        </div>
      ))}
      {reverted.map((cn) => (
        <div key={cn.id} className="bc-refund__note">
          <div>
            <strong>
              {cn.credit_kind === "discount" ? "Discount" : "Refund"} cancelled — credit note{" "}
              {cn.bill_no}
            </strong>
          </div>
          <div>{revertedText(cn, fromPaise)}</div>
          <div className="bc-head__meta">
            Cancelled by {cn.reverted_by ?? "—"} · {when(cn.reverted_at)}
            {cn.reason ? ` · Reason: ${cn.reason}` : ""}
          </div>
        </div>
      ))}
      <CreditHistory history={data?.history} actionsOf={actionsOf} />
      {note && <div className="bc-note">{note}</div>}
      {reverting && (
        <RevertRefundDialog
          note={reverting}
          bill={bill}
          patientName={patientName}
          onClose={() => setReverting(null)}
          onReverted={(message) => {
            setReverting(null);
            setNote(message);
            onRefunded();
          }}
        />
      )}
      {refunding && (
        <RefundDialog
          bill={bill}
          patientName={patientName}
          prefill={refunding}
          onClose={() => setRefunding(null)}
          onSent={() => {
            setRefunding(null);
            setNote("Refund requested — waiting for admin.");
            onRefunded();
          }}
        />
      )}
    </section>
  );
}
