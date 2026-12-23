import { useState } from "react";
import { Pencil } from "lucide-react";
import Checkbox from "../../ui/Checkbox";
import ConfirmModal from "../../ui/ConfirmModal";
import InfoTip from "../../ui/InfoTip";
import LoadingRows from "../LoadingRows";
import AnalyzerFilters from "./AnalyzerFilters";
import ReasonField from "./ReasonField";
import {
  useIgnoreAnalyzerCodes,
  useAnalyzerMessages,
  useAnalyzerQc,
  useAnalyzerResultHistory,
  useAnalyzerReview,
  useRejectAnalyzerResults,
  useRetryUnmatchedResults,
  useVerifyAnalyzerResults,
} from "../../../queries/hooks/useLabAnalyzers";
import { MATCH_METHOD_LABELS } from "../../../../shared/labBridge";
import AnalyzerMessages from "./AnalyzerMessages";
import AnalyzerScansView from "./AnalyzerScansView";
import AnalyzerSendsView from "./AnalyzerSendsView";
import EditValueDialog from "./EditValueDialog";
import LinkTubeDialog from "./LinkTubeDialog";
import { istToday, time, valueText } from "./analyzerDisplay";
import "./AnalyzerReviewPanel.css";

const FLAG = {
  HH: { label: "Critical high", tone: "crit" },
  LL: { label: "Critical low", tone: "crit" },
  H: { label: "High", tone: "warn" },
  L: { label: "Low", tone: "warn" },
  N: { label: "Normal", tone: "ok" },
};

const INSTRUMENT_FLAG = {
  A: { label: "Analyzer error", tone: "crit" },
  W: { label: "Low reliability", tone: "warn" },
  ">": { label: "Outside linear range", tone: "warn" },
  HH: { label: "Analyzer panic high", tone: "crit" },
  LL: { label: "Analyzer panic low", tone: "crit" },
};

const MODES = [
  { key: "review", label: "Waiting for review" },
  { key: "sends", label: "Orders sent" },
  { key: "scans", label: "Scans" },
  { key: "qc", label: "QC" },
];

const MODE_INFO = {
  review:
    "Check each value against the tube and the analyzer before verifying. Verified results go to the patient's record; critical values are marked in red. Press Edit to correct a value that does not match the analyzer.",
  sends:
    "Printing a label sends the tube's tests to its machine. Adding a test sends nothing until the label is printed again.",
  scans:
    "Every tube an analyzer scanned, and the tests Scribe sent back. While the lab PC is offline it answers from its saved copy, and those scans are not listed.",
  qc: "Control runs sent by the analyzers. These never reach a patient's record.",
};

const cautionOf = (result) =>
  ["W", ">"].includes(result.instrumentFlag) ? INSTRUMENT_FLAG[result.instrumentFlag].label : null;

const errorOf = (e, fallback) => e?.response?.data?.error || fallback;

function FlagPill({ result }) {
  const flag = FLAG[result.flag];
  if (!flag) return <span className="arv-muted">No range</span>;
  return <span className={`arv-flag arv-flag--${flag.tone}`}>{flag.label}</span>;
}

function InstrumentFlag({ result }) {
  const flag = INSTRUMENT_FLAG[result.instrumentFlag];
  if (!flag) return null;
  return (
    <div>
      <span className={`arv-flag arv-flag--${flag.tone}`}>{flag.label}</span>
    </div>
  );
}

function History({ id }) {
  const { data = [], isLoading, isError } = useAnalyzerResultHistory(id);
  if (isLoading) return <LoadingRows type="lines" rows={2} label="Loading earlier runs" />;
  if (isError) return <div className="arv-muted">Could not load the earlier runs.</div>;
  return (
    <ol className="arv-history" aria-label="All runs of this test on this tube">
      {data.map((run) => (
        <li key={run.id}>
          {valueText(run)} {run.unit || ""} · {run.analyzerName} ·{" "}
          {time(run.measuredAt || run.receivedAt)} ·{" "}
          {run.status === "superseded" ? "replaced by a rerun" : run.status}
        </li>
      ))}
    </ol>
  );
}

