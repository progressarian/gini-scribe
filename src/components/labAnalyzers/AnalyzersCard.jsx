import { useState } from "react";
import { Pencil, Power, PowerOff } from "lucide-react";
import FormField from "../ui/FormField";
import Dropdown from "../ui/Dropdown";
import ConfirmModal from "../ui/ConfirmModal";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import {
  useCreateAnalyzer,
  useSetAnalyzerActive,
  useUpdateAnalyzer,
} from "../../queries/hooks/useLabAnalyzers";
import {
  ANALYZER_MODE,
  ANALYZER_MODE_OPTIONS,
  BAUD_RATES,
  PARITIES,
  TRANSPORT,
  TRANSPORT_OPTIONS,
} from "../../../shared/labBridge";
import { lineText, linkLabel, linkTone, plural, seenText } from "./display";
import "./labAnalyzers.css";

const SERIAL_DEFAULTS = { baud: "9600", dataBits: "8", parity: "none", stopBits: "1" };

const EMPTY = {
  bridgeId: "",
  modelId: "",
  name: "",
  serialNo: "",
  section: "",
  transport: TRANSPORT.SERIAL,
  port: "",
  host: "",
  ...SERIAL_DEFAULTS,
  mode: ANALYZER_MODE.OFF,
};

const modeLabel = (mode) => ANALYZER_MODE_OPTIONS.find((o) => o.value === mode)?.label || mode;

const draftOf = (a) => ({
  bridgeId: String(a.bridgeId),
  modelId: String(a.modelId),
  name: a.name,
  serialNo: a.serialNo || "",
  section: a.section || "",
  transport: a.transport,
  port: a.port,
  host: a.host || "",
  baud: String(a.baud ?? SERIAL_DEFAULTS.baud),
  dataBits: String(a.dataBits ?? SERIAL_DEFAULTS.dataBits),
  parity: a.parity ?? SERIAL_DEFAULTS.parity,
  stopBits: String(a.stopBits ?? SERIAL_DEFAULTS.stopBits),
  mode: a.mode,
});

function problemsOf(draft, models) {
  const problems = {};
  if (!draft.bridgeId) problems.bridgeId = "Pick the bridge this analyzer is cabled to";
  if (!draft.modelId) problems.modelId = "Pick the analyzer model";
  if (draft.name.trim().length < 2) problems.name = "Enter a name, e.g. cobas e 411";
  if (draft.transport === TRANSPORT.SERIAL && !draft.port.trim()) {
    problems.port = "Enter the COM port, e.g. COM3";
  }
  if (draft.transport !== TRANSPORT.SERIAL && !/^\d{1,5}$/.test(draft.port.trim())) {
    problems.port = "Enter the network port number, e.g. 5000";
  }
  if (draft.transport === TRANSPORT.TCP_CLIENT && !draft.host.trim()) {
    problems.host = "Enter the analyzer's IP address";
  }
  if (draft.mode === ANALYZER_MODE.LISTEN && draft.transport !== TRANSPORT.SERIAL) {
    problems.mode = "Listen only needs a serial tap cable. Pick Serial, or another mode";
  }
  const model = models.find((m) => String(m.id) === draft.modelId);
  if (draft.mode === ANALYZER_MODE.HOST_QUERY && model && !model.supportsHostQuery) {
    problems.mode = `${model.name} cannot ask Scribe for orders. Use Results only`;
  }
  return problems;
}

const bodyOf = (draft) => {
  const serial = draft.transport === TRANSPORT.SERIAL;
  return {
    bridgeId: Number(draft.bridgeId),
    modelId: Number(draft.modelId),
    name: draft.name.trim(),
    serialNo: draft.serialNo.trim() || null,
    section: draft.section.trim() || null,
    transport: draft.transport,
    port: draft.port.trim(),
    host: draft.transport === TRANSPORT.TCP_CLIENT ? draft.host.trim() : null,
    baud: serial ? Number(draft.baud) : null,
    dataBits: serial ? Number(draft.dataBits) : null,
    parity: serial ? draft.parity : null,
    stopBits: serial ? Number(draft.stopBits) : null,
    mode: draft.mode,
  };
};

