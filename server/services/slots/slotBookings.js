import pool from "../../config/db.js";
import { patientTypeSql } from "../../../shared/slotCapacity.js";
import { ACTIVE_BOOKING_SQL, getDoctorDayView, resolveDoctor } from "../availability.js";
import { approvalsReady } from "./approvalStore.js";
import { bookingMinute, homeIn, timeSpan } from "./dayView.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

const PENDING_SQL = `EXISTS (SELECT 1 FROM booking_approvals ba
                              WHERE ba.appointment_id = a.id AND ba.status = 'pending')`;

export async function bookingsInSlot(doctorId, date, start, { client = pool } = {}) {
  const doctor = await resolveDoctor(doctorId, { client });
  if (!doctor) throw fail(404, "That doctor doesn't exist.");
  const day = await getDoctorDayView(doctorId, date, { client });
  const spans = day.slots.map((slot) => ({
    ...timeSpan(slot.start_time, slot.end_time),
    start: String(slot.start_time).slice(0, 5),
  }));
  if (!spans.some((span) => span.start === start))
    throw fail(404, "That slot is no longer in the schedule. Reload and try again.");

  const { rows } = await client.query(
    `SELECT a.id, COALESCE(p.name, a.patient_name) AS patient_name,
            COALESCE(p.file_no, a.file_no) AS file_no, a.time_slot,
            ${patientTypeSql("a")} AS patient_type,
            ${(await approvalsReady(client)) ? PENDING_SQL : "FALSE"} AS pending,
            COALESCE(NULLIF(made.changed_by, ''), NULLIF(a.booked_by_name, ''),
                     CASE WHEN a.source = 'sheets' THEN 'Booking sheet'
                          WHEN a.source = 'healthray' OR a.healthray_id IS NOT NULL
                            THEN 'HealthRay' END) AS booked_by,
            COALESCE(made.changed_at, a.created_at) AS booked_at
       FROM appointments a
       LEFT JOIN patients p ON p.id = a.patient_id
       LEFT JOIN LATERAL (
         SELECT l.changed_at, l.changed_by
           FROM appointment_change_log l
          WHERE l.appointment_id = a.id AND l.field = 'booking_created'
          ORDER BY l.changed_at DESC LIMIT 1
       ) made ON TRUE
      WHERE a.doctor_name = ANY($1) AND a.appointment_date = $2 AND a.${ACTIVE_BOOKING_SQL}
      ORDER BY booked_at, a.id`,
    [doctor.names, date],
  );
  return rows.filter((row) => {
    const minute = bookingMinute(row.time_slot);
    return minute != null && homeIn(spans, minute)?.start === start;
  });
}
