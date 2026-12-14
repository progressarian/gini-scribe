import { useEffect, useRef, useState } from "react";
import { cleanAmount } from "../../utils/amountInput.js";
import ConfirmModal from "../ui/ConfirmModal.jsx";
import {
  NOTE_REQUIRED_CANCEL_REASON,
  REFUND_REASON,
  TEST_CANCEL_REASONS,
} from "../../../shared/testCancelReasons.js";

const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

export default function CancelTestControl({
  what = "test",
  onCancel,
  busy = false,
  cases = [],
  full = false,
  amount = null,
  refund = 0,
  label = null,
  detail = null,
  reasons = TEST_CANCEL_REASONS,
  sampleTaken = false,
  patient = null,
}) {
  const [form, setForm] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const noteRef = useRef(null);
  const reason = form?.reason;

  useEffect(() => {
    if (reason === NOTE_REQUIRED_CANCEL_REASON) noteRef.current?.focus();
  }, [reason]);

  if (!form) {
    return (
      <button
        type="button"
        className={`st-btn st-btn-red${full ? " btn-full" : ""}`}
        disabled={busy}
        onClick={() =>
          setForm({ reason: "", note: "", refund: "", cases: cases.map((c) => c.caseNo) })
        }
      >
        ✕ {label ?? `Cancel ${what}`}
      </button>
    );
  }

  const priced = amount != null;
  const showAmount = priced && (Number(amount) > 0 || refund > 0);
  const needsNote = form.reason === NOTE_REQUIRED_CANCEL_REASON;
  const ready = !!form.reason && (!needsNote || form.note.trim().length >= 3);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const toggleCase = (caseNo) =>
    setForm((f) => ({
      ...f,
      cases: f.cases.includes(caseNo) ? f.cases.filter((c) => c !== caseNo) : [...f.cases, caseNo],
    }));

  const send = () => {
    setConfirming(false);
    onCancel(
      {
        reason: form.reason,
        note: form.note.trim() || undefined,
        refundAmount: priced
          ? refund > 0
            ? refund
            : undefined
          : form.reason === REFUND_REASON && form.refund !== ""
            ? Number(form.refund)
            : undefined,
        caseNos: cases.length ? form.cases : undefined,
      },
      () => setForm(null),
    );
  };

  const submit = (e) => {
    e.preventDefault();
    if (!ready || busy) return;
    if (sampleTaken) setConfirming(true);
    else send();
  };

  return (
    <form className="ar-reason" onSubmit={submit} aria-label={`Cancel ${what}`}>
      <select
        className="ar-reason-input"
        autoFocus
        required
        value={form.reason}
        onChange={set("reason")}
        aria-label="Reason"
      >
        <option value="">Why cancel {what}?</option>
        {reasons.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
      {detail && <span className="dp-hint">{detail}</span>}
      {showAmount && (
        <span className="dp-hint">
          {refund > 0
            ? `${rupees(refund)} to refund · ${rupees(amount)} comes off the bill`
            : `${rupees(amount)} comes off the bill`}
        </span>
      )}
      {!priced && form.reason === REFUND_REASON && (
        <input
          inputMode="decimal"
          className="ar-reason-input"
          placeholder="Refund ₹ (optional)"
          value={form.refund}
          onChange={(e) => setForm((f) => ({ ...f, refund: cleanAmount(e.target.value) }))}
          aria-label="Refund amount"
        />
      )}
      <input
        className="ar-reason-input"
        maxLength={160}
        ref={noteRef}
        required={needsNote}
        placeholder={needsNote ? "Write the reason (required)" : "Note (optional)"}
        value={form.note}
        onChange={set("note")}
        aria-label="Note"
      />
      {cases.map((c) => (
        <label key={c.caseNo} className="dp-hint">
          <input
            type="checkbox"
            checked={form.cases.includes(c.caseNo)}
            onChange={() => toggleCase(c.caseNo)}
          />{" "}
          Also cancel HealthRay case {c.caseNo}
          {c.tests?.length ? ` (${c.tests.join(", ")})` : ""}
        </label>
      ))}
      <button className="st-btn st-btn-red" type="submit" disabled={!ready || busy}>
        Cancel {what}
      </button>
      <button className="st-btn st-btn-g" type="button" onClick={() => setForm(null)}>
        Back
      </button>
      <ConfirmModal
        open={confirming}
        title="Sample already taken"
        message={
          <>
            The sample for <strong>{what}</strong>
            {patient ? (
              <>
                {" "}
                of <strong>{patient}</strong>
              </>
            ) : null}{" "}
            has already been taken. Cancelling removes the test from this visit and the sample will
            not be tested
            {showAmount
              ? refund > 0
                ? `; ${rupees(refund)} will be refunded`
                : `; ${rupees(amount)} comes off the bill`
              : ""}
            . Do you still want to cancel it?
          </>
        }
        confirmLabel={`Yes, cancel ${what}`}
        cancelLabel="Keep test"
        busy={busy}
        onConfirm={send}
        onCancel={() => setConfirming(false)}
      />
    </form>
  );
}
