import { useEffect, useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import LoadingRows from "../../giniflow/LoadingRows.jsx";
import ConfirmModal from "../../ui/ConfirmModal";
import {
  useCreditableLines,
  useRefundPreview,
  useRefundRequest,
} from "../../../queries/hooks/useBilling";
import { NOTE_REQUIRED_REFUND_REASON, REFUND_REASONS } from "../../../../shared/refundReasons.js";
import { AS_PAID, DEPOSIT_MODE } from "../../../../shared/billingVocab.js";
import { errorOf, fromPaise, moneyTyped } from "../format";
import { PAYMENT_MODE_LABEL, refundLegsText } from "./lineText";
import { CounterSelectField } from "./CounterSelect";
import TextArea from "../../ui/TextArea.jsx";

const DEFAULT_REFUND_MODE = "cash";

export const REFUND_BY = [
  { value: DEPOSIT_MODE, label: "Keep as deposit for the patient" },
  { value: AS_PAID, label: "As paid" },
  ...Object.entries(PAYMENT_MODE_LABEL).map(([value, label]) => ({ value, label })),
];

const quantityText = (value) => String(Number(value.toFixed(2)));

function usePreviewBody(body) {
  const [settled, setSettled] = useState(body);
  const key = JSON.stringify(body);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(body), 300);
    return () => clearTimeout(timer);
  }, [key]);
  return settled;
}

function PreviewText({ preview, error, loading }) {
  if (error) return <div className="bc-err">{error}</div>;
  if (!preview) {
    return (
      <div className="bc-refund__preview bc-refund__preview--idle" role="status">
        {loading ? "Working it out…" : "Choose what to refund to see the amount."}
      </div>
    );
  }
  const { due, against_balance: against, legs } = preview.refund;
  const kept = (legs || [])
    .filter((leg) => leg.mode === DEPOSIT_MODE)
    .reduce((sum, leg) => sum + leg.amount, 0);
  const handed = (legs || []).filter((leg) => leg.mode !== DEPOSIT_MODE);
  return (
    <section className="bc-refund__preview" aria-label="What the patient gets back">
      <div className="bc-refund__total">
        <span>Refund total</span>
        <strong>{fromPaise(due)}</strong>
      </div>
      {due > 0 && kept > 0 && (
        <p>
          {fromPaise(kept)} is kept as deposit for this patient — usable on their next bill, a
          family member&apos;s bill or an IPD admission.
        </p>
      )}
      {due > 0 && handed.length > 0 && (
        <p>
          Patient gets back {fromPaise(due - kept)} — {refundLegsText(handed, fromPaise)}
        </p>
      )}
      {due > 0 ? null : <p>Nothing is paid back in money.</p>}
      {against > 0 && (
        <p>{fromPaise(against)} reduces the balance still owed on this bill first.</p>
      )}
      {preview.tests_done.length > 0 && (
        <p className="bc-refund__warn">
          {preview.tests_done.join(", ")} already done — the admin must write a reason to approve.
        </p>
      )}
    </section>
  );
}

const blockedLine = (line) => line.left <= 0 || line.claim_cleared;

function refundEntries(lines) {
  const packages = new Map();
  const entries = [];
  for (const line of lines) {
    if (!line.package_item_id) {
      entries.push({ key: line.line_id, line });
      continue;
    }
    const known = packages.get(line.package_item_id);
    if (known) {
      known.parts.push(line);
      continue;
    }
    const entry = {
      key: `package-${line.package_item_id}`,
      name: line.package_name,
      parts: [line],
    };
    packages.set(line.package_item_id, entry);
    entries.push(entry);
  }
  return entries.map((entry) =>
    entry.parts?.length === 1 ? { key: entry.parts[0].line_id, line: entry.parts[0] } : entry,
  );
}

const lineState = (line) => {
  if (line.left <= 0) return "already credited";
  if (line.claim_cleared) return "claim paid by the payer";
  return line.credited_quantity > 0 ? `${line.left} left` : null;
};

const choiceClass = (on, blocked) =>
  ["bc-refund__choice", on && "is-on", blocked && "is-blocked"].filter(Boolean).join(" ");

