import { useState } from "react";
import Checkbox from "../../ui/Checkbox";
import ConfirmModal from "../../ui/ConfirmModal";
import InfoTip from "../../ui/InfoTip";
import LoadingRows from "../LoadingRows";
import AnalyzerFilters from "./AnalyzerFilters";
import ReasonField from "./ReasonField";
import {
  useIgnoreAnalyzerCodes,
  useIsSavingAnalyzerValue,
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
import AnalyzerValueInput from "./AnalyzerValueInput";
import LinkTubeDialog from "./LinkTubeDialog";
import ResultInfoTip from "./ResultInfoTip";
import ReviewToolbar from "./ReviewToolbar";
import { istToday, plural, time, valueText } from "./analyzerDisplay";
import TableLoading from "../../ui/TableLoading";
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
    "Check each value against the tube and the analyzer before verifying. Verified results go to the patient's record; critical values are marked in red. Press Edit to correct a value that does not match the analyzer. Tick several patients, or use Verify all ready, to verify them in one go.",
  sends:
    "Printing a label sends the tube's tests to its machine. Adding a test sends nothing until the label is printed again.",
  scans:
    "Every tube an analyzer scanned, and the tests Scribe sent back. While the lab PC is offline it answers from its saved copy, and those scans are not listed.",
  qc: "Control runs sent by the analyzers. These never reach a patient's record.",
};

const MAX_PER_REQUEST = 200;
const COMPACT_KEY = "gini_analyzer_review_compact";

function useCompactView() {
  const [compact, setCompact] = useState(() => {
    try {
      return localStorage.getItem(COMPACT_KEY) === "1";
    } catch {
      return false;
    }
  });
  const change = (on) => {
    setCompact(on);
    try {
      localStorage.setItem(COMPACT_KEY, on ? "1" : "0");
    } catch {
      return;
    }
  };
  return [compact, change];
}

const isReady = (result) => !result.blocked && !result.alarm;

const groupsFor = (tubes, ids) =>
  tubes
    .map((tube) => ({
      tube,
      ids: tube.results.filter((r) => ids.includes(r.id)).map((r) => r.id),
    }))
    .filter((group) => group.ids.length);

const patientCount = (groups) => new Set(groups.map((group) => group.tube.patient.id)).size;

const OUTSIDE_RANGE = ["H", "L"];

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
  return <span className={`arv-flag arv-flag--${flag.tone}`}>{flag.label}</span>;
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

const MAX_KEPT_WORD = 20;

function TestName({ name, children }) {
  const text = name || "";
  const cut = text.lastIndexOf(" ") + 1;
  const start = text.length - cut > MAX_KEPT_WORD ? text.length : cut;
  return (
    <span className="arv-test">
      <strong>
        {text.slice(0, start)}
        <span className="arv-test__end">
          {text.slice(start)}
          {children}
        </span>
      </strong>
    </span>
  );
}

