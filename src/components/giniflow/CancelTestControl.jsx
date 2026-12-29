import { useEffect, useRef, useState } from "react";
import { cleanAmount } from "../../utils/amountInput.js";
import Checkbox from "../ui/Checkbox.jsx";
import ConfirmModal from "../ui/ConfirmModal.jsx";
import StationSelect from "./StationSelect.jsx";
import "./cancelledTests.css";
import {
  NOTE_REQUIRED_CANCEL_REASON,
  REFUND_REASON,
  TEST_CANCEL_REASONS,
} from "../../../shared/testCancelReasons.js";

const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

function CancelAnySummary({ what, patient, stage, detail, refund }) {
  const rows = [
    ["Patient", patient],
    ["Cancelling", what],
    ["Tests", detail],
    ["Stage now", stage.label],
    ["Refund", refund > 0 ? `${rupees(refund)} — reception can pay it back at once` : null],
  ].filter(([, value]) => value);
  return (
    <>
      <dl className="cx-confirm">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p>
        {refund === null ? "Anything already paid for it goes to reception to pay back. " : ""}
        {stage.held ? "The cancellation request already waiting for admin will be closed. " : ""}
        {stage.resultsOut
          ? "The result will be hidden from the doctor and the patient, and the test cannot be restored — it must be ordered again. "
          : ""}
        {stage.sharedReport
          ? "The uploaded report file also covers the other tests, so it stays. Use Replace beside the file to upload one without this test."
          : ""}
      </p>
    </>
  );
}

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
  anyStage = null,
  compact = false,
}) {
  const [form, setForm] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const noteRef = useRef(null);
  const reasonRef = useRef(null);
  const reason = form?.reason;
  const open = !!form;

  useEffect(() => {
    if (open) reasonRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (reason === NOTE_REQUIRED_CANCEL_REASON) noteRef.current?.focus();
  }, [reason]);

  if (!form) {
    return (
      <button
        type="button"
        className={`st-btn st-btn-red${full ? " btn-full" : ""}`}
        disabled={busy}
        aria-label={compact ? `Cancel ${what}` : undefined}
        onClick={() =>
          setForm({ reason: "", note: "", refund: "", cases: cases.map((c) => c.caseNo) })
        }
      >
        ✕ {compact ? "Cancel" : (label ?? `Cancel ${what}`)}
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
    if (sampleTaken || anyStage) setConfirming(true);
    else send();
  };

  return (
    <form className="ar-reason" onSubmit={submit} aria-label={`Cancel ${what}`}>
      <StationSelect
        className="st-dd--reason"
        triggerRef={reasonRef}
        ariaLabel="Reason"
        placeholder="Choose a reason"
        value={form.reason}
        options={reasons}
        onChange={(next) => setForm((f) => ({ ...f, reason: next }))}
      />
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
          <Checkbox checked={form.cases.includes(c.caseNo)} onChange={() => toggleCase(c.caseNo)} />{" "}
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
        title={anyStage ? `Cancel ${what}?` : "Sample already taken"}
        message={
          anyStage ? (
            <CancelAnySummary
              what={what}
              patient={patient}
              stage={anyStage}
              detail={detail}
              refund={priced ? refund : null}
            />
          ) : (
            <>
              The sample for <strong>{what}</strong>
              {patient ? (
                <>
                  {" "}
                  of <strong>{patient}</strong>
                </>
              ) : null}{" "}
              has already been taken. Cancelling removes the test from this visit and the sample
              will not be tested
              {showAmount
                ? refund > 0
                  ? `; ${rupees(refund)} will be refunded`
                  : `; ${rupees(amount)} comes off the bill`
                : ""}
              . Do you still want to cancel it?
            </>
          )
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
