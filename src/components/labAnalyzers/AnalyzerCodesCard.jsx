import { useState } from "react";
import { Archive, Pencil, X } from "lucide-react";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import SearchBox from "../ui/SearchBox";
import ConfirmModal from "../ui/ConfirmModal";
import InfoTip from "../ui/InfoTip.jsx";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import { downloadFile } from "../../lib/downloadBlob";
import {
  analyzerCodesCsvUrl,
  useAnalyzerCodes,
  useRetireAnalyzerCode,
} from "../../queries/hooks/useLabAnalyzers";
import CodeEditor from "./CodeEditor";
import CodeImport from "./CodeImport";
import IgnoredCodes from "./IgnoredCodes";
import { isCalculatedCode } from "../../../shared/labBridge";
import { dateTime, plural } from "./display";
import TableLoading from "../ui/TableLoading";
import "./labAnalyzers.css";

const matches = (code, q) => {
  const term = q.trim().toLowerCase();
  if (!term) return true;
  return [code.hostCode, code.machineCode, code.testName, ...code.reportNames].some((v) =>
    String(v || "")
      .toLowerCase()
      .includes(term),
  );
};

function CodeRow({ code, modelId, modelCode, onRetire, repeat, showStatus }) {
  const [editing, setEditing] = useState(false);
  const columns = showStatus ? 7 : 6;
  if (editing) {
    return (
      <tr>
        <td colSpan={columns}>
          <CodeEditor modelId={modelId} code={code} onDone={() => setEditing(false)} />
        </td>
      </tr>
    );
  }
  const rowClass = [
    code.isActive ? "" : "fset__row--off",
    repeat ? "lan-row--repeat" : "lan-row--group",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <tr className={rowClass}>
      <td data-label="Host code" className="lan-code">
        <strong>{code.hostCode}</strong>
      </td>
      <td data-label="Machine code" className="lan-code">
        {code.machineCode || "—"}
      </td>
      <td data-label="Scribe test">
        <div className="lan-test">{code.testName}</div>
        <div className="lan-test__report">
          {code.reportNames.length ? code.reportNames.join(" · ") : "Not on a report"}
          {code.qualitative ? " · Reactive / non-reactive" : ""}
          {isCalculatedCode(modelCode, code.hostCode)
            ? " · Calculated by the analyzer: read as a result, never ordered"
            : ""}
        </div>
      </td>
      <td data-label="Unit">
        {code.unit || <span className="flow-muted">From analyzer</span>}
        {code.valueFactor !== 1 ? <div className="flow-muted">× {code.valueFactor}</div> : null}
      </td>
      <td data-label="Results" className="lan-num">
        {code.resultCount}
      </td>
      {showStatus ? (
        <td data-label="Status">
          {code.isActive ? (
            <span className="bill-status disc-status--on">In use</span>
          ) : (
            <>
              <span className="bill-status disc-status--off">Retired</span>
              <div className="flow-muted">{dateTime(code.retiredAt)}</div>
            </>
          )}
        </td>
      ) : null}
      <td data-label="" className="bill-items__actions">
        {code.isActive ? (
          <>
            <button
              type="button"
              className="bill-icon-btn"
              aria-label={`Edit code ${code.hostCode}`}
              title="Edit"
              onClick={() => setEditing(true)}
            >
              <Pencil size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="bill-icon-btn"
              aria-label={`Retire code ${code.hostCode}`}
              title="Retire"
              onClick={() => onRetire(code)}
            >
              <Archive size={15} aria-hidden="true" />
            </button>
          </>
        ) : null}
      </td>
    </tr>
  );
}