function LineChoice({ line, picked, setPicked, toggle, inPackage = false }) {
  const blocked = blockedLine(line);
  const on = picked[line.line_id] !== undefined;
  const state = lineState(line);
  return (
    <li className="bc-refund__line">
      <label className={choiceClass(on, blocked)}>
        <input
          type="checkbox"
          checked={on}
          disabled={blocked}
          onChange={(e) => toggle(line, e.target.checked)}
        />
        <span className="bc-refund__name">
          {line.bill_name}
          {state && <span className="bc-refund__tag">{state}</span>}
        </span>
        <span className="bc-refund__amount">
          {inPackage ? "part of the package" : fromPaise(line.patient_payable)}
        </span>
      </label>
      {on && line.quantity !== 1 && (
        <label className="bc-field bc-refund__qty">
          <span className="bc-field__lbl">Quantity (up to {line.left})</span>
          <input
            className="bc-field__in"
            inputMode="decimal"
            value={picked[line.line_id]}
            onChange={(e) => setPicked({ ...picked, [line.line_id]: moneyTyped(e.target.value) })}
          />
        </label>
      )}
    </li>
  );
}

function PackageChoice({ entry, picked, setPicked, toggle }) {
  const chosen = entry.parts.filter((line) => picked[line.line_id] !== undefined).length;
  const all = chosen === entry.parts.length;
  const blocked = entry.parts.every(blockedLine);
  return (
    <li className="bc-refund__line">
      <label className={choiceClass(all, blocked)}>
        <input
          type="checkbox"
          checked={all}
          ref={(input) => {
            if (input) input.indeterminate = chosen > 0 && !all;
          }}
          disabled={blocked}
          onChange={(e) =>
            entry.parts
              .filter((line) => !blockedLine(line))
              .forEach((line) => toggle(line, e.target.checked))
          }
        />
        <span className="bc-refund__name">
          {entry.name}
          <span className="bc-refund__tag">package</span>
        </span>
        <span className="bc-refund__amount">
          {fromPaise(entry.parts.reduce((sum, line) => sum + line.patient_payable, 0))}
        </span>
      </label>
      <ul className="bc-refund__parts" aria-label={`Tests in ${entry.name}`}>
        {entry.parts.map((line) => (
          <LineChoice
            key={line.line_id}
            line={line}
            picked={picked}
            setPicked={setPicked}
            toggle={toggle}
            inPackage
          />
        ))}
      </ul>
    </li>
  );
}

const pickedFrom = (prefill) =>
  Object.fromEntries(
    (prefill?.lines || []).map((line) => [line.line_id, quantityText(Number(line.quantity))]),
  );