function ResultRow({ result, patientName, checked, onCheck, onToast, locked }) {
  const [showRuns, setShowRuns] = useState(false);
  const runs =
    result.rerun || result.earlierRuns ? (
      <button
        type="button"
        className="st-btn st-btn-g"
        aria-expanded={showRuns}
        onClick={() => setShowRuns(!showRuns)}
      >
        Rerun · {result.earlierRuns} earlier
      </button>
    ) : null;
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
          <TestName name={result.testName}>
            <ResultInfoTip result={result} />
          </TestName>
        </td>
        <td className={`arv-value${result.critical ? " arv-value--crit" : ""}`}>
          <AnalyzerValueInput
            result={result}
            patientName={patientName}
            label={`${result.testName} value`}
            disabled={locked}
            onToast={onToast}
          >
            <span className="arv-muted">{result.unit || ""}</span>
          </AnalyzerValueInput>
        </td>
        <td className="arv-range">{result.refRange || "—"}</td>
        <td>
          <span className="arv-flags">
            <FlagPill result={result} />
            <InstrumentFlag result={result} />
          </span>
        </td>
        <td className="arv-notes">
          {result.blocked ? <div className="arv-alarm">{result.blocked}</div> : null}
          {result.alarms.length ? (
            <div className="arv-alarm">Analyzer alarm: {result.alarms.join(", ")}</div>
          ) : null}
          {result.overrideReason ? (
            <div className="arv-muted">Verified anyway: {result.overrideReason}</div>
          ) : null}
          {runs}
        </td>
      </tr>
      {showRuns ? (
        <tr>
          <td />
          <td colSpan={5}>
            <History id={result.id} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function CalculatedRow({ test }) {
  const waiting = test.value === null;
  return (
    <tr className={test.critical ? "arv-row--crit" : "arv-row--calc"}>
      <td />
      <td>
        <TestName name={test.testName}>
          <ResultInfoTip result={test} calculated />
        </TestName>
      </td>
      <td className={`arv-value${test.critical ? " arv-value--crit" : ""}`}>
        <span className="arv-calc">
          <span className="arv-calc__value">{waiting ? "—" : test.value}</span>
          <span className="arv-muted">{test.unit || ""}</span>
        </span>
      </td>
      <td className="arv-range">{test.refRange || "—"}</td>
      <td>{waiting ? "—" : <FlagPill result={test} />}</td>
      <td className="arv-notes">
        <span className="arv-muted">
          {!waiting
            ? "Calculated"
            : test.missing.length
              ? `Waiting for ${test.missing.join(", ")}`
              : "Needs the patient's age, sex or weight"}
        </span>
      </td>
    </tr>
  );
}

function TubeCard({
  tube,
  selected,
  onSelect,
  onVerify,
  onReject,
  onToast,
  busy,
  locked,
  compact,
}) {
  const [opened, setOpened] = useState(false);
  const open = !compact || opened;
  const check = (id, on) => onSelect([id], on);
  const ids = tube.results.map((r) => r.id);
  const picked = ids.filter((id) => selected.has(id));
  const pickedBlocked = tube.results.filter((r) => r.blocked && selected.has(r.id)).length;
  const pickedAlarmed = tube.results.filter(
    (r) => !r.blocked && r.alarm && selected.has(r.id),
  ).length;
  const critical = tube.results.filter((r) => r.critical).length;
  const outside = tube.results.filter((r) => OUTSIDE_RANGE.includes(r.flag)).length;
  const who = tube.patient;
  const readyIds = tube.results.filter(isReady).map((r) => r.id);
  const attention = ids.length - readyIds.length;
  return (
    <section
      className={`arv-tube${compact ? " arv-tube--compact" : ""}${critical ? " arv-tube--crit" : ""}`}
      aria-label={`Tube ${tube.accession} for ${who.name}`}
    >
      <header className="arv-tube__head">
        {compact ? (
          <Checkbox
            checked={readyIds.length > 0 && readyIds.every((id) => selected.has(id))}
            indeterminate={picked.length > 0 && !readyIds.every((id) => selected.has(id))}
            disabled={busy || !readyIds.length}
            onChange={(on) => onSelect(on ? readyIds : ids, on)}
            aria-label={`Select ${who.name}, tube ${tube.accession}`}
          />
        ) : null}
        <div className="arv-tube__who">
          <div className="op-name">{who.name}</div>
          <div className="op-sub">
            File {who.fileNo || "—"} ·{" "}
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
          {outside ? (
            <span className="arv-flag arv-flag--warn">{outside} outside range</span>
          ) : null}
          {compact && attention ? (
            <span className="arv-flag arv-flag--warn">{attention} not ready</span>
          ) : null}
          {compact ? (
            <button
              type="button"
              className="st-btn st-btn-g"
              aria-expanded={opened}
              aria-label={`${opened ? "Hide" : "Show"} values for ${who.name}, tube ${tube.accession}`}
              onClick={() => setOpened(!opened)}
            >
              {opened ? "Hide values" : `Show ${plural(ids.length, "value")}`}
            </button>
          ) : null}
        </div>
      </header>
      {open ? (
        <>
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
            <table
              className="op-table arv-table arv-results"
              aria-label={`Results on tube ${tube.accession}`}
            >
              <thead>
                <tr>
                  <th scope="col">
                    <Checkbox
                      checked={picked.length === ids.length}
                      indeterminate={picked.length > 0 && picked.length < ids.length}
                      onChange={(on) => onSelect(ids, on)}
                      aria-label={`Select every result on tube ${tube.accession}`}
                    />
                  </th>
                  <th scope="col">Test</th>
                  <th scope="col">Result</th>
                  <th scope="col">Range</th>
                  <th scope="col">Flag</th>
                  <th scope="col">Notes</th>
                </tr>
              </thead>
              <tbody>
                {tube.results.map((result) => (
                  <ResultRow
                    key={result.id}
                    result={result}
                    checked={selected.has(result.id)}
                    onCheck={check}
                    patientName={who.name}
                    onToast={onToast}
                    locked={locked}
                  />
                ))}
                {(tube.calculated || []).map((test) => (
                  <CalculatedRow key={test.testId} test={test} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="arv-tube__actions">
            {pickedBlocked ? (
              <span className="arv-alarm" role="status">
                {pickedBlocked} selected {pickedBlocked === 1 ? "result" : "results"} cannot be
                verified — see the reason in red, then reject or rerun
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
        </>
      ) : null}
    </section>
  );
}

function UnmatchedList({
  tubes,
  selected,
  onSelect,
  onReject,
  onRejectMany,
  onRetry,
  onIgnore,
  onLink,
  busy,
}) {
  if (!tubes.length) return null;
  const ids = tubes.flatMap((tube) => tube.results.map((r) => r.id));
  const picked = ids.filter((id) => selected.has(id));
  return (
    <section className="arv-unmatched" aria-label="Results Scribe could not match">
      <div className="arv-unmatched__head">
        <h3>Could not match ({ids.length})</h3>
        <InfoTip label="results that could not be matched">
          Add the missing code in Settings → Lab → Codes &amp; ignored codes, link the tube to its
          patient, or rerun it with the right barcode. Then try matching again. Reject results that
          should never reach a patient record.
        </InfoTip>
        <div className="arv-unmatched__actions">
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={busy || !picked.length}
            onClick={() => onRejectMany(picked)}
          >
            Reject {picked.length ? `${picked.length} selected` : "selected"}
          </button>
          <button type="button" className="st-btn st-btn-g" disabled={busy} onClick={onRetry}>
            Try matching again
          </button>
        </div>
      </div>
      <div className="ltablewrap">
        <table className="op-table arv-table" aria-label="Unmatched results">
          <thead>
            <tr>
              <th scope="col">
                <Checkbox
                  checked={picked.length === ids.length}
                  indeterminate={picked.length > 0 && picked.length < ids.length}
                  onChange={(on) => onSelect(ids, on)}
                  aria-label="Select every result that could not be matched"
                />
              </th>
              <th scope="col">Tube</th>
              <th scope="col">Code</th>
              <th scope="col">Value</th>
              <th scope="col">Why</th>
              <th scope="col" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {tubes.flatMap((tube) =>
              tube.results.map((r, index) => (
                <tr key={r.id}>
                  <td>
                    <Checkbox
                      checked={selected.has(r.id)}
                      onChange={(on) => onSelect([r.id], on)}
                      aria-label={`Select code ${r.hostCode} on tube ${tube.accession}`}
                    />
                  </td>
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
                  <td>
                    <span className="arv-test">
                      {r.hostCode}
                      <ResultInfoTip result={r} />
                    </span>
                  </td>
                  <td>
                    {valueText(r)} {r.unit || ""}
                  </td>
                  <td>{r.reason}</td>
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
  const {
    data: rows = [],
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useAnalyzerQc({ analyzerId, date });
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
          <TableLoading loading={isFetching} />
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
  const [selected, setSelected] = useState(() => new Set());
  const [progress, setProgress] = useState(null);
  const [compact, setCompact] = useCompactView();
  const { data, isLoading, isError, refetch } = useAnalyzerReview();
  const messageCount = useAnalyzerMessages().data?.length ?? 0;
  const verify = useVerifyAnalyzerResults();
  const reject = useRejectAnalyzerResults();
  const retry = useRetryUnmatchedResults();
  const ignore = useIgnoreAnalyzerCodes();
  const savingValue = useIsSavingAnalyzerValue();
  const locked =
    progress !== null ||
    verify.isPending ||
    reject.isPending ||
    retry.isPending ||
    ignore.isPending;
  const busy = locked || savingValue;
  const tubes = data?.tubes || [];
  const matched = tubes.filter((t) => t.patient && t.results.some((r) => r.status === "pending"));
  const unmatched = tubes
    .map((t) => ({ ...t, results: t.results.filter((r) => r.status === "unmatched") }))
    .filter((t) => t.results.length);
  const pendingOnly = matched.map((t) => ({
    ...t,
    results: t.results.filter((r) => r.status === "pending"),
  }));

  const pendingResults = pendingOnly.flatMap((t) => t.results);
  const ready = pendingResults.filter(isReady).map((r) => r.id);
  const picked = pendingResults.filter((r) => selected.has(r.id));
  const pickedIds = picked.map((r) => r.id);

  const select = (ids, on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const close = () => {
    if (progress !== null) return;
    setConfirm(null);
    setReason("");
    setError("");
  };

  const verifyGroups = async () => {
    const { groups } = confirm;
    const failed = [];
    const skipped = [];
    let verified = 0;
    let completed = 0;
    const oldReports = [];
    for (const [index, group] of groups.entries()) {
      setProgress(index + 1);
      try {
        const out = await verify.mutateAsync({
          ids: group.ids,
          overrideReason: alarmed.length ? reason.trim() : undefined,
        });
        verified += out.verified;
        completed += out.completed?.length ? 1 : 0;
        skipped.push(...out.skipped);
        if (out.reportError) oldReports.push(group.tube.patient.name);
      } catch (err) {
        failed.push({ group, why: errorOf(err, "That did not go through. Try again.") });
      }
    }
    setProgress(null);
    if (verified || skipped.length) {
      const [first] = groups;
      const finished = completed
        ? " Every test on the order has a result — report marked complete."
        : " Other tests on the order are still waiting for results.";
      const stale = oldReports.length
        ? ` The QR still shows the old report for ${oldReports.join(", ")} — open the order and use QR options to update it.`
        : "";
      onToast?.(
        `${
          skipped.length
            ? `${verified} verified. ${skipped.length} not saved: ${skipped[0].reason}`
            : groups.length === 1
              ? `${plural(verified, "result")} verified for ${first.tube.patient.name}.${finished}`
              : `${plural(verified, "result")} verified on ${plural(groups.length - failed.length, "tube")}. ${plural(completed, "report")} complete.`
        }${stale}`,
      );
    }
    if (!failed.length) return true;
    setConfirm({ kind: "verify", groups: failed.map(({ group }) => group) });
    setError(
      groups.length === 1
        ? failed[0].why
        : `Not verified — ${failed.map(({ group, why }) => `${group.tube.patient.name}: ${why}`).join(" · ")}`,
    );
    return false;
  };

  const run = async () => {
    setError("");
    if (confirm.kind === "verify") {
      if (await verifyGroups()) {
        setConfirm(null);
        setReason("");
      }
      return;
    }
    try {
      if (confirm.kind === "ignore") {
        const out = await ignore.mutateAsync({
          modelId: confirm.result.modelId,
          hostCodes: [confirm.result.hostCode],
          reason: reason.trim() || null,
        });
        onToast?.(
          `Code ${confirm.result.hostCode} is now ignored. ${out.closedUnmatched} waiting result${out.closedUnmatched === 1 ? "" : "s"} closed.`,
        );
      } else {
        const ids = confirmRows.map((r) => r.id);
        for (let start = 0; start < ids.length; start += MAX_PER_REQUEST) {
          await reject.mutateAsync({
            ids: ids.slice(start, start + MAX_PER_REQUEST),
            reason: reason.trim(),
          });
        }
        onToast?.(`${plural(ids.length, "result")} rejected`);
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

  const verifying = confirm?.kind === "verify";
  const groups = confirm ? (confirm.groups ?? [confirm]) : [];
  const many = groups.length > 1;
  const confirmTube = groups[0]?.tube;
  const rowsOf = ({ tube, ids }) => tube.results.filter((r) => ids.includes(r.id));
  const confirmRows = groups.flatMap(rowsOf);
  const textOf = (r) => {
    const caution = cautionOf(r);
    return `${r.testName || `Code ${r.hostCode}:`} ${valueText(r)}${r.unit ? ` ${r.unit}` : ""}${caution ? ` — analyzer says: ${caution}` : ""}`;
  };
  const cautions = confirmRows.filter(cautionOf).length;
  const criticals = confirmRows.filter((r) => r.critical).length;
  const alarmed = verifying ? confirmRows.filter((r) => r.alarm) : [];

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
          {pendingOnly.length ? (
            <ReviewToolbar
              ready={ready}
              picked={pickedIds}
              patients={patientCount(groupsFor(pendingOnly, pickedIds))}
              attention={picked.filter((r) => !isReady(r)).length}
              leftOut={pendingResults.length - ready.length}
              compact={compact}
              onCompact={setCompact}
              onSelect={(on) => select(on ? ready : pickedIds, on)}
              onVerify={(ids) =>
                setConfirm({ kind: "verify", groups: groupsFor(pendingOnly, ids) })
              }
              busy={busy}
            />
          ) : null}
          {pendingOnly.map((tube) => (
            <TubeCard
              key={tube.accession}
              tube={tube}
              busy={busy}
              compact={compact}
              selected={selected}
              onSelect={select}
              onVerify={(t, ids) => setConfirm({ kind: "verify", groups: [{ tube: t, ids }] })}
              onReject={(t, ids) => setConfirm({ kind: "reject", tube: t, ids })}
              onToast={onToast}
              locked={locked}
            />
          ))}
          <UnmatchedList
            tubes={unmatched}
            selected={selected}
            onSelect={select}
            onRejectMany={(ids) =>
              setConfirm({ kind: "reject", groups: groupsFor(unmatched, ids) })
            }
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
          width={many ? 560 : 420}
          variant={confirm.kind === "verify" ? "brand" : "danger"}
          title={
            confirm.kind === "verify"
              ? `Verify ${plural(confirmRows.length, "result")} for ${many ? plural(patientCount(groups), "patient") : confirmTube.patient.name}?`
              : confirm.kind === "ignore"
                ? `Ignore code ${confirm.result.hostCode} from now on?`
                : `Reject ${plural(confirmRows.length, "result")}${many ? ` on ${plural(groups.length, "tube")}` : ""}?`
          }
          confirmLabel={
            progress !== null && many
              ? `Verifying ${progress} of ${groups.length}…`
              : confirm.kind === "verify"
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
              <div className={many ? "arv-confirm__list" : undefined}>
                {groups.map((group) => (
                  <section key={group.tube.accession}>
                    <p>
                      Tube <strong>{group.tube.accession}</strong>
                      {group.tube.patient ? (
                        <>
                          {" · "}
                          {many ? (
                            <strong>{group.tube.patient.name}</strong>
                          ) : (
                            group.tube.patient.name
                          )}
                          {` · File ${group.tube.patient.fileNo || "—"}`}
                        </>
                      ) : null}
                    </p>
                    <ul>
                      {rowsOf(group).map((r) => (
                        <li key={r.id}>
                          {textOf(r)} {r.flag && r.flag !== "N" ? <FlagPill result={r} /> : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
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
                <>
                  <p>
                    Rejected results leave this list and are not saved to any patient. Rerun the
                    tube to get them again.
                  </p>
                  <ReasonField
                    label="Reason (required)"
                    value={reason}
                    onChange={setReason}
                    placeholder="e.g. Haemolysed sample, rerun requested"
                  />
                </>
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
