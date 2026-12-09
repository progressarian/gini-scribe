import { useRef, useState } from "react";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import { useCodeImportStatus, useImportAnalyzerCodes } from "../../queries/hooks/useLabAnalyzers";
import { plural } from "./display";
import "./labAnalyzers.css";

const ACTIONS = [
  { key: "new", label: "New" },
  { key: "changed", label: "Changed" },
  { key: "unchanged", label: "Unchanged" },
  { key: "unmatched", label: "Test not found" },
  { key: "duplicate", label: "Repeated in file" },
];

const actionLabel = (key) => ACTIONS.find((a) => a.key === key)?.label || key;

function Preview({ plan }) {
  const [showUnchanged, setShowUnchanged] = useState(false);
  const rows = plan.rows.filter((row) => showUnchanged || row.action !== "unchanged");
  return (
    <div className="bill-stack">
      <ul className="lan-summary" aria-label="What the import will do">
        {ACTIONS.map((action) => (
          <li key={action.key}>
            <strong>{plan.summary[action.key]}</strong> {action.label.toLowerCase()}
          </li>
        ))}
      </ul>
      {plan.problems.length ? (
        <div className="lan-problems" role="alert">
          <strong>Fix these lines in the file, then choose it again:</strong>
          <ul>
            {plan.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {plan.summary.unchanged ? (
        <label className="lan-check">
          <input
            type="checkbox"
            checked={showUnchanged}
            onChange={(e) => setShowUnchanged(e.target.checked)}
          />
          Show unchanged rows
        </label>
      ) : null}
      {rows.length ? (
        <div className="fset__scroll lan-preview">
          <table className="flow-table" aria-label="Import preview">
            <thead>
              <tr>
                <th>Line</th>
                <th>Host code</th>
                <th>Test in file</th>
                <th>Scribe test</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.line}>
                  <td data-label="Line">{row.line}</td>
                  <td data-label="Host code">{row.hostCode}</td>
                  <td data-label="Test in file">{row.testName}</td>
                  <td data-label="Scribe test">{row.catalogName || "—"}</td>
                  <td data-label="Result">
                    <span
                      className={`bill-status disc-status--${
                        row.action === "new" || row.action === "changed" ? "on" : "off"
                      }`}
                    >
                      {actionLabel(row.action)}
                    </span>
                    {row.reason ? <div className="flow-muted">{row.reason}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {plan.notInFile.length ? (
        <div className="fset__cardsub">
          {plural(plan.notInFile.length, "code")} already in Scribe{" "}
          {plan.notInFile.length === 1 ? "is" : "are"} not in this file and will be kept:{" "}
          {plan.notInFile.map((c) => `${c.hostCode} (${c.testName})`).join(", ")}. Retire them in
          the list above if the analyzer no longer sends them.
        </div>
      ) : null}
    </div>
  );
}

function Progress({ jobId, onFinished }) {
  const { data: status, isError } = useCodeImportStatus(jobId);
  if (isError) {
    return (
      <p className="bill-dialog__error" role="alert">
        Could not check the import. Reload the page to see the codes it saved.
      </p>
    );
  }
  if (status?.state === "completed") {
    return (
      <p className="lan-done" role="status">
        Import finished: {plural(status.result.applied, "code")} saved.{" "}
        <button
          type="button"
          className="flow-btn flow-btn-ghost flow-btn-mini"
          onClick={onFinished}
        >
          Import another file
        </button>
      </p>
    );
  }
  if (status?.state === "failed") {
    return (
      <p className="bill-dialog__error" role="alert">
        {status.error}
      </p>
    );
  }
  const done = status?.progress?.done ?? 0;
  const total = status?.progress?.total ?? 0;
  return (
    <div role="status" className="lan-progress">
      <progress max={total || 1} value={done} aria-label="Import progress" />
      <span>{total ? `Saving codes… ${done} of ${total}` : "Starting the import…"}</span>
    </div>
  );
}

export default function CodeImport({ modelId, modelName }) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [plan, setPlan] = useState(null);
  const [jobId, setJobId] = useState(null);
  const [error, setError] = useState("");
  const importCodes = useImportAnalyzerCodes();
  const toApply = plan ? plan.summary.new + plan.summary.changed : 0;

  const reset = () => {
    setFile(null);
    setPlan(null);
    setJobId(null);
    setError("");
  };

  const choose = async (e) => {
    const chosen = e.target.files?.[0];
    e.target.value = "";
    if (!chosen) return;
    reset();
    try {
      const csv = await chosen.text();
      setFile({ name: chosen.name, csv });
      setPlan(await importCodes.mutateAsync({ modelId, csv, dryRun: true }));
    } catch (err) {
      setError(errorOf(err, "Could not read the file"));
    }
  };

  const apply = async () => {
    setError("");
    try {
      const started = await importCodes.mutateAsync({ modelId, csv: file.csv, dryRun: false });
      if (started.jobId) setJobId(started.jobId);
      else {
        toast(`Import finished: ${plural(started.result.applied, "code")} saved`, "success");
        reset();
      }
    } catch (err) {
      setError(errorOf(err, "Could not start the import"));
    }
  };

  return (
    <div className="bill-stack">
      <div className="fset__cardsub">
        Columns: host_code, machine_code, test_name, unit, value_factor, qualitative, loinc. Only
        host_code and test_name are needed. Choosing a file shows what will change; nothing is saved
        until you press Import.
      </div>
      {jobId ? (
        <Progress jobId={jobId} onFinished={reset} />
      ) : (
        <>
          <div className="lan-file">
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              onClick={() => inputRef.current?.click()}
            >
              {file ? "Choose another file" : "Choose CSV file"}
            </button>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              hidden
              aria-hidden="true"
              tabIndex={-1}
              onChange={choose}
            />
            {file ? <span className="flow-muted">{file.name}</span> : null}
          </div>
          {importCodes.isPending && !plan ? (
            <div className="fset__cardsub">Checking the file…</div>
          ) : null}
          {plan ? <Preview plan={plan} /> : null}
          {error ? (
            <p className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
          {plan ? (
            <div className="bill-dialog__actions">
              <button type="button" className="flow-btn flow-btn-ghost" onClick={reset}>
                Cancel
              </button>
              <button
                type="button"
                className="flow-btn flow-btn-primary"
                disabled={importCodes.isPending || plan.problems.length > 0 || toApply === 0}
                onClick={apply}
              >
                {importCodes.isPending
                  ? "Starting…"
                  : toApply
                    ? `Import ${plural(toApply, "code")} into ${modelName}`
                    : "Nothing to import"}
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
