import pool from "../config/db.js";

export async function savePatientSummaryText(appointmentId, body, db = pool) {
  await db.query(
    `UPDATE appointments
        SET post_visit_summary =
              (CASE WHEN jsonb_typeof(post_visit_summary) = 'object'
                    THEN post_visit_summary ELSE '{}'::jsonb END)
              || jsonb_build_object('body', $1::text)
      WHERE id = $2`,
    [body, appointmentId],
  );
}

export async function invalidateAppointmentSummaries(appointmentId) {
  const aid = Number(appointmentId);
  if (!aid) return;
  try {
    await pool.query(
      `UPDATE appointments
         SET post_visit_summary = NULL,
             post_visit_summary_generated_at = NULL
       WHERE id = $1`,
      [aid],
    );
  } catch (err) {
    console.error("[summaryCache] invalidateAppointment failed:", err?.message || err);
  }
}
export async function invalidatePatientSummaries(patientId) {
  const pid = Number(patientId);
  if (!pid) return;
  try {
    await pool.query(
      `UPDATE appointments
         SET post_visit_summary = NULL,
             post_visit_summary_generated_at = NULL
       WHERE id = (
         SELECT id FROM appointments
          WHERE patient_id = $1
          ORDER BY appointment_date DESC NULLS LAST, id DESC
          LIMIT 1
       )
         AND post_visit_summary IS NOT NULL`,
      [pid],
    );
  } catch (err) {
    console.error("[summaryCache] invalidate failed:", err?.message || err);
  }
}
