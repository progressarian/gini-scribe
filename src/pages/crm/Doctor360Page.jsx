import { useState, useEffect, useCallback, useRef } from "react";
import { Link, useParams, useNavigate, useSearchParams } from "react-router-dom";
import api from "../../services/api.js";
import ReferralStatusControl from "../../components/crm/ReferralStatusControl.jsx";
import RemovalDialog from "../../components/crm/doctors/RemovalDialog.jsx";
import DoctorHistory from "../../components/crm/doctors/DoctorHistory.jsx";
import VisitChangeDialog from "../../components/crm/doctors/VisitChangeDialog.jsx";
import { errorText } from "../../components/crm/import/importText.js";
import {
  DOCTOR_PRIORITIES,
  RELATIONSHIP_STAGES,
  visitDueStateMeta,
  visitTypeMeta,
  visitSlotMeta,
  visitOutcomeMeta,
  referralStatusLabel,
  attributionStatusMeta,
  removalReasonLabel,
} from "../../../shared/crmVocab.js";

// Doctor 360 (brief §8). Header, KPI cards, and one chronological record of the
// relationship.
//
// The timeline is the point. A rep walking back into a clinic six weeks later
// needs what was actually said last time — so a visit entry shows its notes in
// full, not a summary. Everything else on this page exists to frame that.

const rupees = (n) =>
  n == null ? "—" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 0 });

