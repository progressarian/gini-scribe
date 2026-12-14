import { consultKeysReady } from "../giniflow/consultScope.js";
import {
  chartForConsult,
  consultMedicines,
  saveConsultMedicines,
} from "../giniflow/consultMedicines.js";
import { stripFormPrefix, canonicalMedKey } from "../medication/normalize.js";
import { normalizeWhenToTake } from "../../schemas/index.js";
import { SLOT_ORDER, WHEN_TO_TAKE_SLOT } from "../../../shared/giniflowMedTiming.js";

export async function healthrayConsult(db, patientId, healthrayId) {
  if (!patientId || !healthrayId || !(await consultKeysReady(db))) return null;
  const { rows } = await db.query(
    `SELECT c.id, c.visit_id, c.status, c.finalized_source, c.consultation_id,
            other.consultation_id AS other_consultation_id
       FROM appointments a
       JOIN giniflow_visit_consults c ON c.appointment_id = a.id
       JOIN giniflow_visit_consults other ON other.visit_id = c.visit_id AND other.id <> c.id
      WHERE a.patient_id = $1 AND a.healthray_id::text = $2::text
      LIMIT 1`,
    [patientId, String(healthrayId)],
  );
  return rows[0] ?? null;
}

const chartRow = (m) => ({
  name: m.name,
  dose: m.dose,
  frequency: m.frequency,
  timing: m.timing,
  route: m.route,
  is_active: true,
});

export async function ownMedicines(db, consult) {
  const saved = await consultMedicines(db, consult.id);
  const current = saved.length
    ? saved.filter((i) => i.change_type !== "stopped").map((i) => ({ ...i, name: i.medicine_name }))
    : await chartForConsult(db, consult.id, []);
  return {
    current: current.map(chartRow),
    stopped: saved
      .filter((i) => i.change_type === "stopped")
      .map((i) => ({ name: i.medicine_name, dose: i.dose, stop_reason: i.stop_reason })),
  };
}

const slotsOf = (med) => {
  const slots = (normalizeWhenToTake(med.when_to_take) || [])
    .map((w) => WHEN_TO_TAKE_SLOT.get(String(w).trim().toLowerCase()))
    .filter((slot) => SLOT_ORDER.has(slot));
  return slots.length ? slots : null;
};

const asItem = (med) => {
  const { name: cleanName, form } = stripFormPrefix(med.name);
  const name = cleanName || med.name;
  const slots = slotsOf(med);
  return {
    medicine_name: name,
    pharmacy_match: canonicalMedKey(name) || null,
    dose: med.dose || null,
    frequency: med.frequency || null,
    timing: med.timing || null,
    timing_category: slots?.[0] ?? null,
    timing_categories: slots,
    route: med.route || "Oral",
    form: form || null,
    patient_instruction:
      typeof med.instructions === "string" ? med.instructions.trim() || null : null,
    change_type: "continued",
  };
};

export const saveHealthrayMedicines = (db, consult, meds) =>
  saveConsultMedicines(db, {
    visitId: consult.visit_id,
    consultId: consult.id,
    items: meds.filter((m) => m?.name).map(asItem),
  });