function AnalyzerFields({ draft, setDraft, problems, bridges, models }) {
  const set = (key) => (value) => setDraft({ ...draft, [key]: value });
  const typed = (key) => (e) => setDraft({ ...draft, [key]: e.target.value });
  const serial = draft.transport === TRANSPORT.SERIAL;
  return (
    <div className="bill-form lan-form lan-form--wide">
      <FormField label="Name" required error={problems.name}>
        <input
          className="jb-assign"
          maxLength={80}
          placeholder="e.g. cobas e 411"
          value={draft.name}
          onChange={typed("name")}
        />
      </FormField>
      <FormField label="Model" required error={problems.modelId}>
        <Dropdown
          value={draft.modelId}
          placeholder="Pick a model"
          options={models
            .filter((m) => m.isActive || String(m.id) === draft.modelId)
            .map((m) => ({ value: String(m.id), label: `${m.vendor} ${m.name}` }))}
          onChange={set("modelId")}
        />
      </FormField>
      <FormField label="Bridge" required error={problems.bridgeId}>
        <Dropdown
          value={draft.bridgeId}
          placeholder="Pick a bridge"
          options={bridges
            .filter((b) => b.isActive || String(b.id) === draft.bridgeId)
            .map((b) => ({ value: String(b.id), label: b.name }))}
          onChange={set("bridgeId")}
        />
      </FormField>
      <FormField label="Section">
        <input
          className="jb-assign"
          maxLength={60}
          placeholder="e.g. Immunoassay"
          value={draft.section}
          onChange={typed("section")}
        />
      </FormField>
      <FormField label="Serial number">
        <input
          className="jb-assign"
          maxLength={60}
          value={draft.serialNo}
          onChange={typed("serialNo")}
        />
      </FormField>
      <FormField label="Connection" required>
        <Dropdown
          value={draft.transport}
          options={TRANSPORT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          onChange={set("transport")}
        />
      </FormField>
      {draft.transport === TRANSPORT.TCP_CLIENT ? (
        <FormField label="Analyzer IP address" required error={problems.host}>
          <input
            className="jb-assign"
            maxLength={120}
            placeholder="e.g. 192.168.1.40"
            value={draft.host}
            onChange={typed("host")}
          />
        </FormField>
      ) : null}
      <FormField label={serial ? "COM port" : "Network port"} required error={problems.port}>
        <input
          className="jb-assign"
          maxLength={60}
          placeholder={serial ? "e.g. COM3" : "e.g. 5000"}
          value={draft.port}
          onChange={typed("port")}
        />
      </FormField>
      {serial ? (
        <>
          <FormField label="Baud rate" required>
            <Dropdown
              value={draft.baud}
              options={BAUD_RATES.map((b) => ({ value: String(b), label: String(b) }))}
              onChange={set("baud")}
            />
          </FormField>
          <FormField label="Data bits" required>
            <Dropdown
              value={draft.dataBits}
              options={["7", "8"].map((v) => ({ value: v, label: v }))}
              onChange={set("dataBits")}
            />
          </FormField>
          <FormField label="Parity" required>
            <Dropdown
              value={draft.parity}
              options={PARITIES.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))}
              onChange={set("parity")}
            />
          </FormField>
          <FormField label="Stop bits" required>
            <Dropdown
              value={draft.stopBits}
              options={["1", "2"].map((v) => ({ value: v, label: v }))}
              onChange={set("stopBits")}
            />
          </FormField>
        </>
      ) : null}
      <FormField
        label="Mode"
        required
        error={problems.mode}
        hint={ANALYZER_MODE_OPTIONS.find((o) => o.value === draft.mode)?.hint}
      >
        <Dropdown
          value={draft.mode}
          options={ANALYZER_MODE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          onChange={set("mode")}
        />
      </FormField>
    </div>
  );
}

const REPLYING = new Set([ANALYZER_MODE.RESULTS_ONLY, ANALYZER_MODE.HOST_QUERY]);

