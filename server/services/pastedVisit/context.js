import pool from "../../config/db.js";

const NOT_ATTENDED = ["cancelled", "no_show"];

export async function visitContext(patientId, visitDate, db = pool) {
  const { rows } = await db.query(
    `SELECT
       (SELECT to_jsonb(x) FROM (
          SELECT a.id, a.doctor_name, a.status, a.time_slot
            FROM appointments a
           WHERE a.patient_id = $1 AND a.appointment_date = $2::date
             AND COALESCE(a.status, '') <> ALL ($3::text[])
           UNION ALL
          SELECT NULL, c.con_name, c.status, NULL
            FROM consultations c
           WHERE c.patient_id = $1 AND c.visit_date = $2::date
           LIMIT 1) x) AS existing,
       (SELECT MAX(day)::text FROM (
          SELECT a.appointment_date AS day FROM appointments a
           WHERE a.patient_id = $1 AND a.appointment_date > $2::date
             AND a.status IN ('seen', 'completed', 'checkedin', 'in_visit', 'in-progress')
           UNION ALL
          SELECT c.visit_date FROM consultations c
           WHERE c.patient_id = $1 AND c.visit_date > $2::date
           UNION ALL
          SELECT GREATEST(m.last_prescribed_date, m.started_date) FROM medications m
           WHERE m.patient_id = $1
             AND GREATEST(m.last_prescribed_date, m.started_date) > $2::date) later) AS newer_date`,
    [patientId, visitDate, NOT_ATTENDED],
  );
  return rows[0];
}
