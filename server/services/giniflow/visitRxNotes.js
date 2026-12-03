import pool from "../../config/db.js";
import { assertVisit } from "./visitAdvice.js";

export async function getVisitRxNotes(visitId, db = pool) {
  await assertVisit(visitId, db);
  const { rows } = await db.query(`SELECT rx_notes FROM giniflow_care_plans WHERE visit_id = $1`, [
    visitId,
  ]);
  return { notes: rows[0]?.rx_notes ?? "" };
}

export async function saveVisitRxNotes(visitId, notes, actorId = null, db = pool) {
  await assertVisit(visitId, db);
  const text = String(notes ?? "").trim() || null;
  const { rows } = await db.query(
    `INSERT INTO giniflow_care_plans (visit_id, rx_notes, authored_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (visit_id) DO UPDATE
        SET rx_notes = EXCLUDED.rx_notes,
            authored_by = COALESCE(giniflow_care_plans.authored_by, EXCLUDED.authored_by),
            updated_at = NOW()
     RETURNING rx_notes AS notes, updated_at`,
    [visitId, text, actorId],
  );
  return rows[0];
}

export async function appointmentRxNotes(appointmentId, db = pool) {
  if (!appointmentId) return null;
  const { rows } = await db
    .query(
      `SELECT cp.rx_notes FROM giniflow_visits v
         JOIN giniflow_care_plans cp ON cp.visit_id = v.id
        WHERE v.appointment_id = $1
        LIMIT 1`,
      [appointmentId],
    )
    .catch(() => ({ rows: [] }));
  return rows[0]?.rx_notes?.trim() || null;
}
