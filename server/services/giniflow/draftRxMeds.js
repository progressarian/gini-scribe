import pool from "../../config/db.js";

export const DISPENSABLE = ["continued", "changed", "new"];

const keyOf = (name, pharmacyMatch) =>
  String(pharmacyMatch || name || "")
    .trim()
    .toUpperCase();

const draftFields = (item) => ({
  name: item.medicine_name,
  pharmacy_match: item.pharmacy_match,
  composition: item.composition,
  dose: item.dose,
  previous_dose: item.previous_dose,
  frequency: item.frequency,
  timing: item.timing,
  timing_category: item.timing_category,
  time_of_day: item.time_of_day,
  times_of_day: item.times_of_day,
  route: item.route,
  form: item.form,
  clinical_note: item.reason,
  instructions: item.patient_instruction,
  drug_class: item.drug_class,
});

const withoutEmpty = (fields) =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null && v !== ""));

export async function appointmentRxItems(appointmentId, db = pool) {
  if (!appointmentId) return [];
  const { rows } = await db.query(
    `SELECT i.medicine_name, i.pharmacy_match, i.change_type, i.hold_until,
            i.resume_on::text AS resume_on
       FROM giniflow_rx_items i
       JOIN giniflow_visits v ON v.id = i.visit_id
      WHERE v.appointment_id = $1
      ORDER BY i.sort_order, i.created_at`,
    [appointmentId],
  );
  return rows;
}

const holdOf = (item) =>
  item.change_type === "paused"
    ? {
        change_type: "paused",
        hold_until: item.hold_until || null,
        resume_on: item.resume_on ? String(item.resume_on).slice(0, 10) : null,
      }
    : {};

export function withStationOrder(meds = [], items = []) {
  const placed = new Map();
  items.forEach((item, i) => {
    const key = keyOf(item.medicine_name, item.pharmacy_match);
    if (key && !placed.has(key)) placed.set(key, { position: i, item });
  });
  if (!placed.size) {
    return meds.map((m) => (m.sort_order > 0 ? { ...m, rx_position: m.sort_order - 1 } : m));
  }
  return meds.map((m) => {
    const hit = placed.get(keyOf(m.name, m.pharmacy_match));
    return hit ? { ...m, rx_position: hit.position, ...holdOf(hit.item) } : m;
  });
}

export function applyDraftMedicines(activeMeds = [], items = []) {
  const decided = items.filter((i) => i.approval_status !== "pending");
  const meds = new Map(activeMeds.map((m) => [keyOf(m.name, m.pharmacy_match), { ...m }]));

  for (const item of decided) {
    const key = keyOf(item.medicine_name, item.pharmacy_match);
    if (!key) continue;
    if (item.change_type === "stopped") {
      meds.delete(key);
      continue;
    }
    if (item.change_type === "paused") {
      if (meds.has(key)) meds.set(key, { ...meds.get(key), change_type: "paused" });
      continue;
    }
    if (!DISPENSABLE.includes(item.change_type)) continue;
    const existing = meds.get(key);
    meds.set(key, {
      ...(existing || { id: null, is_active: true }),
      ...withoutEmpty(draftFields(item)),
      change_type: item.change_type,
      is_new: item.change_type === "new",
    });
  }

  return withStationOrder([...meds.values()], decided);
}
