import { Phone, Pill, Printer } from "lucide-react";
import Ico from "../giniflow/Ico";
import { memo, useRef, useCallback, useMemo } from "react";
import { MED_COLORS } from "./helpers";
import { TIME_SLOTS, printMedCard, getTimeSlots } from "./medCardPrint";
import { formatWhenToTake } from "../../config/medicationTimings";
import { cleanNote } from "../../utils/cleanNote";

// Strips "null" strings, undefined, empty — and healthray:id markers via cleanNote.
const s = (v) => {
  if (!v || v === "null") return "";
  const cleaned = cleanNote(String(v).trim());
  return cleaned || "";
};

// Groups pre-indexed meds by time slot without overwriting _idx
function groupBySlot(meds) {
  const g = {};
  meds.forEach((m) => {
    getTimeSlots(m).forEach((slot) => {
      (g[slot] ||= []).push(m);
    });
  });
  return {
    grouped: g,
    slotsWithMeds: TIME_SLOTS.filter((s) => g[s.key]?.length > 0),
  };
}

function MedRow({ m }) {
  return (
    <div className="mtr" style={{ marginTop: 5 }}>
      <div className="mmain">
        <div className="mdot" style={{ background: MED_COLORS[m._idx % MED_COLORS.length] }} />
        <div>
          <div className="mbrand">{s(m.name)}</div>
          <div className="mgen">{s(m.composition) || s(m.patient_notes)}</div>
        </div>
      </div>
      <div className="mtd">{s(m.dose)}</div>
      <div className="mtd">
        {s(m.frequency) || "OD"}
        {(() => {
          const wt = formatWhenToTake(m.when_to_take);
          const display = wt || s(m.timing);
          return display ? ` · ${display}` : "";
        })()}
        {s(m.instructions) ? (
          <div style={{ fontSize: 11, color: "var(--t3)", marginTop: 2 }}>{s(m.instructions)}</div>
        ) : (
          ""
        )}
      </div>
      <div>{s(m.indication) && <span className="mfor">{s(m.indication)}</span>}</div>
      {s(m.timing) && (
        <>
          <br />
          <span style={{ fontSize: 11, color: "var(--t3)" }}>{s(m.timing)}</span>
        </>
      )}
    </div>
  );
}

const VisitMedCard = memo(function VisitMedCard({ patient, activeMeds }) {
  const cardRef = useRef(null);

  const mainMeds = useMemo(
    () =>
      (activeMeds || []).filter((m) => !m.parent_medication_id && m.visit_status !== "previous"),
    [activeMeds],
  );

  const indexedMeds = useMemo(() => mainMeds.map((m, i) => ({ ...m, _idx: i })), [mainMeds]);

  const { grouped, slotsWithMeds } = useMemo(() => groupBySlot(indexedMeds), [indexedMeds]);

  const handlePrint = useCallback(() => {
    printMedCard(patient, mainMeds);
  }, [patient, mainMeds]);

  return (
    <div className="panel-body">
      <div className="sc">
        <div className="sch">
          <div className="sct">
            <div className="sci ic-g">
              <Ico as={Pill} size={15} />
            </div>
            Medicine Card — Patient Language
          </div>
          <button className="btn" onClick={handlePrint}>
            <Ico as={Printer} size={14} /> Print Card
          </button>
        </div>
        <div className="scb" ref={cardRef}>
          {mainMeds.length > 1 && (
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--t2)", marginBottom: 14 }}>
              {s(patient.name) || "Aap"} ji, apni dawaiyan roz iss tarah leni hain:
            </div>
          )}

          {slotsWithMeds.map((slot) => (
            <div key={slot.key} className="mc-mg" style={{ marginBottom: 12 }}>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: `var(${slot.colorVar})`,
                  textTransform: "uppercase",
                  letterSpacing: ".5px",
                  marginBottom: 6,
                  padding: "5px 10px",
                  background: `var(--${slot.bgCls})`,
                  borderRadius: 6,
                  display: "inline-block",
                  ...(slot.border ? { border: "1px solid var(--border)" } : {}),
                }}
              >
                {slot.emoji} {slot.label}
              </div>
              {grouped[slot.key].map((m) => (
                <MedRow key={m.id || m._idx} m={m} />
              ))}
            </div>
          ))}

          {slotsWithMeds.length === 0 &&
            indexedMeds.map((m) => <MedRow key={m.id || m._idx} m={m} />)}

          {mainMeds.length === 0 && (
            <div style={{ fontSize: 13, color: "var(--t3)", padding: 20, textAlign: "center" }}>
              No active medications
            </div>
          )}

          <div className="noticebar pri" style={{ marginTop: 10 }}>
            <span>
              <Ico as={Phone} size={14} />
            </span>
            <span className="ni pri">
              Koi problem ho? Gini Health se contact karein: +91 8146320100 (WhatsApp available)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});

// Re-export util members so existing callers (e.g. VisitPlan.jsx) keep working
export { TIME_SLOTS, groupMedsBySlot, printMedCard } from "./medCardPrint";
export { getTimeSlots, getTimeSlot, buildMedCardPrintHTML } from "./medCardPrint";

export default VisitMedCard;