function stopsWhat(before, after) {
  if (REPLYING.has(after) && !REPLYING.has(before)) {
    return "The bridge starts replying to this analyzer. Disconnect any other program from this analyzer first, HealthRay included: two programs replying on one line can lose results. New results can then be verified into patient records.";
  }
  if (after === ANALYZER_MODE.LISTEN) {
    return "The bridge stops replying to this analyzer and only listens. New results are view only and cannot be verified. Another program must be connected to reply to the analyzer.";
  }
  if (after === ANALYZER_MODE.OFF) {
    return "The bridge closes this line: no results come in and the analyzer gets no orders.";
  }
  if (before === ANALYZER_MODE.HOST_QUERY && after === ANALYZER_MODE.RESULTS_ONLY) {
    return "The analyzer stops getting orders from Scribe. Staff must type the tests on the analyzer.";
  }
  return null;
}

function AnalyzerEditor({ initial, analyzer, bridges, models, onDone }) {
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(null);
  const create = useCreateAnalyzer();
  const update = useUpdateAnalyzer();
  const pending = create.isPending || update.isPending;
  const problems = touched ? problemsOf(draft, models) : {};

  const save = async () => {
    setError("");
    try {
      const saved = analyzer
        ? await update.mutateAsync({
            id: analyzer.id,
            ...bodyOf(draft),
            expectedUpdatedAt: analyzer.updatedAt,
          })
        : await create.mutateAsync(bodyOf(draft));
      toast(`${analyzer ? "Saved" : "Added"} ${saved.name} (${modeLabel(saved.mode)})`, "success");
      setConfirming(null);
      onDone();
    } catch (err) {
      setConfirming(null);
      setError(errorOf(err, "Could not save the analyzer"));
    }
  };

  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(problemsOf(draft, models)).length) return;
    const stops = analyzer ? stopsWhat(analyzer.mode, draft.mode) : null;
    if (stops && analyzer.isActive) setConfirming(stops);
    else save();
  };

  return (
    <form
      aria-label={analyzer ? `Edit ${analyzer.name}` : "Add analyzer"}
      onSubmit={submit}
      noValidate
    >
      <AnalyzerFields
        draft={draft}
        setDraft={setDraft}
        problems={problems}
        bridges={bridges}
        models={models}
      />
      {error ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bill-dialog__actions">
        {analyzer ? (
          <button type="button" className="flow-btn flow-btn-ghost" onClick={onDone}>
            Cancel
          </button>
        ) : null}
        <button type="submit" className="flow-btn flow-btn-primary" disabled={pending}>
          {pending ? "Saving…" : analyzer ? "Save analyzer" : "+ Add analyzer"}
        </button>
      </div>
      {confirming ? (
        <ConfirmModal
          open
          title={`Change ${analyzer.name} to ${modeLabel(draft.mode)}?`}
          message={confirming}
          confirmLabel={`Change to ${modeLabel(draft.mode)}`}
          busy={pending}
          onConfirm={save}
          onCancel={() => setConfirming(null)}
        />
      ) : null}
    </form>
  );
}

