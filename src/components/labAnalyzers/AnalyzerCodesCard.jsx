import { useState } from "react";
import { Archive, Pencil } from "lucide-react";
import Dropdown from "../ui/Dropdown";
import FormField from "../ui/FormField";
import SearchBox from "../ui/SearchBox";
import ConfirmModal from "../ui/ConfirmModal";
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
import { dateTime, plural } from "./display";
import "./labAnalyzers.css";

const matches = (code, q) => {
  const term = q.trim().toLowerCase();
  if (!term) return true;
  return [code.hostCode, code.machineCode, code.testName].some((v) =>
    String(v || "")
      .toLowerCase()
      .includes(term),
  );
};

function CodeRow({ code, modelId, onRetire }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <tr>
        <td colSpan={7}>
          <CodeEditor modelId={modelId} code={code} onDone={() => setEditing(false)} />
        </td>
      </tr>
    );
  }
  return (
    <tr className={code.isActive ? "" : "fset__row--off"}>
      <td data-label="Host code">
        <strong>{code.hostCode}</strong>
      </td>
      <td data-label="Machine code">{code.machineCode || "—"}</td>
      <td data-label="Scribe test">
        {code.testName}
        {code.qualitative ? <div className="flow-muted">Reactive / non-reactive</div> : null}
      </td>
      <td data-label="Unit">
        {code.unit || "From analyzer"}
        {code.valueFactor !== 1 ? <div className="flow-muted">× {code.valueFactor}</div> : null}
      </td>
      <td data-label="Results">{code.resultCount}</td>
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
  const {
    data: codes = [],
    isLoading,
    isError,
    refetch,
  } = useAnalyzerCodes(model.id, { includeRetired: showRetired });
  const retire = useRetireAnalyzerCode();
  const shown = codes.filter((code) => matches(code, q));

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
    <div className="bill-stack">
      <div className="lan-toolbar">
        <SearchBox
          alwaysOpen
          value={q}
          onChange={setQ}
          label="Search codes"
          placeholder="Search by host code, machine code or test"
        />
        <label className="lan-check">
          <input
            type="checkbox"
            checked={showRetired}
            onChange={(e) => setShowRetired(e.target.checked)}
          />
          Show retired codes
        </label>
        <button
          type="button"
          className="flow-btn flow-btn-ghost"
          disabled={exporting || !codes.length}
          onClick={exportCsv}
        >
          {exporting ? "Exporting…" : "Export CSV"}
        </button>
      </div>
      {isLoading ? (
        <div className="fset__cardsub">Loading…</div>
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
          <table className="flow-table" aria-label={`${model.name} codes`}>
            <thead>
              <tr>
                <th>Host code</th>
                <th>Machine code</th>
                <th>Scribe test</th>
                <th>Unit</th>
                <th>Results</th>
                <th>Status</th>
                <th className="bill-items__actions-head">Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((code) => (
                <CodeRow key={code.id} code={code} modelId={model.id} onRetire={setRetiring} />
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
        <div className="fset__cardsub">
          No codes for {model.name} yet. Import the analyzer&apos;s code list below, or add codes
          one at a time.
        </div>
      )}
      <div className="fset__add">
        <div className="fset__addtitle">Add code</div>
        <CodeEditor key={model.id} modelId={model.id} onDone={() => {}} />
      </div>
      <div className="fset__add">
        <div className="fset__addtitle">Import codes from CSV</div>
        <CodeImport key={model.id} modelId={model.id} modelName={model.name} />
      </div>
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
      </div>
      <div className="fset__cardsub">
        Each code links what an analyzer model sends to a Scribe test. One code can fill several
        tests (e.g. morning and evening cortisol); the result goes to whichever is ordered on the
        tube. Editing a code that already has results keeps the old version for those results.
      </div>
      <FormField label="Analyzer model" className="lan-model">
        <Dropdown
          value={modelId}
          options={active.map((m) => ({
            value: String(m.id),
            label: `${m.vendor} ${m.name} (${plural(m.codeCount, "code")})`,
          }))}
          onChange={setModelId}
        />
      </FormField>
      {model ? <CodeList key={model.id} model={model} /> : null}
    </section>
  );
}
