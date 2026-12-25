import pool from "../../config/db.js";
import { slotStartTime } from "../../../shared/slotHour.js";
import { IST_TODAY, cancelledBooking, livePreferredOn } from "../ghmDayWindow.js";

const PREFERRED_SLOT = "NULLIF(TRIM(a.preferred_time_slot), '')";

const BOOKED_BY_PREFERENCE = `(a.preferred_date = $1::date AND ${PREFERRED_SLOT} IS NOT NULL
  AND ${livePreferredOn("a", "$1::date")})`;

const MOVED_TO_ANOTHER_DAY = `COALESCE(a.preferred_date <> $1::date
  AND a.preferred_date >= ${IST_TODAY} AND ${PREFERRED_SLOT} IS NOT NULL, FALSE)`;

export async function getBookedWithoutVisit(day, db = pool) {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (a.patient_id)
              gen_random_uuid() AS id, a.patient_id, $1::date::text AS visit_date,
              'booked' AS status, p.name, p.file_no, p.phone,
              CASE WHEN a.appointment_date = $1::date
                   THEN COALESCE(NULLIF(TRIM(a.time_slot), ''), NULLIF(TRIM(a.reporting_time_slot), ''))
                   ELSE ${PREFERRED_SLOT} END AS slot_label,
              CASE WHEN a.appointment_date = $1::date THEN a.doctor_name
                   ELSE COALESCE(NULLIF(TRIM(a.preferred_doctor), ''), a.doctor_name) END AS doctor,
              (COALESCE(a.appointment_type, '') ~* '(tele|online|video)'
                OR COALESCE(a.visit_type, '') ~* '(tele|online|video)') AS online
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
        WHERE (a.appointment_date = $1::date OR a.preferred_date = $1::date)
          AND $1::date >= ${IST_TODAY}
          AND NOT ${cancelledBooking("a")}
          AND NOT COALESCE(p.is_blocked, FALSE)
          AND ((a.appointment_date = $1::date AND COALESCE(a.status, '') <> 'no_show'
                AND NOT ${MOVED_TO_ANOTHER_DAY})
               OR ${BOOKED_BY_PREFERENCE})
          AND NOT EXISTS (SELECT 1 FROM giniflow_visits v
                           WHERE v.patient_id = a.patient_id AND v.visit_date = $1::date)
        ORDER BY a.patient_id, (a.appointment_date = $1::date) DESC, a.id DESC
     ) booked`,
    [day],
  );
  return rows.map(({ slot_label: slotLabel, ...row }) => ({
    ...row,
    booking_only: true,
    appointment_time: slotStartTime(slotLabel),
  }));
}
