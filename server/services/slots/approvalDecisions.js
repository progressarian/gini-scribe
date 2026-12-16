import pool from "../../config/db.js";
import { approvalsReady } from "./approvalStore.js";

export async function myDecidedRequests(doctorId, { client = pool } = {}) {
  if (!doctorId || !(await approvalsReady(client))) return [];
  const { rows } = await client.query(
    `SELECT ba.id, ba.appointment_id, ba.appointment_date::text, ba.slot_label, ba.patient_type,
            ba.limit_at_request AS limit, ba.status, ba.reason, ba.decided_at,
            dc.name AS decided_by, d.name AS doctor_name, a.patient_name, a.file_no, a.phone,
            a.time_slot AS current_slot
       FROM booking_approvals ba
       JOIN appointments a ON a.id = ba.appointment_id
       LEFT JOIN doctors d ON d.id = ba.doctor_id
       LEFT JOIN doctors dc ON dc.id = ba.decided_by
      WHERE ba.requested_by = $1
        AND ba.status IN ('approved', 'rejected')
        AND ba.decided_by IS DISTINCT FROM ba.requested_by
        AND ba.decided_at > NOW() - INTERVAL '7 days'
      ORDER BY ba.decided_at DESC
      LIMIT 100`,
    [doctorId],
  );
  return rows;
}
