import { useState } from "react";
import Checkbox from "../../ui/Checkbox";
import ConfirmModal from "../../ui/ConfirmModal";
import Dropdown from "../../ui/Dropdown";
import { useAnalyzerMessage, useFixAnalyzerMessage } from "../../../queries/hooks/useLabAnalyzers";
import { TYPED_VALUE_MAX, typedValueProblem } from "../../../../shared/labBridge";
import { time } from "./analyzerDisplay";
import "./FixMessageDialog.css";

const errorOf = (e, fallback) => e?.response?.data?.error || fallback;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const problemOf = (row) =>
  !row.keep || (row.index !== null && row.value.trim() === row.sent.trim())
    ? null
    : typedValueProblem(row.value, row);

const savedText = (out) => {
  if (out.qc !== undefined) return `${plural(out.qc, "QC value")} saved. See the QC tab.`;
  const parts = [];
  if (out.pending) parts.push(`${plural(out.pending, "result")} now waiting for review.`);
  if (out.unmatched) {
    parts.push(`${plural(out.unmatched, "result")} could not be matched — see the list below.`);
  }
  return parts.join(" ") || "The message was saved. None of its tests are used in Scribe.";
};

function ValueRow({ row, onChange, onRemove }) {
  const name = row.testName || `Code ${row.code}`;
  const problem = problemOf(row);
  const changed = row.index !== null && row.keep && row.value.trim() !== row.sent.trim();
  const problemId = `fix-problem-${row.key}`;
  return (
    <tr className={row.keep ? "" : "fmd__row--out"}>
      <td>
        {row.index === null ? null : (
          <Checkbox
            checked={row.keep}
            onChange={(keep) => onChange({ keep })}
            aria-label={`Keep ${name}`}
          />
        )}
      </td>
      <th scope="row">
        {name}
        <div className="fmd__muted">Code {row.code}</div>
      </th>
      <td>
        <div className="fmd__value">
          <input
            type="text"
            value={row.value}
            maxLength={TYPED_VALUE_MAX}
            disabled={!row.keep}
            aria-label={`Value for ${name}`}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? problemId : undefined}
            onChange={(e) => onChange({ value: e.target.value })}
          />
          <span className="fmd__muted">{row.unit || ""}</span>
        </div>
        {problem ? (
          <div id={problemId} className="fmd__problem">
            {problem}
          </div>
        ) : null}
        {changed ? <div className="fmd__muted">Analyzer sent {row.sent || "no value"}</div> : null}
      </td>
      <td>
        {row.index === null ? (
          <button
            type="button"
            className="fmd__remove"
            aria-label={`Remove ${name}`}
            onClick={onRemove}
          >
            Remove
          </button>
        ) : null}
      </td>
    </tr>
  );
}

function FixForm({ message, onClose, onToast }) {
  const fix = useFixAnalyzerMessage();
  const [barcode, setBarcode] = useState(message.barcode);
  const [rows, setRows] = useState(() =>
    message.results.map((result) => ({
      ...result,
      key: `sent-${result.index}`,
      sent: result.value,
      keep: true,
    })),
  );
  const [error, setError] = useState("");
  const [warned, setWarned] = useState(false);
  const kept = rows.filter((row) => row.keep);
  const dirty =
    barcode !== message.barcode ||
    rows.some((row) => row.index === null || !row.keep || row.value !== row.sent);
  const used = new Set(rows.map((row) => row.code));
  const addable = message.tests.filter((test) => !used.has(test.code));

  const change = (key, patch) => {
    setError("");
    setWarned(false);
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const add = (code) => {
    const test = message.tests.find((item) => item.code === code);
    setRows((list) => [
      ...list,
      {
        key: `typed-${code}`,
        index: null,
        code,
        testName: test.name,
        unit: test.unit,
        textAllowed: test.textAllowed,
        value: "",
        sent: "",
        keep: true,
      },
    ]);
  };

  const cancel = () => {
    if (dirty && !warned) {
      setWarned(true);
      setError("Your changes are not saved. Press Cancel again to discard them.");
      return;
    }
    onClose();
  };

  const submit = async () => {
    setError("");
    try {
      const out = await fix.mutateAsync({
        id: message.id,
        barcode: barcode.trim(),
        results: kept.map(({ index, code, value }) => ({ index, code, value: value.trim() })),
      });
      onToast?.(savedText(out));
      onClose();
    } catch (e) {
      setError(errorOf(e, "The values could not be saved. Try again."));
    }
  };

  return (
    <ConfirmModal
      open
      width={680}
      variant="brand"
      title={`Fix values from ${message.analyzer}`}
      confirmLabel={
        fix.isPending ? "Saving…" : message.qc ? "Save QC values" : "Save and send to review"
      }
      confirmDisabled={!barcode.trim() || !kept.length || kept.some(problemOf)}
      busy={fix.isPending}
      error={error || null}
      onConfirm={submit}
      onCancel={cancel}
      message={
        <div className="fmd">
          <p>
            Received {time(message.receivedAt)}. Check each value against the analyzer screen or
            printout and type it exactly as printed. Missing or wrong dates are filled in
            automatically.
          </p>
          <label className="fmd__tube">
            {message.qc ? "Control name" : "Tube number"} (required)
            <input
              type="text"
              value={barcode}
              maxLength={40}
              onChange={(e) => {
                setBarcode(e.target.value);
                setWarned(false);
                setError("");
              }}
            />
            {message.qc ? null : (
              <span className="fmd__muted">
                This decides which patient gets the results. Copy it from the tube label.
              </span>
            )}
          </label>
          {rows.length ? (
            <table className="fmd__table" aria-label="Values in this message">
              <thead>
                <tr>
                  <th scope="col">Keep</th>
                  <th scope="col">Test</th>
                  <th scope="col">Value</th>
                  <th scope="col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <ValueRow
                    key={row.key}
                    row={row}
                    onChange={(patch) => change(row.key, patch)}
                    onRemove={() => setRows((list) => list.filter((item) => item.key !== row.key))}
                  />
                ))}
              </tbody>
            </table>
          ) : (
            <p className="fmd__muted">No values could be read. Add each test below.</p>
          )}
          {addable.length ? (
            <Dropdown
              value=""
              ariaLabel="Add a test"
              placeholder="Add a test…"
              options={addable.map((test) => ({
                value: test.code,
                label: `${test.name} (code ${test.code})`,
              }))}
              onChange={add}
            />
          ) : null}
          {message.rawText ? (
            <details>
              <summary>What the analyzer sent</summary>
              <pre className="fmd__raw">{message.rawText}</pre>
            </details>
          ) : null}
          {message.qc ? null : (
            <p className="fmd__muted">
              Nothing reaches the patient&apos;s record until these are verified. Every change you
              make is shown to the person who verifies.
            </p>
          )}
        </div>
      }
    />
  );
}

export default function FixMessageDialog({ id, onClose, onToast }) {
  const { data, error, isLoading, refetch } = useAnalyzerMessage(id);
  if (data) return <FixForm message={data} onClose={onClose} onToast={onToast} />;
  return (
    <ConfirmModal
      open
      variant="brand"
      title="Fix values"
      cancelLabel="Close"
      onCancel={onClose}
      onConfirm={isLoading ? undefined : () => refetch()}
      confirmLabel="Try again"
      message={isLoading ? "Loading the message…" : errorOf(error, "Could not load the message.")}
    />
  );
}