const when = (iso) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default function Doctor360Page() {
  const { doctorId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Arriving from a visit card: scroll that entry into view and mark it, so the
  // tap lands on the thing it promised rather than the top of a long timeline.
  const focusVisitId = params.get("visit");
  const focusRef = useRef(null);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState(
    params.get("added") ? "Doctor added." : params.get("saved") ? "Changes saved." : null,
  );
  const [actionErr, setActionErr] = useState(null);
  const [visitChange, setVisitChange] = useState(null);
  const [historyKey, setHistoryKey] = useState(0);

  const load = useCallback(
    () =>
      api
        .get(`/api/crm/doctors/${doctorId}`)
        .then(({ data }) => setData(data))
        .catch((e) => setErr(e?.response?.data?.error || "Could not load this doctor")),
    [doctorId],
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!params.get("added") && !params.get("saved")) return;
    const next = new URLSearchParams(params);
    next.delete("added");
    next.delete("saved");
    setParams(next, { replace: true });
  }, []);

  const act = async (fn, done) => {
    setSaving(true);
    setActionErr(null);
    try {
      await fn();
      setNotice(done);
      await load();
      setHistoryKey((n) => n + 1);
    } catch (e) {
      setActionErr(errorText(e, "That did not work. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!data || !focusVisitId || !focusRef.current) return;
    focusRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [data, focusVisitId]);

  const setPriority = async (priority) => {
    setSaving(true);
    try {
      await api.post("/api/crm/doctors/priority", { doctorIds: [doctorId], priority });
      await load();
    } catch (e) {
      setErr(e?.response?.data?.error || "Could not change the priority");
    } finally {
      setSaving(false);
    }
  };

  if (err)
    return (
      <div className="rep">
        <div className="rep__err">{err}</div>
      </div>
    );
  if (!data)
    return (
      <div className="rep">
        <div className="rep__loading">Loading…</div>
      </div>
    );

  const d = data.doctor;
  const k = data.kpis || {};
  const due = d.due_state ? visitDueStateMeta(d.due_state) : null;
  const removed = Boolean(d.deleted_at);
  const removal = data.removal;
  const isLead = Boolean(data.viewer?.is_lead);

  return (
    <div className="rep d360">
      <header className="rep__bar">
        <button className="rep__back" onClick={() => navigate(-1)} aria-label="Back">
          ←
        </button>
        <div className="rep__bar-title">
          <strong>{d.full_name}</strong>
          <span>
            {[d.specialty, d.qualifications].filter(Boolean).join(" · ") || "No specialty recorded"}
          </span>
        </div>
      </header>

      {notice && (
        <div className="rep__toast" role="status">
          {notice}
        </div>
      )}
      {actionErr && (
        <div className="rep__err" role="alert">
          {actionErr}
        </div>
      )}
      {removed && (
        <div className="d360__banner d360__banner--removed" role="status">
          <div>
            <strong>Removed from the CRM</strong> on {when(d.deleted_at)}
            {d.removed_by_name ? ` by ${d.removed_by_name}` : ""}
            {d.removed_reason ? ` — ${removalReasonLabel(d.removed_reason)}` : ""}
            {d.removed_note ? `: ${d.removed_note}` : ""}
          </div>
          {isLead && d.is_active && (
            <button
              type="button"
              className="rep__btn rep__btn--sm"
              disabled={saving}
              onClick={() =>
                act(() => api.post(`/api/crm/doctors/${d.id}/restore`), "Doctor restored.")
              }
            >
              Restore
            </button>
          )}
        </div>
      )}
      {!removed && removal?.status === "pending" && (
        <div className="d360__banner" role="status">
          <div>
            <strong>Removal requested</strong> by {removal.requested_by_name} on{" "}
            {when(removal.created_at)} — {removal.reason_label}
            {removal.note ? `: ${removal.note}` : ""}. Waiting for admin.
          </div>
          {removal.mine && (
            <button
              type="button"
              className="rep__btn rep__btn--sm"
              disabled={saving}
              onClick={() =>
                act(
                  () => api.post(`/api/crm/removal-requests/${removal.id}/cancel`),
                  "Removal request cancelled.",
                )
              }
            >
              Cancel request
            </button>
          )}
          {isLead && (
            <Link to="/crm/home?tab=removals" className="rep__btn rep__btn--sm">
              Review
            </Link>
          )}
        </div>
      )}
      {!removed && removal?.status === "rejected" && (
        <div className="d360__banner" role="status">
          <div>
            <strong>Removal request rejected</strong>
            {removal.decided_by_name ? ` by ${removal.decided_by_name}` : ""} on{" "}
            {when(removal.decided_at)}
            {removal.decision_note ? `: ${removal.decision_note}` : ""}
          </div>
        </div>
      )}

      <div className="d360__meta">
        {[d.clinic_name, d.address_line, d.area, d.territory_name].filter(Boolean).join(" · ") ||
          "No clinic recorded"}
      </div>

      <div className="d360__contact">
        {d.mobile ? (
          <a className="rep__call" href={`tel:${d.mobile}`}>
            Call {d.mobile}
          </a>
        ) : d.clinic_phone ? (
          <a className="rep__call" href={`tel:${d.clinic_phone}`}>
            Clinic {d.clinic_phone}
          </a>
        ) : (
          <span className="rep__flag">No number yet</span>
        )}
        {!removed && (
          <>
            <Link to={`/crm/doctor/${d.id}/edit`} className="rep__btn rep__btn--sm">
              Edit details
            </Link>
            <button
              className="rep__btn rep__btn--sm"
              onClick={() =>
                navigate(`/crm/referral/${d.id}?name=${encodeURIComponent(d.full_name)}`)
              }
            >
              Add referral
            </button>
            <button
              className="rep__btn rep__btn--primary rep__btn--sm"
              onClick={() => navigate(`/crm/visit/${d.id}?name=${encodeURIComponent(d.full_name)}`)}
            >
              Log visit
            </button>
          </>
        )}
      </div>

      <div className="d360__flags">
        {due && <span className={`rep__due rep__due--${due.tone}`}>{due.label}</span>}
        {d.executive_name && <span className="rep__flag">Owned by {d.executive_name}</span>}
        <span className="rep__flag">
          {RELATIONSHIP_STAGES.find((s) => s.value === d.relationship_stage)?.label ||
            d.relationship_stage}
        </span>
        {d.needs_verification && (
          <span className="rep__flag" title={d.verification_note || ""}>
            Check details
          </span>
        )}
        {d.missing_fields?.length > 0 && (
          <span className="rep__flag">Missing: {d.missing_fields.join(", ")}</span>
        )}
      </div>

      <section className="d360__section">
        <span className="rep__label">Priority</span>
        <div className="rep__chips">
          {DOCTOR_PRIORITIES.filter((p) => !p.retired || p.value === d.priority).map((p) => (
            <button
              key={p.value}
              type="button"
              className={`rep__chip ${d.priority === p.value ? "rep__chip--on" : ""}`}
              disabled={saving || removed}
              onClick={() => setPriority(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </section>

      <div className="d360__kpis">
        <Kpi label="Potential / mo" value={rupees(d.estimated_monthly_potential_inr)} />
        <Kpi label="Revenue MTD" value={rupees(k.revenue_mtd_inr)} />
        <Kpi label="Revenue YTD" value={rupees(k.revenue_ytd_inr)} />
        <Kpi label="Referrals MTD" value={k.referrals_mtd ?? 0} />
        <Kpi label="Admissions MTD" value={k.admissions_mtd ?? 0} />
        <Kpi
          label="Conversion"
          value={k.conversion_rate_pct == null ? "—" : `${k.conversion_rate_pct}%`}
        />
        <Kpi label="Visits" value={data.counts.visits} />
        <Kpi
          label="Last referral"
          value={k.last_referral_at ? when(k.last_referral_at) : "None yet"}
        />
      </div>

      <section className="d360__section">
        <span className="rep__label">Timeline</span>
        {data.timeline.length === 0 && (
          <p className="rep__hint">Nothing recorded yet. A logged visit appears here.</p>
        )}
        <ol className="d360__timeline">
          {data.timeline.map((e, i) => (
            <li
              key={`${e.kind}-${e.id || i}`}
              ref={e.id === focusVisitId ? focusRef : null}
              className={`d360__event d360__event--${e.kind} ${
                e.id === focusVisitId ? "d360__event--focus" : ""
              }`}
            >
              <div className="d360__event-head">
                <span className="d360__event-date">{when(e.at)}</span>
                <span className="d360__event-kind">{labelFor(e)}</span>
              </div>
              {e.kind === "visit" && (
                <VisitBody
                  v={e}
                  canChange={e.can_change && !removed}
                  onChange={(mode) => setVisitChange({ mode, visit: e })}
                />
              )}
              {e.kind === "referral" && <ReferralBody r={e} onChanged={load} />}
              {e.kind === "task" && <div className="d360__event-body">{e.title}</div>}
              {e.kind === "stage" && (
                <div className="d360__event-body">
                  {e.from_stage ? `${e.from_stage} → ${e.to_stage}` : `Set to ${e.to_stage}`}
                  {e.reason ? ` — ${e.reason}` : ""}
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      <DoctorHistory doctorId={d.id} refreshKey={historyKey} />

      {!removed && !(removal?.status === "pending" && !isLead) && (
        <div className="d360__danger">
          <button
            type="button"
            className="rep__btn rep__btn--ghost rep__btn--sm d360__remove"
            onClick={() => setRemoving(true)}
          >
            {isLead ? "Remove doctor…" : "Ask to remove this doctor…"}
          </button>
        </div>
      )}

      <RemovalDialog
        open={removing}
        doctor={d}
        isLead={isLead}
        onClose={() => setRemoving(false)}
        onDone={(result) => {
          setRemoving(false);
          setNotice(
            result.status === "removed"
              ? "Doctor removed. Past visits and referrals stay in reports."
              : "Removal request sent to your admin.",
          );
          load();
          setHistoryKey((n) => n + 1);
        }}
      />

      <VisitChangeDialog
        mode={visitChange?.mode}
        visit={visitChange?.visit}
        doctor={d}
        viewerId={data.viewer?.id}
        onClose={() => setVisitChange(null)}
        onDone={(mode) => {
          setVisitChange(null);
          setNotice(mode === "undo" ? "Visit undone." : "Visit updated.");
          load();
        }}
      />
    </div>
  );
}

function labelFor(e) {
  if (e.kind === "visit") {
    const type = visitTypeMeta(e.visit_type)?.label || "Visit";
    const slot = visitSlotMeta(e.visit_slot)?.label;
    return slot ? `${type} · ${slot}` : type;
  }
  if (e.kind === "referral") return "Referral";
  if (e.kind === "task") return "Task done";
  return "Stage change";
}

// A visit shows everything the rep wrote. This is the one place the field notes
// are read back, so nothing is truncated or summarised away.
function VisitBody({ v, canChange, onChange }) {
  const outcome = v.outcome ? visitOutcomeMeta(v.outcome) : null;
  const extras = [
    ["Requirements", v.doctor_requirements],
    ["Objections", v.objections],
    ["Opportunities", v.opportunities_identified],
    ["Commitments", v.commitments],
  ].filter(([, val]) => val);

  return (
    <div className="d360__event-body">
      <div className="d360__event-tags">
        {v.purpose && <span className="d360__tag">{v.purpose}</span>}
        {outcome && <span className={`d360__tag d360__tag--${outcome.tone}`}>{outcome.label}</span>}
        {v.executive_name && <span className="d360__tag">{v.executive_name}</span>}
        {v.has_gps && <span className="d360__tag">📍</span>}
        {v.source === "sheet" && <span className="d360__tag">From sheet</span>}
      </div>
      {v.discussion_notes ? (
        <p className="d360__notes">{v.discussion_notes}</p>
      ) : (
        <p className="d360__notes d360__notes--none">No notes written.</p>
      )}
      {extras.map(([label, val]) => (
        <p key={label} className="d360__extra">
          <strong>{label}:</strong> {val}
        </p>
      ))}
      {v.follow_up_required && (
        <p className="d360__extra">
          <strong>Follow-up</strong>
          {v.next_visit_date ? ` by ${v.next_visit_date}` : ""}
        </p>
      )}
      {canChange && (
        <div className="d360__visit-actions">
          <button type="button" className="asg__link" onClick={() => onChange("edit")}>
            Edit visit
          </button>
          <button type="button" className="asg__link" onClick={() => onChange("undo")}>
            Undo visit
          </button>
        </div>
      )}
    </div>
  );
}

function ReferralBody({ r, onChanged }) {
  const attr = attributionStatusMeta(r.attribution_status);
  return (
    <div className="d360__event-body">
      <div className="d360__event-tags">
        <span className="d360__tag">{r.referral_code}</span>
        <span className="d360__tag">{referralStatusLabel(r.status)}</span>
        {attr && <span className={`d360__tag d360__tag--${attr.tone}`}>{attr.short}</span>}
      </div>
      {r.patient_name_raw && <p className="d360__notes">{r.patient_name_raw}</p>}
      {r.status !== "closed" && r.status !== "lost" && (
        <ReferralStatusControl referral={r} onChanged={onChanged} />
      )}
    </div>
  );
}

function Kpi({ label, value }) {
  return (
    <div className="d360__kpi">
      <span className="d360__kpi-v">{value}</span>
      <span className="d360__kpi-l">{label}</span>
    </div>
  );
}
