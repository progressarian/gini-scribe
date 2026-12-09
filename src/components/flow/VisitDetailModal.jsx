import { useState, useEffect } from "react";
import { toast } from "../../stores/uiStore";
import {
  useFlowAdvance,
  useFlowEditDuration,
  useFlowRemoveStep,
  useFlowAddStep,
  useFlowStepCatalog,
  useFlowReorderSteps,
  useFlowSetToken,
} from "../../queries/hooks/useFlow";
import LabPanel from "./LabPanel";
import "../../styles/flow.css";

// Quick-pick reasons for skipping a step (free text still allowed).
const SKIP_REASONS = ["Already done", "Not required", "Done elsewhere", "Patient declined"];
// Roles a custom step can be assigned to (default is flow_coordinator).
const CUSTOM_STEP_ROLES = [
  "vitals_associate",
  "mo",
  "lab_tech",
  "flow_coordinator",
  "sd",
  "chief",
  "dietitian",
  "nurse",
  "billing",
  "pharmacist",
];
const fmtSkipTime = (t) => {
  if (!t) return "";
  const d = new Date(t);
  return isNaN(d) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

// Patient journey management modal — edit step durations, remove/skip steps, and
// force-advance. Shared by the Flow Coordinator floor and the Reception "checked
// in today" list so both manage a visit the same way. `visit` must include
// `steps` + `_timing` (the shape returned by GET /api/flow/visits).
const stepActualMin = (s, now) => {
  if (s.actual_duration_min != null) return s.actual_duration_min;
  if (!s.started_at) return null;
  const from = new Date(s.started_at).getTime();
  if (isNaN(from)) return null;
  const to = s.completed_at ? new Date(s.completed_at).getTime() : now;
  return Math.max(0, Math.round((to - from) / 60000));
};

export default function VisitDetailModal({ visit, onClose, readOnly = false }) {
  const advance = useFlowAdvance();
  const setToken = useFlowSetToken();
  const editDur = useFlowEditDuration();
  const removeStep = useFlowRemoveStep();
  const addStep = useFlowAddStep();
  const reorder = useFlowReorderSteps();
  const { data: catalog = [] } = useFlowStepCatalog();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Steps sorted by order — the list we render and reorder against.
  const allSteps = (visit.steps || []).slice().sort((a, b) => a.step_order - b.step_order);
  // Lab delivery/processing/reporting run alongside the patient rather than
  // being places they walk to, so they render on their own track below the
  // journey instead of inline in it.
  const steps = allSteps.filter((s) => !s.is_background);
  const labTrack = allSteps.filter((s) => s.is_background);
  // Only not-yet-started steps can move, and only past one another (a pending
  // step can't jump ahead of a completed/in-progress one).
  const MOVABLE = (st) => st === "pending" || st === "ready";
  const moveStep = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= steps.length) return;
    if (!MOVABLE(steps[i].status) || !MOVABLE(steps[j].status)) return;
    const order = steps.map((s) => s.id);
    [order[i], order[j]] = [order[j], order[i]];
    act(() => reorder.mutateAsync({ visitId: visit.id, order }), "Steps reordered");
  };

  // Add a step to the end of this visit's journey (from the catalog or custom).
  const maxOrder = (visit.steps || []).reduce((m, s) => Math.max(m, s.step_order || 0), 0);
  const addCatalogStep = (catId) => {
    const c = catalog.find((x) => x.id === catId);
    if (!c) return;
    act(
      () =>
        addStep.mutateAsync({
          visitId: visit.id,
          step_catalog_id: c.id,
          step_name: c.name,
          planned_duration_min: c.default_duration_min,
          station: c.station,
          assigned_role: c.assigned_role,
          insert_after_order: maxOrder,
        }),
      "Step added",
    );
  };
  // The step whose skip-reason prompt is open, and the reason being typed.
  const [skipFor, setSkipFor] = useState(null);
  const [skipReason, setSkipReason] = useState("");
  // Inline "custom step" form (shown when "Custom…" is picked from the dropdown).
  const [showCustom, setShowCustom] = useState(false);
  const [customStep, setCustomStep] = useState({ name: "", min: "", station: "", role: "" });
  const resetCustom = () => {
    setShowCustom(false);
    setCustomStep({ name: "", min: "", station: "", role: "" });
  };
  const addCustomStep = () => {
    const name = customStep.name.trim();
    const min = parseInt(customStep.min, 10);
    if (!name) return toast("Step name is required", "error");
    if (!Number.isFinite(min) || min < 1) return toast("Enter the step's minutes", "error");
    act(
      () =>
        addStep.mutateAsync({
          visitId: visit.id,
          step_name: name,
          planned_duration_min: min,
          station: customStep.station.trim(),
          assigned_role: customStep.role || "flow_coordinator",
          insert_after_order: maxOrder,
        }),
      "Step added",
    );
    resetCustom();
  };

  const act = async (fn, okMsg) => {
    try {
      await fn();
      if (okMsg) toast(okMsg, "success");
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const confirmSkip = (step) => {
    const reason = skipReason.trim();
    act(() => removeStep.mutateAsync({ stepId: step.id, reason }), "Step updated");
    setSkipFor(null);
    setSkipReason("");
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,.4)",
        zIndex: 500,
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "40px 16px",
        overflow: "auto",
      }}
    >
      <div
        className="flow-root"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 560, width: "100%", padding: 0, borderRadius: 10, minHeight: 0 }}
      >
        <div className="flow-card" style={{ borderRadius: 10 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10,
            }}
          >
            <div>
              <div className="flow-title" style={{ fontSize: 16 }}>
                {visit.token_number ? (
                  <span className="flow-badge fb-ink" style={{ marginRight: 6, fontSize: 12 }}>
                    #{visit.token_number}
                  </span>
                ) : null}
                {visit.patient_name} {visit.is_vip ? "⭐" : ""}
              </div>
              <div className="flow-sub">
                {visit.patient_id} · {visit.visit_type_id} · {visit._timing?.elapsed_min}/
                {visit.max_time_min} min
              </div>
            </div>
            <button className="flow-btn flow-btn-ghost" onClick={onClose}>
              ✕ Close
            </button>
          </div>

          <div className="flow-field" style={{ marginBottom: 10, maxWidth: 200 }}>
            <label>Token number</label>
            <input
              defaultValue={visit.token_number || ""}
              placeholder="e.g. 27 or A-14"
              disabled={readOnly || setToken.isPending}
              // Blur-to-save, matching how step durations are edited here.
              onBlur={async (e) => {
                const next = e.target.value.trim().slice(0, 16);
                if (next === (visit.token_number || "")) return;
                try {
                  await setToken.mutateAsync({ visitId: visit.id, token_number: next });
                  toast(next ? `Token set to ${next}` : "Token cleared", "success");
                } catch (err) {
                  e.target.value = visit.token_number || "";
                  toast(err.message, "error");
                }
              }}
            />
          </div>

          <div className="flow-muted" style={{ marginBottom: 8 }}>
            {readOnly
              ? "Actual time taken · planned minutes. View only — you don't manage the floor."
              : "Actual time taken · planned minutes (blur to save) · ✕ to remove a not-yet-done step. Completed steps are locked."}
          </div>

          {steps.map((s, i) => (
            <div key={s.id}>
              <div className="jb-step">
                <span className="jb-move" title="Reorder step">
                  <button
                    className="jb-move-btn"
                    title="Move up"
                    disabled={
                      readOnly ||
                      reorder.isPending ||
                      i === 0 ||
                      !MOVABLE(s.status) ||
                      !MOVABLE(steps[i - 1]?.status)
                    }
                    onClick={() => moveStep(i, -1)}
                  >
                    ▲
                  </button>
                  <button
                    className="jb-move-btn"
                    title="Move down"
                    disabled={
                      readOnly ||
                      reorder.isPending ||
                      i === steps.length - 1 ||
                      !MOVABLE(s.status) ||
                      !MOVABLE(steps[i + 1]?.status)
                    }
                    onClick={() => moveStep(i, 1)}
                  >
                    ▼
                  </button>
                </span>
                <span
                  className="jb-name"
                  style={{
                    textDecoration: s.status === "skipped" ? "line-through" : "none",
                    opacity: s.status === "skipped" ? 0.5 : 1,
                  }}
                >
                  {s.step_order}. {s.step_name}
                  <span
                    className={`flow-badge ${s.status === "completed" ? "fb-grn" : s.status === "in_progress" ? "fb-blu" : "fb-ink"}`}
                    style={{ marginLeft: 6 }}
                  >
                    {s.status}
                  </span>
                </span>
                {(() => {
                  const actual = s.status === "skipped" ? null : stepActualMin(s, now);
                  if (actual == null)
                    return (
                      <span className="jb-actual jb-actual-idle" title="Not started yet">
                        —
                      </span>
                    );
                  const delta = actual - s.planned_duration_min;
                  return (
                    <span
                      className={`jb-actual ${
                        delta > 0
                          ? "jb-actual-over"
                          : s.status === "in_progress"
                            ? "jb-actual-running"
                            : "jb-actual-ok"
                      }`}
                      title={`Actual ${actual} min vs planned ${s.planned_duration_min} min`}
                    >
                      {s.status === "in_progress" ? "⏱ " : ""}
                      {actual}m
                      {delta !== 0 && (
                        <span className="jb-actual-delta">{delta > 0 ? `+${delta}` : delta}</span>
                      )}
                    </span>
                  );
                })()}
                <input
                  className="jb-dur"
                  type="number"
                  min="0"
                  title="Planned minutes"
                  defaultValue={s.planned_duration_min}
                  disabled={readOnly || s.status === "completed"}
                  onBlur={(e) => {
                    const v = parseInt(e.target.value);
                    if (v !== s.planned_duration_min)
                      act(
                        () => editDur.mutateAsync({ stepId: s.id, new_duration_min: v }),
                        "Duration updated",
                      );
                  }}
                />
                {!readOnly && !["completed", "skipped"].includes(s.status) && (
                  <button
                    className="jb-remove"
                    title="Remove / skip step"
                    onClick={() => {
                      setSkipFor(skipFor === s.id ? null : s.id);
                      setSkipReason("");
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* Why a step was skipped — reason · who · when. */}
              {s.status === "skipped" && s.data?.skip && (
                <div className="flow-muted" style={{ fontSize: 11, margin: "-2px 0 6px 14px" }}>
                  ↳ {s.data.skip.reason ? `${s.data.skip.reason} · ` : ""}
                  {s.data.skip.by || "?"}
                  {s.data.skip.at ? ` · ${fmtSkipTime(s.data.skip.at)}` : ""}
                </div>
              )}

              {/* Reason prompt shown when ✕ is clicked. */}
              {skipFor === s.id && (
                <div
                  style={{
                    margin: "2px 0 8px 14px",
                    padding: 8,
                    border: "1px solid var(--fbd, #e2e2e2)",
                    borderRadius: 6,
                    background: "var(--fbg, #fafafa)",
                  }}
                >
                  <div className="flow-muted" style={{ marginBottom: 6 }}>
                    Reason for removing “{s.step_name}” (optional):
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 6 }}>
                    {SKIP_REASONS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`flow-badge ${skipReason === r ? "fb-blu" : "fb-ink"}`}
                        style={{ cursor: "pointer", border: "none" }}
                        onClick={() => setSkipReason(r)}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={skipReason}
                    placeholder="or type a reason…"
                    autoFocus
                    onChange={(e) => setSkipReason(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && confirmSkip(s)}
                    style={{
                      width: "100%",
                      padding: "4px 6px",
                      marginBottom: 6,
                      boxSizing: "border-box",
                    }}
                  />
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      className="flow-btn flow-btn-grn"
                      style={{ flex: 1 }}
                      disabled={removeStep.isPending}
                      onClick={() => confirmSkip(s)}
                    >
                      Confirm
                    </button>
                    <button
                      className="flow-btn flow-btn-ghost"
                      onClick={() => {
                        setSkipFor(null);
                        setSkipReason("");
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}

          {!readOnly && visit.status === "in_progress" && (
            <div className="jb-addrow">
              <select
                className="jb-addsel"
                value=""
                disabled={addStep.isPending}
                onChange={(e) => {
                  if (e.target.value === "__custom") setShowCustom(true);
                  else if (e.target.value) addCatalogStep(e.target.value);
                  e.target.value = "";
                }}
              >
                <option value="">+ Add step…</option>
                {catalog
                  .filter((c) => c.is_active !== false)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.default_duration_min}m)
                    </option>
                  ))}
                <option value="__custom">Custom…</option>
              </select>
              <span className="jb-addhint">added at the end · ✕ to adjust</span>
            </div>
          )}

          {visit.status === "in_progress" && showCustom && (
            <div className="jb-custom">
              <div className="jb-custom-row">
                <input
                  className="jb-assign"
                  placeholder="Step name (e.g. Counselling)"
                  value={customStep.name}
                  autoFocus
                  onChange={(e) => setCustomStep((s) => ({ ...s, name: e.target.value }))}
                  onKeyDown={(e) => e.key === "Enter" && addCustomStep()}
                />
                <input
                  type="number"
                  min="1"
                  placeholder="Min"
                  className="jb-dur"
                  value={customStep.min}
                  onChange={(e) => setCustomStep((s) => ({ ...s, min: e.target.value }))}
                  onKeyDown={(e) => e.key === "Enter" && addCustomStep()}
                />
              </div>
              <div className="jb-custom-row">
                <input
                  className="jb-assign"
                  placeholder="Station (optional)"
                  value={customStep.station}
                  onChange={(e) => setCustomStep((s) => ({ ...s, station: e.target.value }))}
                />
                <select
                  className="jb-assign"
                  value={customStep.role}
                  onChange={(e) => setCustomStep((s) => ({ ...s, role: e.target.value }))}
                >
                  <option value="">Role: flow_coordinator</option>
                  {CUSTOM_STEP_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div className="jb-custom-actions">
                <button
                  type="button"
                  className="flow-btn flow-btn-primary"
                  disabled={addStep.isPending}
                  onClick={addCustomStep}
                >
                  Add step
                </button>
                <button type="button" className="flow-btn flow-btn-ghost" onClick={resetCustom}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          <LabPanel lab={visit.lab} />

          {labTrack.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="flow-sec-title" style={{ marginBottom: 4 }}>
                Reports gate
              </div>
              <div className="flow-muted" style={{ marginBottom: 6 }}>
                The consultation opens once results are in. Skip to release it if they are never
                going to arrive.
              </div>
              {labTrack.map((s) => (
                <div key={s.id} className="jb-step">
                  <span className="jb-name">
                    {s.step_name}
                    <span
                      className={`flow-badge ${s.status === "completed" ? "fb-grn" : s.status === "skipped" ? "fb-ink" : "fb-amb"}`}
                      style={{ marginLeft: 6 }}
                    >
                      {s.status === "completed" ? "results in" : s.status}
                    </span>
                    {s.data?.auto_completed === "lab_results" && (
                      <span className="flow-badge fb-ink" style={{ marginLeft: 4 }}>
                        auto
                      </span>
                    )}
                  </span>
                  {!readOnly && !["completed", "skipped"].includes(s.status) && (
                    <button
                      className="jb-remove"
                      title="Skip — releases the consultation"
                      onClick={() =>
                        act(
                          () =>
                            removeStep.mutateAsync({
                              stepId: s.id,
                              reason: "reports not arriving",
                            }),
                          "Gate released",
                        )
                      }
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {!readOnly && visit.status === "in_progress" && (
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button
                className="flow-btn flow-btn-grn"
                style={{ flex: 1 }}
                disabled={advance.isPending}
                onClick={() => act(() => advance.mutateAsync({ visitId: visit.id }), "Advanced")}
              >
                ✓ Force-advance current step
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
