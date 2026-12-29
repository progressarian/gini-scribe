import pool from "../../config/db.js";
import { tableReady } from "../slots/readiness.js";
import { consultKeyToWrite } from "./consultScope.js";
import { assertVisit } from "./visitAdvice.js";

const notesReady = tableReady("patient_follow_up_notes");

export async function getVisitFollowUpNote(visitId, db = pool) {
  await assertVisit(visitId, db);
  const { rows } = await db.query(
    `SELECT n.note AS text, n.updated_at, d.name AS updated_by
       FROM giniflow_visits v
       JOIN patient_follow_up_notes n ON n.patient_id = v.patient_id
       LEFT JOIN doctors d ON d.id = n.updated_by
      WHERE v.id = $1`,
    [visitId],
  );
  return { ...rows[0], text: rows[0]?.text ?? "", suggestions: [] };
}

export async function saveVisitFollowUpNote(visitId, text, actorId = null, db = pool) {
  await assertVisit(visitId, db);
  const value = String(text ?? "").trim() || null;
  const key = await consultKeyToWrite(db, visitId);
  const { rows } = await db.query(
    `WITH saved AS (
       INSERT INTO patient_follow_up_notes (patient_id, note, updated_by)
       SELECT patient_id, $2, $3 FROM giniflow_visits WHERE id = $1
       ON CONFLICT (patient_id) DO UPDATE
          SET note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = NOW()
       RETURNING note, updated_at, updated_by
     ), plan_touched AS (
       INSERT INTO giniflow_care_plans (visit_id${key.column}, authored_by)
       VALUES ($1${key.value}, $3)
       ON CONFLICT (visit_id${key.column}) DO UPDATE SET updated_at = NOW()
     )
     SELECT s.note AS text, s.updated_at, d.name AS updated_by
       FROM saved s LEFT JOIN doctors d ON d.id = s.updated_by`,
    [visitId, value, actorId],
  );
  return rows[0];
}

export async function patientFollowUpNote(patientId, db = pool) {
  if (!(await notesReady(db))) return null;
  const { rows } = await db.query(
    `SELECT note FROM patient_follow_up_notes WHERE patient_id = $1`,
    [patientId],
  );
  return rows[0]?.note ?? null;
}