function ResultRow({ result, checked, onCheck, onEdit, busy }) {
  const [showRuns, setShowRuns] = useState(false);
  return (
    <>
      <tr className={result.blocked ? "arv-row--blocked" : result.critical ? "arv-row--crit" : ""}>
        <td>
          <Checkbox
            checked={checked}
            onChange={(on) => onCheck(result.id, on)}
            aria-label={`Select ${result.testName}`}
          />
        </td>
        <td>
          <strong>{result.testName}</strong>
          <div className="arv-muted">Code {result.hostCode}</div>
        </td>
        <td className={`arv-value${result.critical ? " arv-value--crit" : ""}`}>
          {valueText(result)} <span className="arv-muted">{result.unit || ""}</span>{" "}
          <button
            type="button"
            className="st-btn st-btn-g arv-edit"
            aria-label={`Edit ${result.testName}`}
            disabled={busy}
            onClick={() => onEdit(result)}
          >
            <Pencil size={12} aria-hidden="true" /> Edit
          </button>
          {result.blocked ? <div className="arv-alarm">{result.blocked}</div> : null}
        </td>
        <td>{result.refRange || "—"}</td>
        <td>
          <FlagPill result={result} />
          <InstrumentFlag result={result} />
          {result.alarms.length ? (
            <div className="arv-alarm">Analyzer alarm: {result.alarms.join(", ")}</div>
          ) : null}
          {result.overrideReason ? (
            <div className="arv-muted">Verified anyway: {result.overrideReason}</div>
          ) : null}
        </td>
        <td>
          {result.rerun || result.earlierRuns ? (
            <button
              type="button"
              className="st-btn st-btn-g"
              aria-expanded={showRuns}
              onClick={() => setShowRuns(!showRuns)}
            >
              Rerun · {result.earlierRuns} earlier
            </button>
          ) : (
            <span className="arv-muted">First run</span>
          )}
        </td>
        <td>
          {result.analyzerName}
          <div className="arv-muted">{time(result.measuredAt || result.receivedAt)}</div>
        </td>
      </tr>
      {showRuns ? (
        <tr>
          <td />
          <td colSpan={6}>
            <History id={result.id} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function TubeCard({ tube, onVerify, onReject, onEdit, busy }) {
  const [selected, setSelected] = useState(() => new Set());
  const check = (id, on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const ids = tube.results.map((r) => r.id);
  const picked = ids.filter((id) => selected.has(id));
  const pickedBlocked = tube.results.filter((r) => r.blocked && selected.has(r.id)).length;
  const pickedAlarmed = tube.results.filter(
    (r) => !r.blocked && r.alarm && selected.has(r.id),
  ).length;
  const critical = tube.results.filter((r) => r.critical).length;
  const who = tube.patient;
  return (
    <section className="arv-tube" aria-label={`Tube ${tube.accession} for ${who.name}`}>
      <header className="arv-tube__head">
        <div>
          <div className="op-name">{who.name}</div>
          <div className="op-sub">
            File {who.fileNo || "—"} · Health ID {who.healthId || "—"} ·{" "}
            {[who.age && `${who.age} y`, who.sex].filter(Boolean).join(" / ") ||
              "Age/sex not recorded"}
          </div>
        </div>
        <div className="arv-tube__ids">
          <span>
            Tube <strong>{tube.accession}</strong>
          </span>
          {MATCH_METHOD_LABELS[tube.matchMethod] ? (
            <span className="arv-flag arv-flag--warn">{MATCH_METHOD_LABELS[tube.matchMethod]}</span>
          ) : null}
          {critical ? <span className="arv-flag arv-flag--crit">{critical} critical</span> : null}
        </div>
      </header>
      {tube.warnings?.length ? (
        <div className="arv-warnings">
          <strong>Notes on this sample</strong>
          <ul aria-label={`Notes for tube ${tube.accession}`}>
            {tube.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="ltablewrap">
        <table className="op-table arv-table" aria-label={`Results on tube ${tube.accession}`}>
          <thead>
            <tr>
              <th scope="col">
                <Checkbox
                  checked={picked.length === ids.length}
                  indeterminate={picked.length > 0 && picked.length < ids.length}
                  onChange={(on) => setSelected(on ? new Set(ids) : new Set())}
                  aria-label={`Select every result on tube ${tube.accession}`}
                />
              </th>
              <th scope="col">Test</th>
              <th scope="col">Result</th>
              <th scope="col">Range</th>
              <th scope="col">Flag</th>
              <th scope="col">Runs</th>
              <th scope="col">Analyzer</th>
            </tr>
          </thead>
          <tbody>
            {tube.results.map((result) => (
              <ResultRow
                key={result.id}
                result={result}
                checked={selected.has(result.id)}
                onCheck={check}
                onEdit={(item) => onEdit(tube, item)}
                busy={busy}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="arv-tube__actions">
        {pickedBlocked ? (
          <span className="arv-alarm" role="status">
            {pickedBlocked} selected {pickedBlocked === 1 ? "result" : "results"} cannot be verified
            — see the reason in red, then reject or rerun
          </span>
        ) : pickedAlarmed ? (
          <span className="arv-alarm" role="status">
            {pickedAlarmed} selected {pickedAlarmed === 1 ? "result has" : "results have"} an
            analyzer alarm — verifying needs a reason
          </span>
        ) : null}
        <button
          type="button"
          className="st-btn st-btn-g"
          disabled={busy || !picked.length}
          onClick={() => onReject(tube, picked)}
        >
          Reject selected
        </button>
        <button
          type="button"
          className="st-btn st-btn-grn"
          disabled={busy || !picked.length || pickedBlocked > 0}
          onClick={() => onVerify(tube, picked)}
        >
          Verify {picked.length ? `${picked.length} selected` : "selected"}
        </button>
      </div>
    </section>
  );
}

function UnmatchedList({ tubes, onReject, onRetry, onIgnore, onLink, busy }) {
  if (!tubes.length) return null;
  return (
    <section className="arv-unmatched" aria-label="Results Scribe could not match">
      <div className="arv-unmatched__head">
        <h3>Could not match ({tubes.reduce((n, t) => n + t.results.length, 0)})</h3>
        <InfoTip label="results that could not be matched">
          Add the missing code in Settings → Lab → Codes &amp; ignored codes, link the tube to its
          patient, or rerun it with the right barcode. Then try matching again. Reject results that
          should never reach a patient record.
        </InfoTip>
        <button type="button" className="st-btn st-btn-g" disabled={busy} onClick={onRetry}>
          Try matching again
        </button>
      </div>
      <div className="ltablewrap">
        <table className="op-table arv-table" aria-label="Unmatched results">
          <thead>
            <tr>
              <th scope="col">Tube</th>
              <th scope="col">Code</th>
              <th scope="col">Value</th>
              <th scope="col">Why</th>
              <th scope="col">Analyzer</th>
              <th scope="col" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {tubes.flatMap((tube) =>
              tube.results.map((r, index) => (
                <tr key={r.id}>
                  <td>
                    {tube.accession}
                    {tube.patient ? <div className="arv-muted">{tube.patient.name}</div> : null}
                    {index === 0 && !tube.patient && onLink ? (
                      <div>
                        <button
                          type="button"
                          className="st-btn st-btn-g"
                          disabled={busy}
                          onClick={() => onLink(tube)}
                        >
                          Link to patient
                        </button>
                      </div>
                    ) : null}
                  </td>
                  <td>{r.hostCode}</td>
                  <td>
                    {valueText(r)} {r.unit || ""}
                  </td>
                  <td>{r.reason}</td>
                  <td>
                    {r.analyzerName}
                    <div className="arv-muted">{time(r.receivedAt)}</div>
                  </td>
                  <td className="arv-row-actions">
                    <button
                      type="button"
                      className="st-btn st-btn-g"
                      disabled={busy}
                      onClick={() => onReject(tube, [r.id])}
                    >
                      Reject
                    </button>
                    {onIgnore && !r.codeMapped ? (
                      <button
                        type="button"
                        className="st-btn st-btn-g"
                        disabled={busy}
                        onClick={() => onIgnore(r)}
                      >
                        Ignore code {r.hostCode}
                      </button>
                    ) : null}
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function QcView() {
  const [date, setDate] = useState(istToday());
  const [analyzerId, setAnalyzerId] = useState("");
  const { data: rows = [], isLoading, isError, refetch } = useAnalyzerQc({ analyzerId, date });
  return (
    <section aria-label="Quality control runs">
      <AnalyzerFilters
        date={date}
        onDate={setDate}
        analyzerId={analyzerId}
        onAnalyzer={setAnalyzerId}
      />
      {isLoading ? (
        <LoadingRows rows={4} label="Loading QC runs" />
      ) : isError ? (
        <div className="empty-note">
          Could not load the QC runs.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !rows.length ? (
        <div className="empty-note">No QC runs came in on this day.</div>
      ) : (
        <div className="ltablewrap">
          <table className="op-table arv-table" aria-label="QC runs">
            <thead>
              <tr>
                <th scope="col">Analyzer</th>
                <th scope="col">Control</th>
                <th scope="col">Test</th>
                <th scope="col">Value</th>
                <th scope="col">Analyzer flag</th>
                <th scope="col">Time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((q) => (
                <tr key={q.id}>
                  <td>{q.analyzerName}</td>
                  <td>{q.controlName}</td>
                  <td>{q.testName || `Code ${q.hostCode}`}</td>
                  <td>
                    {valueText(q)} {q.unit || ""}
                    {q.alarms.length ? (
                      <div className="arv-alarm">{q.alarms.join(", ")}</div>
                    ) : null}
                  </td>
                  <td>{q.instrumentFlag || "—"}</td>
                  <td>{time(q.measuredAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function AnalyzerReviewPanel({ onToast, canIgnore = false }) {
  const [mode, setMode] = useState("review");
  const [confirm, setConfirm] = useState(null);
  const [linkTube, setLinkTube] = useState(null);
  const [editing, setEditing] = useState(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const { data, isLoading, isError, refetch } = useAnalyzerReview();
  const messageCount = useAnalyzerMessages().data?.length ?? 0;
  const verify = useVerifyAnalyzerResults();
  const reject = useRejectAnalyzerResults();
  const retry = useRetryUnmatchedResults();
  const ignore = useIgnoreAnalyzerCodes();
  const busy = verify.isPending || reject.isPending || retry.isPending || ignore.isPending;
  const tubes = data?.tubes || [];
  const matched = tubes.filter((t) => t.patient && t.results.some((r) => r.status === "pending"));
  const unmatched = tubes
    .map((t) => ({ ...t, results: t.results.filter((r) => r.status === "unmatched") }))
    .filter((t) => t.results.length);
  const pendingOnly = matched.map((t) => ({
    ...t,
    results: t.results.filter((r) => r.status === "pending"),
  }));

  const close = () => {
    setConfirm(null);
    setReason("");
    setError("");
  };

  const run = async () => {
    setError("");
    try {
      if (confirm.kind === "verify") {
        const out = await verify.mutateAsync({
          ids: confirm.ids,
          overrideReason: alarmed.length ? reason.trim() : undefined,
        });
        const finished = out.completed?.length
          ? " Every test on the order has a result — report marked complete."
          : " Other tests on the order are still waiting for results.";
        onToast?.(
          out.skipped.length
            ? `${out.verified} verified. ${out.skipped.length} not saved: ${out.skipped[0].reason}`
            : `${out.verified} result${out.verified === 1 ? "" : "s"} verified for ${confirm.tube.patient.name}.${finished}`,
        );
      } else if (confirm.kind === "ignore") {
        const out = await ignore.mutateAsync({
          modelId: confirm.result.modelId,
          hostCodes: [confirm.result.hostCode],
          reason: reason.trim() || null,
        });
        onToast?.(
          `Code ${confirm.result.hostCode} is now ignored. ${out.closedUnmatched} waiting result${out.closedUnmatched === 1 ? "" : "s"} closed.`,
        );
      } else {
        await reject.mutateAsync({ ids: confirm.ids, reason: reason.trim() });
        onToast?.(`${confirm.ids.length} result${confirm.ids.length === 1 ? "" : "s"} rejected`);
      }
      close();
    } catch (err) {
      setError(errorOf(err, "That did not go through. Try again."));
    }
  };

  const onRetry = async () => {
    try {
      const out = await retry.mutateAsync();
      onToast?.(
        out.resolved ? `${out.resolved} result(s) matched` : "Nothing new could be matched yet",
      );
    } catch (err) {
      onToast?.(errorOf(err, "Could not retry the matching"));
    }
  };

  const confirmTube = confirm?.tube;
  const names = confirmTube
    ? confirmTube.results
        .filter((r) => confirm.ids.includes(r.id))
        .map((r) => {
          const caution = cautionOf(r);
          return {
            id: r.id,
            text: `${r.testName || `Code ${r.hostCode}`} ${valueText(r)}${caution ? ` — analyzer says: ${caution}` : ""}`,
            caution,
            critical: r.critical ? r : null,
          };
        })
    : [];
  const cautions = names.filter((n) => n.caution).length;
  const criticals = names.filter((n) => n.critical).length;
  const alarmed =
    confirm?.kind === "verify"
      ? confirmTube.results.filter((r) => confirm.ids.includes(r.id) && r.alarm)
      : [];

  return (
    <section className="cx-panel arv-panel" aria-label="Analyzer results">
      <div className="arv-bar">
        <div className="arv-modes" role="tablist" aria-label="Analyzer results view">
          {MODES.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              className={`arv-mode${mode === key ? " on" : ""}`}
              onClick={() => setMode(key)}
            >
              {label}
              {key === "review" ? (
                <span className="st-tab-n">
                  {data ? data.counts.pending + data.counts.unmatched + messageCount : "…"}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <InfoTip label={MODES.find((item) => item.key === mode).label}>{MODE_INFO[mode]}</InfoTip>
      </div>
      {mode === "sends" ? (
        <AnalyzerSendsView onToast={onToast} />
      ) : mode === "scans" ? (
        <AnalyzerScansView />
      ) : mode === "qc" ? (
        <QcView />
      ) : null}
      {mode === "review" ? <AnalyzerMessages onToast={onToast} /> : null}
      {mode !== "review" ? null : isLoading ? (
        <LoadingRows rows={4} label="Loading analyzer results" />
      ) : isError ? (
        <div className="empty-note">
          Could not load the analyzer results.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !pendingOnly.length && !unmatched.length ? (
        <div className="empty-note">
          No analyzer results are waiting. Results appear here as soon as an analyzer sends them;
          nothing reaches a patient&apos;s record until it is verified.
        </div>
      ) : (
        <>
          {pendingOnly.map((tube) => (
            <TubeCard
              key={tube.accession}
              tube={tube}
              busy={busy}
              onVerify={(t, ids) => setConfirm({ kind: "verify", tube: t, ids })}
              onReject={(t, ids) => setConfirm({ kind: "reject", tube: t, ids })}
              onEdit={(t, result) => setEditing({ tube: t, result })}
            />
          ))}
          <UnmatchedList
            tubes={unmatched}
            busy={busy}
            onRetry={onRetry}
            onReject={(t, ids) => setConfirm({ kind: "reject", tube: t, ids })}
            onLink={setLinkTube}
            onIgnore={
              canIgnore
                ? (result) =>
                    setConfirm({
                      kind: "ignore",
                      result,
                      tube: unmatched.find((t) => t.results.includes(result)),
                      ids: [result.id],
                    })
                : null
            }
          />
          {data.total > tubes.length ? (
            <p className="op-intro">
              Showing the oldest {tubes.length} of {data.total} tubes. Verify these to see the rest.
            </p>
          ) : null}
        </>
      )}
      {confirm ? (
        <ConfirmModal
          open
          variant={confirm.kind === "verify" ? "brand" : "danger"}
          title={
            confirm.kind === "verify"
              ? `Verify ${confirm.ids.length} result${confirm.ids.length === 1 ? "" : "s"} for ${confirmTube.patient.name}?`
              : confirm.kind === "ignore"
                ? `Ignore code ${confirm.result.hostCode} from now on?`
                : `Reject ${confirm.ids.length} result${confirm.ids.length === 1 ? "" : "s"}?`
          }
          confirmLabel={
            confirm.kind === "verify"
              ? alarmed.length
                ? "Verify anyway"
                : "Verify"
              : confirm.kind === "ignore"
                ? "Ignore code"
                : "Reject"
          }
          confirmDisabled={
            (confirm.kind === "reject" || alarmed.length > 0) && reason.trim().length < 3
          }
          busy={busy}
          error={error || null}
          onConfirm={run}
          onCancel={close}
          message={
            <div className="arv-confirm">
              <p>
                Tube <strong>{confirmTube.accession}</strong>
                {confirmTube.patient
                  ? ` · ${confirmTube.patient.name} · Health ID ${confirmTube.patient.healthId || "—"}`
                  : ""}
              </p>
              <ul>
                {names.map((n) => (
                  <li key={n.id}>
                    {n.text} {n.critical ? <FlagPill result={n.critical} /> : null}
                  </li>
                ))}
              </ul>
              {confirm.kind === "verify" ? (
                <>
                  {criticals ? (
                    <p className="arv-alarm" role="alert">
                      {criticals} of these values {criticals === 1 ? "is" : "are"} critical. Check
                      the sample and tell the doctor.
                    </p>
                  ) : null}
                  {cautions ? (
                    <p className="arv-alarm">
                      {cautions} of these {cautions === 1 ? "value is" : "values are"} marked by the
                      analyzer as less reliable. Check the sample before verifying.
                    </p>
                  ) : null}
                  {alarmed.length ? (
                    <ReasonField
                      label="Why these alarmed values are safe to verify (required)"
                      value={reason}
                      onChange={setReason}
                      placeholder="e.g. Rerun gave the same value; alarm checked with the analyzer"
                    >
                      <span className="arv-alarm">
                        Analyzer alarm on {alarmed.map((r) => r.testName).join(", ")}. The reason is
                        saved with the result.
                      </span>
                    </ReasonField>
                  ) : null}
                  <p>
                    These values go to the patient&apos;s lab record and can be seen by the doctor.
                  </p>
                </>
              ) : confirm.kind === "ignore" ? (
                <>
                  <p>
                    From now on, results with code {confirm.result.hostCode} from this analyzer
                    model are dropped without review, and the waiting results with this code are
                    closed. Only do this for values no test in Scribe uses. It can be undone in
                    Settings → Lab → Codes &amp; ignored codes.
                  </p>
                  <ReasonField
                    label="Why (optional)"
                    value={reason}
                    onChange={setReason}
                    maxLength={200}
                    placeholder="e.g. Research parameter, not reported"
                  />
                </>
              ) : (
                <ReasonField
                  label="Reason (required)"
                  value={reason}
                  onChange={setReason}
                  placeholder="e.g. Haemolysed sample, rerun requested"
                />
              )}
            </div>
          }
        />
      ) : null}
      {editing ? (
        <EditValueDialog {...editing} onClose={() => setEditing(null)} onToast={onToast} />
      ) : null}
      {linkTube ? (
        <LinkTubeDialog tube={linkTube} onClose={() => setLinkTube(null)} onToast={onToast} />
      ) : null}
    </section>
  );
}