function AnalyzerRow({ analyzer, bridges, models, onToggle }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <tr>
        <td colSpan={7}>
          <AnalyzerEditor
            initial={draftOf(analyzer)}
            analyzer={analyzer}
            bridges={bridges}
            models={models}
            onDone={() => setEditing(false)}
          />
        </td>
      </tr>
    );
  }
  const live = analyzer.isActive && analyzer.mode !== ANALYZER_MODE.OFF;
  return (
    <tr className={analyzer.isActive ? "" : "fset__row--off"}>
      <td data-label="Analyzer">
        <strong>{analyzer.name}</strong>
        <div className="flow-muted">
          {analyzer.modelName}
          {analyzer.section ? ` · ${analyzer.section}` : ""}
        </div>
      </td>
      <td data-label="Bridge">{analyzer.bridgeName}</td>
      <td data-label="Line">{lineText(analyzer)}</td>
      <td data-label="Mode">{analyzer.isActive ? modeLabel(analyzer.mode) : "Turned off"}</td>
      <td data-label="Link">
        {live ? (
          <>
            <span className={`bill-status disc-status--${linkTone(analyzer.linkState)}`}>
              {linkLabel(analyzer.linkState)}
            </span>
            <div className="flow-muted">Last message: {seenText(analyzer.lastSeenAt)}</div>
          </>
        ) : (
          "—"
        )}
      </td>
      <td data-label="Waiting for review">
        {analyzer.pendingResults ? plural(analyzer.pendingResults, "result") : "None"}
      </td>
      <td data-label="" className="bill-items__actions">
        <button
          type="button"
          className="bill-icon-btn"
          aria-label={`Edit ${analyzer.name}`}
          title="Edit"
          onClick={() => setEditing(true)}
        >
          <Pencil size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="bill-icon-btn"
          aria-label={`${analyzer.isActive ? "Turn off" : "Turn on"} ${analyzer.name}`}
          title={analyzer.isActive ? "Turn off" : "Turn on"}
          onClick={() => onToggle(analyzer)}
        >
          {analyzer.isActive ? (
            <PowerOff size={15} aria-hidden="true" />
          ) : (
            <Power size={15} aria-hidden="true" />
          )}
        </button>
      </td>
    </tr>
  );
}

export default function AnalyzersCard({ analyzers, bridges, models }) {
  const [confirming, setConfirming] = useState(null);
  const [error, setError] = useState("");
  const [addKey, setAddKey] = useState(0);
  const setActive = useSetAnalyzerActive();

  const toggle = async (analyzer) => {
    setError("");
    try {
      await setActive.mutateAsync({
        id: analyzer.id,
        isActive: !analyzer.isActive,
        expectedUpdatedAt: analyzer.updatedAt,
      });
      toast(`${analyzer.name} turned ${analyzer.isActive ? "off" : "on"}`, "success");
      setConfirming(null);
    } catch (err) {
      setError(errorOf(err, "Could not change the analyzer"));
    }
  };

  return (
    <section className="flow-card bill-stack" aria-label="Analyzers">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Analyzers</h2>
        <span className="fset__count">{analyzers.filter((a) => a.isActive).length}</span>
      </div>
      <div className="fset__cardsub">
        Each analyzer is cabled to one bridge. Start a new machine on Results only; switch to Host
        query once its codes are loaded and results have matched for a week.
      </div>
      {analyzers.length ? (
        <div className="fset__scroll">
          <table className="flow-table" aria-label="Analyzers">
            <thead>
              <tr>
                <th>Analyzer</th>
                <th>Bridge</th>
                <th>Line</th>
                <th>Mode</th>
                <th>Link</th>
                <th>Waiting for review</th>
                <th className="bill-items__actions-head">Actions</th>
              </tr>
            </thead>
            <tbody>
              {analyzers.map((analyzer) => (
                <AnalyzerRow
                  key={analyzer.id}
                  analyzer={analyzer}
                  bridges={bridges}
                  models={models}
                  onToggle={(a) => (a.isActive ? setConfirming(a) : toggle(a))}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="fset__cardsub">No analyzers yet. Add one below.</div>
      )}
      {error && !confirming ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="fset__add">
        <div className="fset__addtitle">Add analyzer</div>
        {bridges.some((b) => b.isActive) ? (
          <AnalyzerEditor
            key={addKey}
            initial={EMPTY}
            bridges={bridges}
            models={models}
            onDone={() => setAddKey((k) => k + 1)}
          />
        ) : (
          <div className="fset__cardsub">Add a bridge first; every analyzer is cabled to one.</div>
        )}
      </div>
      {confirming ? (
        <ConfirmModal
          open
          title={`Turn off ${confirming.name}?`}
          message={`The bridge closes ${lineText(confirming)}. ${confirming.name} stops sending results to Scribe${
            confirming.mode === ANALYZER_MODE.HOST_QUERY ? " and stops getting orders" : ""
          }. You can turn it back on later.`}
          confirmLabel="Turn off"
          busy={setActive.isPending}
          error={error || null}
          onConfirm={() => toggle(confirming)}
          onCancel={() => {
            setConfirming(null);
            setError("");
          }}
        />
      ) : null}
    </section>
  );
}
