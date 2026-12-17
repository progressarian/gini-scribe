import { useState } from "react";
import Dropdown from "../../ui/Dropdown";
import { useAnalyzerBench, useAnalyzerTesting } from "../../../queries/hooks/useLabAnalyzers";
import { HEARD_STATUS } from "../../../../shared/labBridge";
import { istToday, time, valueText } from "./analyzerDisplay";

const OUTCOME = {
  [HEARD_STATUS.NOT_MATCHED]: { label: "Not matched", tone: "warn" },
  [HEARD_STATUS.MATCHED]: { label: "Matched to patient", tone: "ok" },
};
const ORDER = Object.keys(OUTCOME);

function ResultRow({ result }) {
  const outcome = OUTCOME[result.status];
  return (
    <tr>
      <td>
        {result.patient ? result.patient.name : "—"}
        {result.patient ? (
          <div className="arv-muted">
            File {result.patient.fileNo || "—"} · Health ID {result.patient.healthId || "—"}
          </div>
        ) : null}
      </td>
      <td>{result.accession}</td>
      <td>
        {result.testName || `Code ${result.hostCode}`}
        <div className="arv-muted">{result.analyzerName}</div>
      </td>
      <td className="arv-value">
        {valueText(result)} {result.unit || ""}
        {result.alarms.length ? <div className="arv-alarm">{result.alarms.join(", ")}</div> : null}
      </td>
      <td>
        <span className={`arv-flag arv-flag--${outcome.tone}`}>{outcome.label}</span>
        {result.reason ? <div className="arv-muted">{result.reason}</div> : null}
      </td>
      <td>{time(result.receivedAt)}</td>
    </tr>
  );
}

export default function AnalyzerTestingView({ busy, onRetry }) {
  const [date, setDate] = useState(istToday());
  const [analyzerId, setAnalyzerId] = useState("");
  const [only, setOnly] = useState("");
  const { data: bench = [] } = useAnalyzerBench();
  const { data, isLoading, isError, refetch } = useAnalyzerTesting({ analyzerId, date });
  const results = data?.results || [];
  const rows = only ? results.filter((r) => r.status === only) : results;

  return (
    <section aria-label="Listen-only results">
      <p className="op-intro">
        Values heard from analyzers set to Listen only. Compare them with the analyzer screen or
        printout. View only: nothing here reaches a patient&apos;s record.
      </p>
      <div className="op-filters">
        <label className="op-date">
          Day
          <input
            className="op-input"
            type="date"
            value={date}
            max={istToday()}
            onChange={(e) => setDate(e.target.value || istToday())}
          />
        </label>
        <Dropdown
          ariaLabel="Analyzer"
          value={analyzerId}
          options={[
            { value: "", label: "All analyzers" },
            ...bench.map((a) => ({ value: String(a.id), label: a.name })),
          ]}
          onChange={setAnalyzerId}
        />
        <Dropdown
          ariaLabel="Match status"
          value={only}
          options={[
            { value: "", label: `All results (${results.length})` },
            ...ORDER.map((key) => ({
              value: key,
              label: `${OUTCOME[key].label} (${data?.counts[key] ?? 0})`,
            })),
          ]}
          onChange={setOnly}
        />
        {data?.counts[HEARD_STATUS.NOT_MATCHED] ? (
          <button type="button" className="st-btn st-btn-g" disabled={busy} onClick={onRetry}>
            Try matching again
          </button>
        ) : null}
      </div>
      {isLoading ? (
        <div className="empty-note">Loading test results…</div>
      ) : isError ? (
        <div className="empty-note">
          Could not load the test results.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !rows.length ? (
        <div className="empty-note">
          {only
            ? "No results match this filter."
            : "Nothing was heard on this day. Results appear here when an analyzer is set to Listen only in Settings → Lab → Analyzers."}
        </div>
      ) : (
        <div className="ltablewrap">
          <table className="op-table arv-table" aria-label="Testing results">
            <thead>
              <tr>
                <th scope="col">Patient</th>
                <th scope="col">Tube</th>
                <th scope="col">Test</th>
                <th scope="col">Machine value</th>
                <th scope="col">Status</th>
                <th scope="col">Received</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((result) => (
                <ResultRow key={result.id} result={result} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.more ? (
        <p className="op-intro">
          Showing the latest {results.length} results. Pick one analyzer to see fewer.
        </p>
      ) : null}
    </section>
  );
}
