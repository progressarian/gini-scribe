import { useId, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import AnchoredPopover from "../ui/AnchoredPopover";
import { useAnalyzerBench } from "../../queries/hooks/useLabAnalyzers";
import { ANALYZER_MODE } from "../../../shared/labBridge";
import { linkLabel, linkWorks, plural } from "./display";
import { CAPABILITIES as CAP, hasCapability } from "../../../shared/permissions.js";
import useAuthStore from "../../stores/authStore";
import { time } from "../giniflow/lab/analyzerDisplay";
import "./AnalyzerPills.css";

function connectionOf(analyzer) {
  const listening = analyzer.mode === ANALYZER_MODE.LISTEN;
  const ok =
    analyzer.bridgeOnline &&
    (linkWorks(analyzer) || (listening && analyzer.linkState === "listening"));
  if (!analyzer.bridgeOnline) return { ok, label: `${analyzer.bridgeName} offline` };
  return { ok, label: listening && ok ? "Listening only (testing)" : linkLabel(analyzer) };
}

function alertsOf(analyzer) {
  const noQc = analyzer.qcToday === 0 && analyzer.mode !== ANALYZER_MODE.LISTEN;
  return [
    noQc && { short: "No QC today", full: "No QC run today — run QC before verifying" },
    analyzer.unsent && {
      short: `${analyzer.unsent} not sent`,
      full: `${analyzer.unsent} could not be sent`,
    },
    analyzer.missed && {
      short: `${analyzer.missed} missed`,
      full: `${plural(analyzer.missed, "message")} missed since the bridge started`,
    },
  ].filter(Boolean);
}

function AnalyzerPill({ analyzer }) {
  const ref = useRef(null);
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const { ok, label } = connectionOf(analyzer);
  const alerts = alertsOf(analyzer);
  const show = () => setOpen(true);
  const hide = () => setOpen(false);

  return (
    <li>
      <button
        ref={ref}
        type="button"
        className={`lan-pill lan-pill--${ok ? "ok" : "bad"}`}
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={show}
        onKeyDown={(e) => e.key === "Escape" && hide()}
      >
        <span className="lan-pill__dot" aria-hidden="true" />
        <strong>{analyzer.name}</strong>
        <span className="lan-pill__state">{label}</span>
        {alerts.length ? (
          <span className="lan-pill__alert">
            <TriangleAlert size={12} aria-hidden="true" />
            {alerts[0].short}
            {alerts.length > 1 ? ` +${alerts.length - 1}` : ""}
          </span>
        ) : null}
      </button>
      {open ? (
        <AnchoredPopover anchorRef={ref} gap={6}>
          <div id={tipId} role="tooltip" className="lan-tip">
            <div className="lan-tip__head">
              <strong>{analyzer.name}</strong>
              <span className={`lan-tip__state lan-tip__state--${ok ? "ok" : "bad"}`}>{label}</span>
            </div>
            <dl>
              {analyzer.contact ? (
                <div>
                  <dt>Machine last answered</dt>
                  <dd>
                    {analyzer.heardAt ? time(analyzer.heardAt) : "Not since the bridge started"}
                  </dd>
                </div>
              ) : null}
              {analyzer.lastOrderAt ? (
                <div>
                  <dt>Tests last sent</dt>
                  <dd>{time(analyzer.lastOrderAt)}</dd>
                </div>
              ) : null}
              <div>
                <dt>Last result</dt>
                <dd>{time(analyzer.lastMessageAt)}</dd>
              </div>
            </dl>
            {alerts.length ? (
              <ul className="lan-tip__alerts">
                {alerts.map((alert) => (
                  <li key={alert.full}>{alert.full}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </AnchoredPopover>
      ) : null}
    </li>
  );
}

export default function AnalyzerPills() {
  const canSee = hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAP.LAB_ANALYZER_REVIEW,
  );
  const { data: bench = [], isError } = useAnalyzerBench({ enabled: canSee });
  if (isError) return <div className="flow-muted">Could not check the analyzers.</div>;
  if (!bench.length) return null;
  return (
    <ul className="lan-pills" aria-label="Analyzer connections">
      {bench.map((analyzer) => (
        <AnalyzerPill key={analyzer.id} analyzer={analyzer} />
      ))}
    </ul>
  );
}