function CodeList({ model }) {
  const [q, setQ] = useState("");
  const [showRetired, setShowRetired] = useState(false);
  const [retiring, setRetiring] = useState(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [panel, setPanel] = useState(null);
  const {
    data: codes = [],
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useAnalyzerCodes(model.id, { includeRetired: showRetired });
  const retire = useRetireAnalyzerCode();
  const shown = codes.filter((code) => matches(code, q));
  const active = codes.filter((code) => code.isActive);
  const hostCodes = new Set(active.map((code) => code.hostCode)).size;
  const results = codes.reduce((sum, code) => sum + (code.resultCount || 0), 0);
  const toggle = (name) => setPanel(panel === name ? null : name);

  const confirmRetire = async () => {
    setError("");
    try {
      await retire.mutateAsync({ id: retiring.id });
      toast(`Code ${retiring.hostCode} retired`, "success");
      setRetiring(null);
    } catch (err) {
      setError(errorOf(err, "Could not retire the code"));
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadFile(analyzerCodesCsvUrl(model.id), `${model.code}-codes.csv`);
    } catch (err) {
      toast(err.message || "The download failed. Try again.", "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="lan-list">
      <ul className="lan-stats" aria-label={`${model.name} code summary`}>
        <li>
          <strong>{hostCodes}</strong> host {hostCodes === 1 ? "code" : "codes"}
        </li>
        <li>
          <strong>{active.length}</strong> test {active.length === 1 ? "link" : "links"}
        </li>
        <li>
          <strong>{results}</strong> {results === 1 ? "result" : "results"} received
        </li>
      </ul>
      <div className="lan-toolbar">
        <SearchBox
          alwaysOpen
          value={q}
          onChange={setQ}
          label="Search codes"
          placeholder="Search by host code, machine code, test or report"
        />
        <label className="lan-check">
          <input
            type="checkbox"
            checked={showRetired}
            onChange={(e) => setShowRetired(e.target.checked)}
          />
          Show retired codes
        </label>
        <div className="lan-toolbar__actions">
          <button
            type="button"
            className="flow-btn flow-btn-ghost"
            disabled={exporting || !codes.length}
            onClick={exportCsv}
          >
            {exporting ? "Exporting…" : "Export CSV"}
          </button>
          <button
            type="button"
            className="flow-btn flow-btn-ghost"
            aria-expanded={panel === "import"}
            aria-controls="lan-panel-import"
            onClick={() => toggle("import")}
          >
            Import CSV
          </button>
          <button
            type="button"
            className="flow-btn flow-btn-primary"
            aria-expanded={panel === "add"}
            aria-controls="lan-panel-add"
            onClick={() => toggle("add")}
          >
            + Add code
          </button>
        </div>
      </div>
      {panel === "add" ? (
        <section id="lan-panel-add" className="lan-panel" aria-label="Add code">
          <div className="lan-panel__head">
            <h3 className="lan-panel__title">Add code</h3>
            <button
              type="button"
              className="bill-icon-btn"
              aria-label="Close add code"
              onClick={() => setPanel(null)}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <CodeEditor key={model.id} modelId={model.id} onDone={() => {}} />
        </section>
      ) : null}
      {panel === "import" ? (
        <section id="lan-panel-import" className="lan-panel" aria-label="Import codes from CSV">
          <div className="lan-panel__head">
            <div className="info-tip-row">
              <h3 className="lan-panel__title">Import codes from CSV</h3>
              <InfoTip label="the CSV columns">
                Columns: host_code, machine_code, test_name, unit, value_factor, qualitative, loinc,
                test_id. Only host_code and a test name or test id are needed; use test_id when two
                catalogue tests share a name. Choosing a file shows what will change; nothing is
                saved until you press Import.
              </InfoTip>
            </div>
            <button
              type="button"
              className="bill-icon-btn"
              aria-label="Close import"
              onClick={() => setPanel(null)}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <CodeImport key={model.id} modelId={model.id} modelName={model.name} />
        </section>
      ) : null}
      {isLoading ? (
        <LoadingRows label="Loading the codes…" type="table" rows={6} />
      ) : isError ? (
        <div className="fset__cardsub">
          Could not load the codes.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => refetch()}
          >
            Try again
          </button>
        </div>
      ) : shown.length ? (
        <div className="fset__scroll">
          <TableLoading loading={isFetching} />
          <table className="flow-table lan-codes" aria-label={`${model.name} codes`}>
            <thead>
              <tr>
                <th scope="col">Host code</th>
                <th scope="col">Machine code</th>
                <th scope="col">Scribe test · report</th>
                <th scope="col">Unit</th>
                <th scope="col" className="lan-num">
                  Results
                </th>
                {showRetired ? <th scope="col">Status</th> : null}
                <th scope="col" className="bill-items__actions-head">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((code, index) => (
                <CodeRow
                  key={code.id}
                  code={code}
                  modelId={model.id}
                  modelCode={model.code}
                  onRetire={setRetiring}
                  showStatus={showRetired}
                  repeat={index > 0 && shown[index - 1].hostCode === code.hostCode}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : codes.length ? (
        <div className="fset__cardsub">
          No code matches “{q.trim()}”.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => setQ("")}
          >
            Clear search
          </button>
        </div>
      ) : (
        <div className="lan-empty">
          <p>
            <strong>No codes for {model.name} yet.</strong>
          </p>
          <p className="flow-muted">
            Import the analyzer&apos;s code list, or add codes one at a time.
          </p>
          <div className="lan-toolbar__actions">
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              onClick={() => setPanel("import")}
            >
              Import CSV
            </button>
            <button
              type="button"
              className="flow-btn flow-btn-primary"
              onClick={() => setPanel("add")}
            >
              + Add code
            </button>
          </div>
        </div>
      )}
      <section className="lan-ignored" aria-label="Ignored codes">
        <div className="info-tip-row">
          <h3 className="lan-panel__title">Ignored codes</h3>
          <InfoTip label="ignored codes">
            Values {model.name} sends that no Scribe test uses (research items, extra parameters).
            They are dropped without review instead of waiting in the unmatched list. A code mapped
            to a test cannot be ignored.
          </InfoTip>
        </div>
        <IgnoredCodes key={model.id} model={model} />
      </section>
      {retiring ? (
        <ConfirmModal
          open
          title={`Retire code ${retiring.hostCode}?`}
          message={`Results ${model.name} sends with code ${retiring.hostCode} will no longer fill ${retiring.testName}; they will wait in the unmatched list instead.${
            retiring.resultCount
              ? ` The ${plural(retiring.resultCount, "result")} already received keep this mapping.`
              : ""
          }`}
          confirmLabel="Retire code"
          busy={retire.isPending}
          error={error || null}
          onConfirm={confirmRetire}
          onCancel={() => {
            setRetiring(null);
            setError("");
          }}
        />
      ) : null}
    </div>
  );
}

export default function AnalyzerCodesCard({ models }) {
  const active = models.filter((m) => m.isActive);
  const [modelId, setModelId] = useState(active[0] ? String(active[0].id) : "");
  const model = models.find((m) => String(m.id) === modelId);
  return (
    <section className="flow-card bill-stack" aria-label="Analyzer codes">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Analyzer codes</h2>
        <InfoTip label="analyzer codes">
          Links the code each analyzer sends to a Scribe test. One code can fill several tests; the
          result goes to whichever is ordered on the tube. Editing a code that already has results
          keeps the old version for those results.
        </InfoTip>
      </div>
      <div className="lan-models" role="group" aria-label="Analyzer model">
        {active.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`lan-models__item${String(m.id) === modelId ? " lan-models__item--on" : ""}`}
            aria-pressed={String(m.id) === modelId}
            onClick={() => setModelId(String(m.id))}
          >
            <span className="lan-models__name">
              {m.vendor} {m.name}
            </span>
            <span className="lan-models__count">{plural(m.codeCount, "code")}</span>
          </button>
        ))}
      </div>
      {model ? <CodeList key={model.id} model={model} /> : null}
    </section>
  );
}
