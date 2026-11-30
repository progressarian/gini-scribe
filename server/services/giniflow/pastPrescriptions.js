import pool from "../../config/db.js";
import { IST_TODAY } from "./statusEngine.js";

const PAST_PRESCRIPTION_LIMIT = 20;

const PAST_PRESCRIPTIONS_SQL = `
  SELECT latest.*
    FROM (
      SELECT DISTINCT ON (v.patient_id)
             v.id AS visit_id, v.visit_date::text AS visit_date,
             p.name, p.file_no, p.age, p.sex,
             COALESCE(doc.short_name, doc.name) AS doctor_name
        FROM giniflow_visits v
        JOIN patients p ON p.id = v.patient_id
        LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
        JOIN LATERAL (
          SELECT e.actor_id FROM giniflow_visit_events e
           WHERE e.visit_id = v.id AND e.meta->>'source' = 'consult_finalize'
             AND e.meta ? 'consultation_id'
           ORDER BY e.occurred_at DESC LIMIT 1
        ) finalized ON TRUE
       WHERE v.visit_date < ${IST_TODAY}
         AND COALESCE(p.is_blocked, FALSE) = FALSE
         AND (p.name ILIKE '%' || $1 || '%' OR p.file_no ILIKE '%' || $1 || '%')
         AND ($2::int IS NULL
              OR $2::int IN (v.assigned_doctor_id, v.assigned_sd_id, finalized.actor_id))
       ORDER BY v.patient_id, v.visit_date DESC
    ) latest
   ORDER BY latest.visit_date DESC, latest.name
   LIMIT ${PAST_PRESCRIPTION_LIMIT}`;

export async function findPastPrescriptions(q, { doctorId, isAdmin = false }, db = pool) {
  if (!isAdmin && !doctorId) return [];
  const term = q.replace(/[%_\\]/g, "\\$&");
  const { rows } = await db.query(PAST_PRESCRIPTIONS_SQL, [term, isAdmin ? null : doctorId]);
  return rows.map((r) => ({
    visitId: r.visit_id,
    visitDate: r.visit_date,
    name: r.name,
    fileNo: r.file_no,
    age: r.age,
    sex: r.sex,
    doctorName: r.doctor_name,
  }));
}
