import { memo, useState, useEffect, useCallback } from "react";
import { fmtDate } from "./helpers";
import api from "../../services/api";
import "./VisitSummaryPanel.css";
import "../Shimmer.css";

// ── Alert row (rule engine mode) ──────────────────────────────────────────────

const ZONE_ICON = { red: "🔴", amber: "🟡", green: "✅" };

const AlertRow = memo(function AlertRow({ zone, alert }) {
  return (
    <div className={`sp-alert-row zone-${zone}`}>
      <span className="sp-alert-icon">{ZONE_ICON[zone]}</span>
      <div className="sp-alert-content">
        <div className="sp-alert-title">{alert.title}</div>
        {alert.detail && <div className="sp-alert-detail">{alert.detail}</div>}
        {alert.action && <div className="sp-alert-action">→ {alert.action}</div>}
      </div>
    </div>
  );
});

// ── AI sentence row ───────────────────────────────────────────────────────────

const AiRow = memo(function AiRow({ zone, text }) {
  return (
    <div className={`sp-alert-row zone-${zone}`}>
      <span className="sp-alert-icon">{ZONE_ICON[zone]}</span>
      <div className="sp-alert-content">
        <div className="sp-alert-title">{text}</div>
      </div>
    </div>
  );
});

// ── Main panel ────────────────────────────────────────────────────────────────

const VisitSummaryPanel = memo(function VisitSummaryPanel({ patientId, appointmentId }) {
  const [open, setOpen] = useState(false);
  const [showAmber, setShowAmber] = useState(true);
  const [showGreen, setShowGreen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [rules, setRules] = useState(null); // { red, amber, green }
  const [ai, setAi] = useState(null); // { red, amber, green } | null
  const [dataAsOf, setDataAsOf] = useState(null);
  const [fromCache, setFromCache] = useState(false);
  const [latestReport, setLatestReport] = useState(null);

  const loadSummary = useCallback(
    ({ regenerate = false } = {}) => {
      if (!patientId) return;
      const params = new URLSearchParams();
      if (appointmentId) params.set("appointmentId", String(appointmentId));
      if (regenerate) params.set("regenerate", "true");
      const qs = params.toString();
      const url = `/api/patients/${patientId}/summary${qs ? "?" + qs : ""}`;

      setLoading(true);
      return api
        .get(url)
        .then(({ data }) => {
          setRules(data.rules || { red: [], amber: [], green: [] });
          setAi(data.ai || null);
          setDataAsOf(data.dataAsOf || null);
          setFromCache(data.cached ?? false);
          setLatestReport(data.latestReport || null);
        })
        .catch(() => {
          // Silent fail — panel stays hidden (rules = null means nothing to show)
        })
        .finally(() => setLoading(false));
    },
    [patientId, appointmentId],
  );

  useEffect(() => {
    if (!patientId) return;
    // Re-fetch whenever the patient or the appointment changes so we never
    // show a stale summary belonging to a previously-opened patient.
    loadSummary();
    setShowAmber(false);
    setShowGreen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, appointmentId]);

  // Auto-open when there are amber or green items to show.
  useEffect(() => {
    if ((rules?.amber?.length > 0 || rules?.green?.length > 0) && !open) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rules]);

  if (loading) {
    return (
      <div className="sp-panel-collapsed sp-panel-collapsed-loading">
        <div className="shimmer sp-shimmer-collapsed-text" />
        <div className="shimmer sp-shimmer-collapsed-btn" />
      </div>
    );
  }

  if (!rules) return null;

  // Per-zone fallback: if AI returned empty arrays, use rule-engine items so
  // the card is never blank when there is clinical data to show.
  const display = ai
    ? {
        red: ai.red?.length > 0 ? ai.red : rules.red,
        amber: ai.amber?.length > 0 ? ai.amber : rules.amber,
        green: ai.green?.length > 0 ? ai.green : rules.green,
      }
    : rules;
  const hasRed = display.red.length > 0;
  const hasAmber = display.amber.length > 0;
  const hasGreen = display.green.length > 0;
  if (!hasRed && !hasAmber && !hasGreen) return null;

  const topZone = rules.red.length > 0 ? "red" : rules.amber.length > 0 ? "amber" : "green";
  const totalCount = display.amber.length + display.green.length;
  const summaryText =
    rules.red.length > 0
      ? `🔴 Items need attention`
      : rules.amber.length > 0
        ? `🟡 Items to consider`
        : `✅ All parameters on track — routine visit`;

  let footerText;
  if (latestReport) {
    const reportName = latestReport.title || latestReport.file_name || "Latest report";
    footerText = `Based on ${reportName} · ${fmtDate(dataAsOf)}`;
  } else {
    footerText = dataAsOf
      ? `Based on data from ${fmtDate(dataAsOf)}`
      : "Generated from latest data";
  }
  if (fromCache) footerText += " · cached";
  if (ai) footerText += " · ✦ AI";

  const renderZone = (zone, items) =>
    items.map((item, i) =>
      typeof item === "string" ? (
        <AiRow key={i} zone={zone} text={item} />
      ) : (
        <AlertRow key={item.id} zone={zone} alert={item} />
      ),
    );

  // Collapsed (default) — mini header bar with toggle
  if (!open) {
    return (
      <div className={`sp-panel-collapsed zone-${topZone}`}>
        <span className="sp-routine-text">{summaryText}</span>
        <button className="bx bx-n sp-toggle-btn" onClick={() => setOpen(true)}>
          Open ▾
        </button>
      </div>
    );
  }

  return (
    <div className={`sp-panel zone-${topZone}`}>
      <div className="sp-body">
        <div className={`sp-zone-hd zone-${topZone}`}>
          <span>{summaryText}</span>
          <div className="sp-actions">
            <button
              className="bx bx-n sp-toggle-btn"
              onClick={() => loadSummary({ regenerate: true })}
              disabled={loading}
              title="Regenerate summary from latest data"
            >
              {loading ? "Regenerating…" : "↻ Regenerate"}
            </button>
            <button className="bx bx-n sp-toggle-btn" onClick={() => setOpen(false)}>
              Close ▴
            </button>
          </div>
        </div>

        {hasAmber && (
          <>
            <div className="sp-zone-hd zone-amber">
              <span>
                🟡 Also consider item
                {display.amber.length !== 1 ? "s" : ""}
              </span>
              <button className="bx bx-n sp-toggle-btn" onClick={() => setShowAmber((v) => !v)}>
                {showAmber ? "Hide ▴" : "Show ▾"}
              </button>
            </div>
            {showAmber && renderZone("amber", display.amber)}
          </>
        )}

        {hasGreen && (
          <>
            {hasAmber && <div className="sp-divider" />}
            <div className="sp-zone-hd zone-green">
              <span>
                ✅ Working well item
                {display.green.length !== 1 ? "s" : ""}{" "}
                <span className="sp-zone-hd-sub">— tell the patient</span>
              </span>
              <button className="bx bx-n sp-toggle-btn" onClick={() => setShowGreen((v) => !v)}>
                {showGreen ? "Hide ▴" : "Show ▾"}
              </button>
            </div>
            {showGreen && renderZone("green", display.green)}
          </>
        )}
      </div>

      <div className="sp-footer">{footerText}</div>
    </div>
  );
});

export default VisitSummaryPanel;
