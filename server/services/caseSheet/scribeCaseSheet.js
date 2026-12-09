import pool from "../../config/db.js";
import { buildVisitPayloadFromDb, todaysAppointmentId } from "../prescriptionAutoSave.js";
import { SCRIBE_NOTES_STATUS, SCRIBE_NOTES_SQL } from "../healthray/notesRead.js";
import { formatCaseSheet, dayOf } from "./formatCaseSheet.js";

const MIN_NOTE_LENGTH = 20;

async function vitalsByDay(pid, db) {
  const { rows } = await db.query(
    `SELECT (recorded_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day,
            height, weight, bmi, waist, body_fat, bp_sys, bp_dia,
            bp_standing_sys, bp_standing_dia, pulse, spo2, rbs
       FROM vitals
      WHERE patient_id = $1 AND recorded_at IS NOT NULL
      ORDER BY recorded_at DESC, id DESC`,
    [pid],
  );
  const byDay = new Map();
  for (const { day, ...reading } of rows) {
    const merged = byDay.get(day) || {};
    for (const [key, value] of Object.entries(reading)) {
      if (merged[key] == null && value != null) merged[key] = value;
    }
    byDay.set(day, merged);
  }
  return byDay;
}

function labsByDay(labResults) {
  const byDay = new Map();
  for (const lab of labResults || []) {
    const day = dayOf(lab.test_date);
    if (!day) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(lab);
  }
  return byDay;
}

export async function buildScribeCaseSheet(pid, appointmentId, db = pool) {
  const payload = await buildVisitPayloadFromDb(pid, { appointmentId });
  if (!payload) return null;
  return formatCaseSheet({
    diagnoses: payload.activeDx,
    complaints: payload.complaints,
    history: payload.history,
    vitalsByDay: await vitalsByDay(pid, db),
    labsByDay: labsByDay(payload.labResults),
    visitDay: payload.rxDate,
    medications: payload.activeMeds,
    advice: payload.advice,
    rxNotes: payload.rxNotes,
    referralNote: payload.referralNote,
    plan: payload.appt_plan,
  });
}

const WRITABLE_SQL = (
  a,
) => `(length(btrim(COALESCE(${a}.healthray_clinical_notes, ''))) <= ${MIN_NOTE_LENGTH}
  OR ${SCRIBE_NOTES_SQL(a)})`;

async function writable(pid, appointmentId, db) {
  const { rows } = await db.query(
    `SELECT 1 FROM appointments a WHERE a.id = $1 AND a.patient_id = $2 AND ${WRITABLE_SQL("a")}`,
    [appointmentId, pid],
  );
  return rows.length > 0;
}

export async function saveScribeCaseSheet(pid, appointmentId, db = pool) {
  if (!pid || !appointmentId) return { saved: false, reason: "no-appointment" };
  if (!(await writable(pid, appointmentId, db))) return { saved: false, reason: "healthray" };
  const note = await buildScribeCaseSheet(pid, appointmentId, db);
  if (!note || note.length <= MIN_NOTE_LENGTH) return { saved: false, reason: "empty" };
  const { rowCount } = await db.query(
    `UPDATE appointments a
        SET healthray_clinical_notes = $3,
            notes_read_status = '${SCRIBE_NOTES_STATUS}',
            notes_read_hash = md5($3),
            notes_read_at = NOW(),
            updated_at = NOW()
      WHERE a.id = $1 AND a.patient_id = $2
        AND ${WRITABLE_SQL("a")}
        AND a.healthray_clinical_notes IS DISTINCT FROM $3`,
    [appointmentId, pid, note],
  );
  return { saved: rowCount > 0, reason: rowCount > 0 ? null : "unchanged" };
}

export function refreshScribeCaseSheet(pid, appointmentId) {
  return (async () => saveScribeCaseSheet(pid, appointmentId || (await todaysAppointmentId(pid))))()
    .then((result) => {
      if (result.saved)
        console.log(`[caseSheet] saved pid=${pid} appt=${appointmentId ?? "today"}`);
      return result;
    })
    .catch((e) => {
      console.warn(`[caseSheet] skipped pid=${pid}: ${e.message}`);
      return { saved: false, reason: "error" };
    });
}
