import pool from "../../config/db.js";
import { visitForAppointment } from "./consultScope.js";
import { DISPENSABLE, draftFields } from "./draftRxMeds.js";
import { whenToTakeFor } from "../../../shared/giniflowMedTiming.js";

const SAVED_COLUMNS = `source_medication_id, medicine_name, pharmacy_match, composition, dose,
  previous_dose, frequency, timing, timing_category, timing_categories, time_of_day, times_of_day,
  route, form, duration, reason, patient_instruction, change_type, stop_reason, hold_until,
  hold_reason, resume_on, drug_class, sort_order`;

const SAVED_KEY = "UPPER(COALESCE(i.pharmacy_match, i.medicine_name))";

export const medicineKey = (name, pharmacyMatch) =>
  String(pharmacyMatch || name || "")
    .trim()
    .toUpperCase();

export const itemKey = (item) => medicineKey(item.medicine_name, item.pharmacy_match);

const lineText = (item) =>
  [item.dose, item.frequency].filter(Boolean).join(", ") || "no dose written";

export function assertNoRepeatedMedicine(items) {
  const lines = new Map();
  for (const item of items.filter((i) => DISPENSABLE.includes(i.change_type))) {
    lines.set(itemKey(item), [...(lines.get(itemKey(item)) ?? []), item]);
  }
  const repeated = [...lines.values()].filter((same) => same.length > 1);
  if (!repeated.length) return;
  const listed = repeated
    .map((same) => `${same[0].medicine_name} (${same.map(lineText).join(" / ")})`)
    .join("; ");
  throw Object.assign(
    new Error(
      `On this prescription more than once: ${listed}. Keep the correct line, remove the other, then try again.`,
    ),
    { status: 409, code: "medicine_repeated" },
  );
}

export async function keepStartingMedicines(client, visitId) {
  await client.query(
    `UPDATE giniflow_visit_consults c
        SET starting_medicines = (
              SELECT COALESCE(jsonb_agg(to_jsonb(m)), '[]'::jsonb)
                FROM medications m
                JOIN giniflow_visits v ON v.patient_id = m.patient_id
               WHERE v.id = c.visit_id AND m.is_active AND m.external_doctor IS NULL)
      WHERE c.visit_id = $1 AND c.starting_medicines IS NULL`,
    [visitId],
  );
}

export async function startFromBefore(client, visitId, visit) {
  await client.query(
    `UPDATE giniflow_visit_consults
        SET starting_medicines = (
              SELECT COALESCE(jsonb_agg(
                       CASE WHEN m.is_active
                              AND NOT (m.change_type = 'changed' AND m.consultation_id = $4)
                            THEN to_jsonb(m)
                            ELSE to_jsonb(m) || jsonb_build_object(
                              'is_active', TRUE, 'change_type', 'continued',
                              'stopped_date', NULL, 'stop_reason', NULL,
                              'dose', CASE WHEN m.change_type = 'changed'
                                           THEN COALESCE(m.previous_dose, m.dose) ELSE m.dose END)
                       END), '[]'::jsonb)
                FROM medications m
               WHERE m.patient_id = $2 AND m.external_doctor IS NULL
                 AND m.started_date IS DISTINCT FROM $3::date
                 AND (m.is_active
                      OR m.stopped_date = $3::date
                      OR (m.change_type = 'stopped' AND m.consultation_id = $4)))
      WHERE visit_id = $1 AND starting_medicines IS NULL`,
    [visitId, visit.patient_id, visit.visit_date, visit.consultation_id],
  );
}

