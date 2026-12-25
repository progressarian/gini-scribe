import { ClipboardList } from "lucide-react";
import SectionTitle from "../../../components/giniflow/SectionTitle";
import { useEffect, useRef, useState } from "react";
import { VoiceButton } from "../../../components/giniflow/VoiceInput";
import ReferralChips from "./ReferralChips";
import { clearDraftField, writeDraftField } from "../../../lib/consultDraft";
import NextVisitPicker from "../../../components/giniflow/NextVisitPicker";
import TextArea from "../../../components/ui/TextArea.jsx";

// Care plan — gini-doctor-final.html care-plan block.
//
// Five parts: treatment this visit, diet & lifestyle, referrals, next visit and
// goals. Referrals were the missing quarter — the prototype's care plan says
// "treatment · diet · tests · referrals · next visit" (19 §5).
// Goals are structured rather than prose because they are what the NEXT visit's
// in-control / worse classifier measures against (plan §8).
//
// Everything autosaves. A consultation interrupted by a phone call must lose
// nothing — the same rule Scribe's active_visits established.

const emptyGoal = () => ({ test: "", target: "", unit: "" });

export default function CarePlanSection({
  consult,
  visitId,
  onSave,
  saving,
  readOnly,
  onToast,
  flushRef,
  restored,
  onNextVisit,
}) {
  // getConsult always sends an object, never null — but a blank consult screen
  // mid-clinic is a bad way to find out that changed.
  const saved = consult.carePlan || {};
  const [plan, setPlan] = useState(() => ({
    treatment: saved.treatment || "",
    lifestyle: saved.lifestyle || "",
    internalNote: saved.internal_note || saved.internalNote || "",
    nextVisitDate: saved.next_visit_date || "",
    nextVisitInterval: saved.next_visit_interval || "",
    smbg: !!saved.smbg,
    monitoringNote: saved.monitoring_note || "",
    needsAdmission: !!saved.needs_admission,
    labAtGini: saved.lab_at_gini ?? null,
    labTestDate: saved.lab_test_date || "",
    onlineConsultDate: saved.online_consult_date || "",
    onlineConsultNote: saved.online_consult_note || "",
    goals: saved.goals?.length ? saved.goals : [emptyGoal()],
  }));
  const [savedAt, setSavedAt] = useState(null);
  const dirty = useRef(false);
  const latestPlan = useRef(null);
  const appliedRestore = useRef(false);
  // Edits typed but not yet sent. The debounce clears it; leaving the page
  // flushes on it.
  const unsent = useRef(false);
  const payload = {
    ...plan,
    nextVisitDate: plan.nextVisitDate || null,
    labTestDate: plan.labAtGini ? plan.labTestDate || null : null,
    onlineConsultDate: plan.onlineConsultDate || null,
    onlineConsultNote: plan.onlineConsultDate ? plan.onlineConsultNote || null : null,
    goals: plan.goals.filter((g) => g.test.trim() && g.target.trim()),
  };
  const flush = useRef(null);
  flush.current = () => {
    if (readOnly || !unsent.current) return;
    unsent.current = false;
    onSave(payload);
  };

  // Debounced autosave rather than save-on-blur: a doctor who closes the tab
  // mid-sentence has still said something worth keeping.
  useEffect(() => {
    if (appliedRestore.current || readOnly || restored?.carePlan === undefined) return;
    appliedRestore.current = true;
    dirty.current = true;
    unsent.current = true;
    setPlan({
      ...restored.carePlan,
      smbg: !!restored.carePlan.smbg,
      monitoringNote: restored.carePlan.monitoringNote || "",
      needsAdmission: !!restored.carePlan.needsAdmission,
      labAtGini: restored.carePlan.labAtGini ?? null,
      labTestDate: restored.carePlan.labTestDate || "",
      onlineConsultDate: restored.carePlan.onlineConsultDate ?? saved.online_consult_date ?? "",
      onlineConsultNote: restored.carePlan.onlineConsultNote ?? saved.online_consult_note ?? "",
      goals: restored.carePlan.goals?.length ? restored.carePlan.goals : [emptyGoal()],
    });
  }, [restored, readOnly]);

  useEffect(() => {
    if (!dirty.current) return;
    latestPlan.current = JSON.stringify(plan);
    writeDraftField(visitId, "carePlan", plan);
  }, [plan, visitId]);

  useEffect(() => {
    if (readOnly || !dirty.current) return undefined;
    const sent = JSON.stringify(plan);
    const id = setTimeout(() => {
      unsent.current = false;
      onSave(payload, () => {
        setSavedAt(Date.now());
        if (latestPlan.current === sent) clearDraftField(visitId, "carePlan");
      });
    }, 900);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, onSave, readOnly]);

  // Stepping out unmounts this section, and the pending timer died with it —
  // the last sentence typed was lost while the screen still read "Draft".
  useEffect(() => () => flush.current?.(), []);

  // "Save & step out" saves BEFORE it releases the room rather than relying on
  // the unmount above, so the order is the one the button promises.
  if (flushRef) flushRef.current = () => flush.current?.();

  const set = (field) => (e) => {
    dirty.current = true;
    unsent.current = true;
    setPlan((p) => ({ ...p, [field]: e.target.value }));
  };

  useEffect(() => {
    onNextVisit?.(plan.nextVisitDate || null);
  }, [plan.nextVisitDate, onNextVisit]);

  const setNextVisit = ({ interval, date }) => {
    dirty.current = true;
    unsent.current = true;
    setPlan((p) => ({ ...p, nextVisitInterval: interval, nextVisitDate: date }));
  };

  const setSmbg = (smbg) => {
    dirty.current = true;
    unsent.current = true;
    setPlan((p) => ({ ...p, smbg }));
  };

  const setNeedsAdmission = (needsAdmission) => {
    dirty.current = true;
    unsent.current = true;
    setPlan((p) => ({ ...p, needsAdmission }));
  };

  const setLabPlan = ({ labAtGini, labTestDate }) => {
    dirty.current = true;
    unsent.current = true;
    setPlan((p) => ({ ...p, labAtGini, labTestDate }));
  };

  const setOnlineConsult = ({ date, note }) => {
    dirty.current = true;
    unsent.current = true;
    setPlan((p) => ({ ...p, onlineConsultDate: date, onlineConsultNote: note }));
  };

  const setMonitoringNote = (monitoringNote) => {
    dirty.current = true;
    unsent.current = true;
    setPlan((p) => ({ ...p, monitoringNote }));
  };

  const setGoal = (i, field) => (e) => {
    dirty.current = true;
    unsent.current = true;
    setPlan((p) => {
      const goals = p.goals.map((g, gi) => (gi === i ? { ...g, [field]: e.target.value } : g));
      // Keep exactly one blank row at the end so adding a goal needs no button.
      if (i === goals.length - 1 && (goals[i].test || goals[i].target)) goals.push(emptyGoal());
      return { ...p, goals };
    });
  };

  return (
    <section className="csec" id="s-plan">
      <div className="cs-head">
        <SectionTitle icon={ClipboardList}>Care plan</SectionTitle>
        <span className="cs-sub">
          treatment · diet · referrals · next visit
          {saving ? " · saving…" : savedAt ? " · saved" : ""}
        </span>
        {!readOnly && (
          <div className="cs-head-r">
            <VoiceButton
              small
              label="Dictate"
              title="Dictate the treatment plan"
              onText={(text) => {
                dirty.current = true;
                unsent.current = true;
                setPlan((prev) => ({
                  ...prev,
                  treatment: prev.treatment ? `${prev.treatment.trim()} ${text}` : text,
                }));
              }}
            />
          </div>
        )}
      </div>

      <label className="cp-lab" htmlFor="cp-treat">
        Treatment plan this visit
      </label>
      <TextArea
        id="cp-treat"
        className="cp-text"
        rows={3}
        disabled={readOnly}
        value={plan.treatment}
        placeholder="e.g. Atchol 20→40mg — LDL 127 above target"
        onChange={set("treatment")}
      />

      <label className="cp-lab" htmlFor="cp-life">
        Diet &amp; lifestyle
      </label>
      <TextArea
        id="cp-life"
        className="cp-text"
        rows={3}
        disabled={readOnly}
        value={plan.lifestyle}
        placeholder="What the patient should change before the next visit"
        onChange={set("lifestyle")}
      />

      <ReferralChips visitId={visitId} readOnly={readOnly} onToast={onToast} />

      <NextVisitPicker
        visitId={visitId}
        fromDate={consult.visitDate}
        interval={plan.nextVisitInterval}
        date={plan.nextVisitDate}
        disabled={readOnly}
        onChange={setNextVisit}
        smbg={plan.smbg}
        onSmbgChange={setSmbg}
        monitoringNote={plan.monitoringNote}
        onMonitoringNoteChange={setMonitoringNote}
        needsAdmission={plan.needsAdmission}
        onNeedsAdmissionChange={setNeedsAdmission}
        labPlan={{ labAtGini: plan.labAtGini, labTestDate: plan.labTestDate }}
        onLabPlanChange={setLabPlan}
        onlineConsult={{ date: plan.onlineConsultDate, note: plan.onlineConsultNote }}
        onOnlineConsultChange={setOnlineConsult}
      />

      <span className="cp-lab">
        Goals for next visit
        <em> — what the next visit measures against</em>
      </span>
      <div className="cp-goals">
        {plan.goals.map((g, i) => (
          <div className="cp-goal" key={i}>
            <input
              className="cp-inp"
              placeholder="HbA1c"
              aria-label="Test"
              disabled={readOnly}
              value={g.test}
              onChange={setGoal(i, "test")}
            />
            <input
              className="cp-inp"
              placeholder="<7.0"
              aria-label="Target"
              disabled={readOnly}
              value={g.target}
              onChange={setGoal(i, "target")}
            />
            <input
              className="cp-inp cp-unit"
              placeholder="%"
              aria-label="Unit"
              disabled={readOnly}
              value={g.unit || ""}
              onChange={setGoal(i, "unit")}
            />
          </div>
        ))}
      </div>

      <label className="cp-lab" htmlFor="cp-note">
        Doctor's internal note
        <em> — not shown to the patient</em>
      </label>
      <TextArea
        id="cp-note"
        className="cp-text"
        rows={2}
        disabled={readOnly}
        value={plan.internalNote}
        onChange={set("internalNote")}
      />
    </section>
  );
}
