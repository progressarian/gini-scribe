import { useState } from "react";
import DatePicker from "../DatePicker.jsx";

const REASONS = [
  "Bill not generated yet",
  "Paying at the counter after the test",
  "Credit / company patient",
  "Camp or free scheme",
];

export default function LabCallInDialog({ step, busy, onCancel, onConfirm }) {
  const [manualPaid, setManualPaid] = useState(false);
  const [reason, setReason] = useState("");
  const [otherText, setOtherText] = useState("");
  const [sent, setSent] = useState(false);
  const [labName, setLabName] = useState("");
  const [expectedOn, setExpectedOn] = useState("");
  const [mode, setMode] = useState("patient_goes");

  const note = reason === "__other" ? otherText : reason;
  const status = manualPaid ? "paid" : "unbilled";
  // An outside test is paid to that lab directly, so our bill is not the
  // question — asking would only invite a wrong answer.
  const needsNote = !sent && status !== "paid";
  const blocked = sent ? !labName.trim() : needsNote && !note.trim();
  // Our lab only touches the sample when we draw it, so only then is this a
  // call-in. Otherwise the patient is being sent away, not brought in.
  const draws = !sent || mode === "courier";

  const submit = (e) => {
    e.preventDefault();
    if (blocked || busy) return;
    onConfirm({
      payment: sent
        ? undefined
        : {
            status,
            due_amount: 0,
            note: needsNote ? note.trim() : "",
            source: "manual",
          },
      outside: {
        sent,
        mode: sent ? mode : undefined,
        lab_name: labName.trim(),
        expected_on: expectedOn || null,
      },
      handsOff: sent && mode === "patient_goes",
    });
  };

  return (
    <div className="flow-dialog-backdrop" onClick={onCancel} role="presentation">
      <form
        className="flow-card lab-callin"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        aria-label="Confirm before collecting"
      >
        <h2 className="lab-callin-title">
          {step.patient_name} — {step.step_name}
        </h2>
        <p className="flow-muted lab-callin-sub">
          Confirm where the test is going, then call the patient in.
        </p>

        <fieldset className="lab-callin-sec">
          <legend>1 · Where is this test done?</legend>
          <label className="lab-callin-check">
            <input
              type="radio"
              name="lab-destination"
              checked={!sent}
              onChange={() => setSent(false)}
            />
            In-house lab
          </label>
          <label className="lab-callin-check">
            <input
              type="radio"
              name="lab-destination"
              checked={sent}
              onChange={() => setSent(true)}
            />
            Sent to an outside lab
          </label>
          {sent && (
            <>
              <label className="lab-callin-check lab-callin-sub-choice">
                <input
                  type="radio"
                  name="lab-outside-mode"
                  checked={mode === "patient_goes"}
                  onChange={() => setMode("patient_goes")}
                />
                Patient goes there — we do nothing
              </label>
              <label className="lab-callin-check lab-callin-sub-choice">
                <input
                  type="radio"
                  name="lab-outside-mode"
                  checked={mode === "courier"}
                  onChange={() => setMode("courier")}
                />
                We draw the sample here and courier it
              </label>
              <div className="flow-field">
                <label htmlFor="lab-outside-name">Outside lab name</label>
                <input
                  id="lab-outside-name"
                  type="text"
                  value={labName}
                  autoFocus
                  placeholder="e.g. SRL, Dr Lal PathLabs"
                  onChange={(e) => setLabName(e.target.value)}
                />
              </div>
              <div className="flow-field">
                <label htmlFor="lab-outside-date">Report expected on (optional)</label>
                <DatePicker
                  className=""
                  id="lab-outside-date"
                  value={expectedOn}
                  onChange={setExpectedOn}
                  yearNav
                />
              </div>
              <p className="flow-muted">
                Paid to that lab directly, so no payment check here. Results are not imported, so
                &ldquo;reports available&rdquo; moves to the Assistant Station, who mark it when the
                report arrives.
                {!draws &&
                  " The patient is not called in — this test leaves your queue and the courier and processing stages are dropped."}
              </p>
            </>
          )}
        </fieldset>

        {!sent && (
          <fieldset className="lab-callin-sec">
            <legend>2 · Payment</legend>
            <label className="lab-callin-check">
              <input
                type="checkbox"
                checked={manualPaid}
                onChange={(e) => setManualPaid(e.target.checked)}
              />
              Paid at the counter
            </label>
            {!manualPaid && (
              <div className="flow-field">
                <label htmlFor="lab-pay-note">Why are we collecting before payment?</label>
                <select
                  id="lab-pay-note"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  <option value="">Choose a reason…</option>
                  {REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                  <option value="__other">Other…</option>
                </select>
                {reason === "__other" && (
                  <input
                    type="text"
                    value={otherText}
                    autoFocus
                    placeholder="Type the reason"
                    onChange={(e) => setOtherText(e.target.value)}
                  />
                )}
              </div>
            )}
          </fieldset>
        )}

        <div className="lab-callin-actions">
          <button type="button" className="flow-btn flow-btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="flow-btn flow-btn-primary" disabled={blocked || busy}>
            {busy ? "Saving…" : draws ? "Call in" : "Send outside"}
          </button>
        </div>
      </form>
    </div>
  );
}