export default function RefundDialog({ bill, patientName, prefill = null, onClose, onSent }) {
  const { data: creditable, isLoading, error: loadError } = useCreditableLines(bill.id);
  const send = useRefundRequest();
  const [whole, setWhole] = useState(!prefill);
  const [picked, setPicked] = useState(() => pickedFrom(prefill));
  const [reason, setReason] = useState(prefill?.reason_code ?? "");
  const [note, setNote] = useState(prefill?.note ?? "");
  const [mode, setMode] = useState(DEFAULT_REFUND_MODE);
  const [error, setError] = useState(null);

  const lines = creditable?.lines || [];
  const open = lines.filter((line) => line.left > 0 && !line.claim_cleared);
  const chosen = Object.entries(picked)
    .filter(([, typed]) => Number(typed) > 0)
    .map(([lineId, typed]) => ({ line_id: lineId, quantity: Number(typed) }));
  const tooMuch = Object.entries(picked).some(([lineId, typed]) => {
    const line = lines.find((l) => l.line_id === lineId);
    return line && Number(typed) > line.left;
  });

  const body = useMemo(
    () =>
      whole
        ? { bill_id: bill.id, whole_bill: true, mode }
        : chosen.length
          ? { bill_id: bill.id, lines: chosen, mode }
          : null,
    [whole, JSON.stringify(chosen), bill.id, mode],
  );
  const settled = usePreviewBody(body);
  const ready = open.length > 0 && !tooMuch && body && settled === body;
  const preview = useRefundPreview(settled, { enabled: open.length > 0 && !tooMuch && !!settled });
  const current = Boolean(ready) && !preview.isPlaceholderData;
  const needsNote = reason === NOTE_REQUIRED_REFUND_REASON && !note.trim();
  const canSend = current && !!reason && !needsNote && !!preview.data && !preview.isError;

  const toggle = (line, on) =>
    setPicked((current) => {
      const next = { ...current };
      if (on) next[line.line_id] = quantityText(line.left);
      else delete next[line.line_id];
      return next;
    });

  const submit = async () => {
    setError(null);
    try {
      await send.mutateAsync({
        billId: bill.id,
        visitId: bill.visit_id,
        ...(whole ? { whole_bill: true } : { lines: chosen }),
        reason_code: reason,
        requested_mode: mode,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onSent();
    } catch (e) {
      setError(errorOf(e, "The refund request could not be sent"));
    }
  };

  const message = (
    <div className="bc-refund">
      {isLoading && <LoadingRows label="Loading the bill…" type="table" rows={3} />}
      {loadError && (
        <div className="bc-err">{errorOf(loadError, "The bill could not be read")}</div>
      )}
      {creditable && !open.length && (
        <div className="bc-hint">Nothing is left on this bill that can be refunded.</div>
      )}
      {open.length > 0 && (
        <>
          <fieldset className="bc-refund__set">
            <legend className="bc-field__lbl">What to refund</legend>
            <div className="bc-refund__modes">
              <label className="bc-refund__mode">
                <input
                  type="radio"
                  name="refund-what"
                  checked={whole}
                  onChange={() => setWhole(true)}
                />
                <span>Whole bill</span>
              </label>
              <label className="bc-refund__mode">
                <input
                  type="radio"
                  name="refund-what"
                  checked={!whole}
                  onChange={() => setWhole(false)}
                />
                <span>Chosen lines</span>
              </label>
            </div>
          </fieldset>

          {!whole && (
            <ul className="bc-refund__lines" aria-label="Lines to refund">
              {refundEntries(lines).map((entry) => {
                const shared = { picked, setPicked, toggle };
                return entry.parts ? (
                  <PackageChoice key={entry.key} entry={entry} {...shared} />
                ) : (
                  <LineChoice key={entry.key} line={entry.line} {...shared} />
                );
              })}
            </ul>
          )}
          {tooMuch && <div className="bc-err">A quantity is more than is left to refund.</div>}

          <div className="bc-refund__fields">
            <CounterSelectField
              label="Reason"
              placeholder="Choose a reason…"
              value={reason}
              options={REFUND_REASONS}
              onChange={setReason}
            />
            <CounterSelectField
              label="Refund by"
              value={mode}
              options={REFUND_BY}
              onChange={setMode}
            />
          </div>
          <label className="bc-field">
            <span className="bc-field__lbl">
              {reason === NOTE_REQUIRED_REFUND_REASON ? "Reason in your words" : "Note (optional)"}
            </span>
            <TextArea
              className="bc-field__in"
              rows={2}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          <PreviewText
            preview={current ? preview.data : null}
            loading={preview.isFetching || settled !== body}
            error={
              preview.isError ? errorOf(preview.error, "The refund could not be worked out") : null
            }
          />
          <div className="bc-hint">
            An admin must approve the refund before any money goes back.
          </div>
        </>
      )}
    </div>
  );

  return (
    <ConfirmModal
      open
      title={
        <>
          Refund on bill {bill.bill_no}
          {patientName && <div className="bc-refund__patient">{patientName}</div>}
        </>
      }
      icon={Undo2}
      width={520}
      confirmLabel={send.isPending ? "Sending…" : "Send request"}
      cancelLabel="Cancel"
      variant="brand"
      busy={send.isPending}
      confirmDisabled={!canSend}
      error={error}
      message={message}
      onConfirm={submit}
      onCancel={onClose}
    />
  );
}
