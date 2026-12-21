import { useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import {
  useIgnoreAnalyzerCodes,
  useAnalyzerBench,
  useAnalyzerQc,
  useAnalyzerResultHistory,
  useAnalyzerReview,
  useRejectAnalyzerResults,
  useRetryUnmatchedResults,
  useVerifyAnalyzerResults,
} from "../../../queries/hooks/useLabAnalyzers";
import { ANALYZER_MODE, MATCH_METHOD_LABELS } from "../../../../shared/labBridge";
import AnalyzerMessages from "./AnalyzerMessages";
import { linkLabel, linkWorks } from "../../labAnalyzers/display";
import AnalyzerScansView from "./AnalyzerScansView";
import AnalyzerSendsView from "./AnalyzerSendsView";
import AnalyzerTestingView from "./AnalyzerTestingView";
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
  if (isLoading) return <div className="arv-muted">Loading earlier runs…</div>;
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

function ResultRow({ result, checked, onCheck }) {
  const [showRuns, setShowRuns] = useState(false);
  return (
    <>
      <tr className={result.blocked ? "arv-row--blocked" : result.critical ? "arv-row--crit" : ""}>
        <td>
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => onCheck(result.id, e.target.checked)}
            aria-label={`Select ${result.testName}`}
          />
        </td>
        <td>
          <strong>{result.testName}</strong>
          <div className="arv-muted">Code {result.hostCode}</div>
        </td>
        <td className="arv-value">
          {valueText(result)} <span className="arv-muted">{result.unit || ""}</span>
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

function TubeCard({ tube, onVerify, onReject, busy }) {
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
          <strong>Analyzer warnings for this sample</strong>
          <ul aria-label={`Analyzer warnings for tube ${tube.accession}`}>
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
                <input
                  type="checkbox"
                  checked={picked.length === ids.length}
                  onChange={(e) => setSelected(e.target.checked ? new Set(ids) : new Set())}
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
          className="st-btn"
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
        <button type="button" className="st-btn st-btn-g" disabled={busy} onClick={onRetry}>
          Try matching again
        </button>
      </div>
      <p className="op-intro">
        Fix the cause first — add the missing code in Settings → Lab → Codes &amp; ignored codes,
        link a tube with a label from outside Scribe to its patient, or rerun the tube with the
        right barcode — then try matching again. Reject results that should never reach a patient
        record.
      </p>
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

function BenchStatus() {
  const { data: bench = [], isError } = useAnalyzerBench();
  if (isError) return <div className="arv-muted">Could not check the analyzers.</div>;
  if (!bench.length) return null;
  return (
    <ul className="arv-bench" aria-label="Analyzer connections">
      {bench.map((a) => {
        const listening = a.mode === ANALYZER_MODE.LISTEN;
        const ok = a.bridgeOnline && (linkWorks(a) || (listening && a.linkState === "listening"));
        const state = listening && ok ? "Listening only (testing)" : linkLabel(a);
        return (
          <li key={a.id} className={ok ? "arv-bench--ok" : "arv-bench--bad"}>
            <strong>{a.name}</strong>
            <span>{a.bridgeOnline ? state : `${a.bridgeName} offline`}</span>
            {a.contact ? (
              <span className="arv-muted">
                Machine last answered:{" "}
                {a.heardAt ? time(a.heardAt) : "not since the bridge started"}
              </span>
            ) : null}
            {a.lastOrderAt ? (
              <span className="arv-muted">Tests last sent: {time(a.lastOrderAt)}</span>
            ) : null}
            <span className="arv-muted">Last result: {time(a.lastMessageAt)}</span>
            {a.unsent ? <span className="arv-alarm">{a.unsent} could not be sent</span> : null}
            {a.qcToday === 0 && !listening ? (
              <span className="arv-alarm">No QC run today — run QC before verifying</span>
            ) : null}
            {a.missed ? (
              <span className="arv-alarm">
                {a.missed} message{a.missed === 1 ? "" : "s"} missed since the bridge started
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function QcView() {
  const [date, setDate] = useState(istToday());
  const { data: rows = [], isLoading, isError, refetch } = useAnalyzerQc({ date });
  return (
    <section aria-label="Quality control runs">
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
      </div>
      {isLoading ? (
        <div className="empty-note">Loading QC runs…</div>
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
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const { data, isLoading, isError, refetch, isFetching } = useAnalyzerReview();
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
    <section className="cx-panel" aria-label="Analyzer results">
      <BenchStatus />
      <div className="st-tabs arv-modes" role="tablist" aria-label="Analyzer results view">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "review"}
          className={`st-tab${mode === "review" ? " on" : ""}`}
          onClick={() => setMode("review")}
        >
          Waiting for review{" "}
          <span className="st-tab-n">
            {data ? data.counts.pending + data.counts.unmatched : "…"}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "sends"}
          className={`st-tab${mode === "sends" ? " on" : ""}`}
          onClick={() => setMode("sends")}
        >
          Orders sent
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "scans"}
          className={`st-tab${mode === "scans" ? " on" : ""}`}
          onClick={() => setMode("scans")}
        >
          Scans
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "qc"}
          className={`st-tab${mode === "qc" ? " on" : ""}`}
          onClick={() => setMode("qc")}
        >
          QC
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "testing"}
          className={`st-tab${mode === "testing" ? " on" : ""}`}
          onClick={() => setMode("testing")}
        >
          Testing
        </button>
      </div>
      {mode === "testing" ? (
        <AnalyzerTestingView busy={busy} onRetry={onRetry} />
      ) : mode === "sends" ? (
        <AnalyzerSendsView onToast={onToast} />
      ) : mode === "scans" ? (
        <AnalyzerScansView />
      ) : mode === "qc" ? (
        <QcView />
      ) : null}
      {mode === "review" ? <AnalyzerMessages onToast={onToast} /> : null}
      {mode !== "review" ? null : isLoading ? (
        <div className="empty-note">Loading analyzer results…</div>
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
          <p className="op-intro">
            Check each value against the tube and the analyzer before verifying. Verified results go
            to the patient&apos;s record; critical values are marked in red.
            {isFetching ? " Updating…" : ""}
          </p>
          {pendingOnly.map((tube) => (
            <TubeCard
              key={tube.accession}
              tube={tube}
              busy={busy}
              onVerify={(t, ids) => setConfirm({ kind: "verify", tube: t, ids })}
              onReject={(t, ids) => setConfirm({ kind: "reject", tube: t, ids })}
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
          variant={confirm.kind === "verify" ? "primary" : "danger"}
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
                    <label className="arv-reason">
                      Why these alarmed values are safe to verify (required)
                      <textarea
                        value={reason}
                        maxLength={300}
                        rows={2}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="e.g. Rerun gave the same value; alarm checked with the analyzer"
                      />
                      <span className="arv-alarm">
                        Analyzer alarm on {alarmed.map((r) => r.testName).join(", ")}. The reason is
                        saved with the result.
                      </span>
                    </label>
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
                  <label className="arv-reason">
                    Why (optional)
                    <textarea
                      value={reason}
                      maxLength={200}
                      rows={2}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="e.g. Research parameter, not reported"
                    />
                  </label>
                </>
              ) : (
                <label className="arv-reason">
                  Reason (required)
                  <textarea
                    value={reason}
                    maxLength={300}
                    rows={2}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Haemolysed sample, rerun requested"
                  />
                </label>
              )}
            </div>
          }
        />
      ) : null}
      {linkTube ? (
        <LinkTubeDialog tube={linkTube} onClose={() => setLinkTube(null)} onToast={onToast} />
      ) : null}
    </section>
  );
}
