import pool from "../../config/db.js";
import { SCRIBE_NOTES_STATUS } from "../healthray/notesRead.js";

const NOT_ATTENDED = ["cancelled", "no_show"];

export async function visitContext(patientId, visitDate, doctorId = null, db = pool) {
  const { rows } = await db.query(
    `SELECT
       (SELECT to_jsonb(same_day) FROM (
          SELECT a.id, a.consultation_id, a.doctor_name, a.doctor_id, a.status, a.time_slot,
                 a.notes_read_status IS NOT DISTINCT FROM '${SCRIBE_NOTES_STATUS}' AS written_in_scribe
            FROM appointments a
           WHERE a.patient_id = $1 AND a.appointment_date = $2::date
             AND COALESCE(a.status, '') <> ALL ($3::text[])
           UNION ALL
          SELECT NULL, c.id, c.con_name, c.con_doctor_id, c.status, NULL, FALSE
            FROM consultations c
           WHERE c.patient_id = $1 AND c.visit_date = $2::date) same_day
         ORDER BY id IS NULL, doctor_id IS NOT DISTINCT FROM $4::int DESC, id, consultation_id
         LIMIT 1) AS existing,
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
    [patientId, visitDate, NOT_ATTENDED, doctorId],
  );
  return rows[0];
}