export async function saveConsultMedicines(client, { visitId, consultId, items }) {
  await client.query(`DELETE FROM giniflow_consult_rx_items WHERE consult_id = $1`, [consultId]);
  if (!items.length) return;
  await client.query(
    `INSERT INTO giniflow_consult_rx_items (visit_id, consult_id, ${SAVED_COLUMNS})
     SELECT $1, $2, ${SAVED_COLUMNS.replace(
       "source_medication_id",
       "(SELECT m.id FROM medications m WHERE m.id = picked.source_medication_id)",
     )}
       FROM (
         SELECT DISTINCT ON (${SAVED_KEY}) i.*
           FROM jsonb_populate_recordset(NULL::giniflow_consult_rx_items, $3::jsonb) i
          ORDER BY ${SAVED_KEY}, (i.change_type = 'stopped'), i.sort_order
       ) picked`,
    [visitId, consultId, JSON.stringify(items.map((i, n) => ({ ...i, sort_order: n + 1 })))],
  );
}

export async function consultMedicines(db, consultId) {
  const { rows } = await db.query(
    `SELECT ${SAVED_COLUMNS.replace("resume_on", "resume_on::text AS resume_on").replace(
      "time_of_day,",
      "time_of_day::text AS time_of_day,",
    )}
       FROM giniflow_consult_rx_items WHERE consult_id = $1 ORDER BY sort_order, created_at`,
    [consultId],
  );
  return rows;
}

export async function otherDoctorMedicines(db, visitId, consultId) {
  if (!consultId) return [];
  const { rows } = await db.query(
    `SELECT i.medicine_name, i.pharmacy_match, i.drug_class, i.change_type
       FROM giniflow_visit_consults c
       JOIN giniflow_consult_rx_items i ON i.consult_id = c.id
      WHERE c.visit_id = $1 AND c.id <> $2 AND c.status = 'done'
        AND i.change_type <> 'stopped'
     UNION ALL
     SELECT i.medicine_name, i.pharmacy_match, i.drug_class, i.change_type
       FROM giniflow_visit_consults c
       JOIN giniflow_rx_items i ON i.visit_id = c.visit_id AND i.consult_id = c.id
      WHERE c.visit_id = $1 AND c.id <> $2 AND c.status <> 'done'
        AND i.change_type <> 'stopped'
        AND i.approval_status IS DISTINCT FROM 'rejected'`,
    [visitId, consultId],
  );
  return rows;
}

export async function keysHeldByOther(db, visitId, consultId) {
  const rows = await otherDoctorMedicines(db, visitId, consultId);
  return new Set(rows.filter((i) => DISPENSABLE.includes(i.change_type)).map(itemKey));
}

export function medicinesOfConsult(chart, items) {
  const byKey = new Map(chart.map((m) => [medicineKey(m.name, m.pharmacy_match), m]));
  const own = items
    .filter((i) => i.change_type !== "stopped")
    .map((i) => ({
      ...(byKey.get(itemKey(i)) || { id: null }),
      ...draftFields(i),
      when_to_take: whenToTakeFor(i.timing_categories),
      is_active: true,
      is_new: i.change_type === "new",
      change_type: i.change_type,
      hold_until: i.hold_until,
      resume_on: i.resume_on,
      sort_order: i.sort_order,
    }));
  return [...own, ...chart.filter((m) => m.external_doctor)];
}

export async function chartForConsult(db, consultId, chart) {
  if (!consultId) return chart;
  const { rows } = await db.query(
    `SELECT status, starting_medicines FROM giniflow_visit_consults WHERE id = $1`,
    [consultId],
  );
  if (rows[0]?.status === "done") {
    return medicinesOfConsult(chart, await consultMedicines(db, consultId));
  }
  if (!rows[0]?.starting_medicines) return chart;
  return [...rows[0].starting_medicines, ...chart.filter((m) => m.external_doctor)];
}

export async function chartForAppointment(appointmentId, chart, db = pool) {
  const visit = await visitForAppointment(db, appointmentId);
  return chartForConsult(db, visit?.key.id, chart);
}

export async function otherConsultOf(db, appointmentId) {
  const visit = await visitForAppointment(db, appointmentId);
  if (!visit?.key.id) return null;
  const { rows } = await db.query(
    `SELECT id, appointment_id, consultation_id FROM giniflow_visit_consults
      WHERE visit_id = $1 AND id <> $2`,
    [visit.visitId, visit.key.id],
  );
  return rows[0] ?? null;
}
