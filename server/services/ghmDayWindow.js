import { LAB_ONLY_DOCTOR } from "../../shared/labOnly.js";
import { NEW_FOLLOW_UP_ACTOR } from "./appointmentHistory.js";

export const ownFu = (a) => `doctor_skip_off_days(COALESCE(
  ${a}.follow_up_date,
  NULLIF(${a}.biomarkers->>'followup', '')::date,
  CASE WHEN ${a}.healthray_follow_up->>'date' ~ '^\\d{4}-\\d{2}-\\d{2}$'
       THEN (${a}.healthray_follow_up->>'date')::date END,
  CASE WHEN ${a}.appointment_date IS NOT NULL
        AND btrim(lower(${a}.healthray_follow_up->>'timing')) ~ '^[0-9]{1,2} *(day|week|month|year)s?$'
       THEN (${a}.appointment_date
             + btrim(lower(${a}.healthray_follow_up->>'timing'))::interval)::date END
), ${a}.doctor_id, ${a}.doctor_name)`;

export const borrowedFollowUp = (a) => `(
  ${a}.follow_up_date IS NULL AND
  COALESCE(${a}.status, '') NOT IN ('seen', 'completed', 'in_visit', 'in-progress')
  AND (
    ${a}.healthray_clinical_notes IS NULL
    OR EXISTS (
      SELECT 1 FROM appointments earlier
       WHERE earlier.patient_id = ${a}.patient_id
         AND earlier.appointment_date < ${a}.appointment_date
         AND earlier.healthray_clinical_notes = ${a}.healthray_clinical_notes
    )
  )
)`;

export const isLatestFollowUpVisit = (a) => `(${a}.appointment_date = (
  SELECT MAX(prev.appointment_date)
    FROM appointments prev
   WHERE prev.file_no = ${a}.file_no
     AND prev.own_follow_up_date IS NOT NULL
     AND NOT ${borrowedFollowUp("prev")}
)
AND NOT EXISTS (
  SELECT 1 FROM appointments later
   WHERE later.file_no = ${a}.file_no
     AND later.appointment_date > ${a}.appointment_date
     AND later.status IN ('seen', 'completed')
))`;

export const preferredSetAt = (a) => `COALESCE(
  (SELECT MAX(l.changed_at) FROM appointment_change_log l
    WHERE l.appointment_id = ${a}.id AND l.field = 'preferred_date'),
  ${a}.updated_at
)`;

export const preferredSetBy = (
  a,
  column = "changed_by",
) => `(SELECT l.${column} FROM appointment_change_log l
  WHERE l.appointment_id = ${a}.id AND l.field = 'preferred_date' AND l.new_value IS NOT NULL
  ORDER BY l.changed_at DESC LIMIT 1)`;

export const bookedAt = (b) => `COALESCE(
  (SELECT MAX(bl.changed_at) FROM appointment_change_log bl
    WHERE bl.appointment_id = ${b}.id AND bl.field = 'booking_created'),
  ${b}.created_at
)`;

export const preferredSuperseded = (a) => `EXISTS (
  SELECT 1 FROM appointments nb
   WHERE nb.file_no = ${a}.file_no
     AND nb.id <> ${a}.id
     AND nb.appointment_date IS DISTINCT FROM ${a}.preferred_date
     AND COALESCE(nb.status, '') <> 'cancelled'
     AND COALESCE(nb.booking_status, '') <> 'cancelled'
     AND ${NOT_LAB_ONLY("nb")}
     AND ${bookedAt("nb")} > ${preferredSetAt(a)}
)`;

const livePlanRow = (o) => `COALESCE(${o}.status, '') <> 'cancelled'
  AND COALESCE(${o}.booking_status, '') <> 'cancelled'
  AND ${NOT_LAB_ONLY(o)}`;

const laterPlanRow = (a, o) => `${o}.file_no = ${a}.file_no
  AND ${o}.id <> ${a}.id
  AND ${o}.appointment_date > ${a}.appointment_date
  AND ${livePlanRow(o)}`;

export const bookingSlot = (o) =>
  `COALESCE(NULLIF(TRIM(${o}.time_slot), ''), NULLIF(TRIM(${o}.reporting_time_slot), ''))`;

const bookingPlan = (o) => `${o}.appointment_date, ${bookingSlot(o)}, ${o}.doctor_name,
           ${o}.booked_by_name,
           (SELECT bl.changed_by_id FROM appointment_change_log bl
             WHERE bl.appointment_id = ${o}.id AND bl.field = 'booking_created'
             ORDER BY bl.changed_at DESC LIMIT 1),
           ${bookedAt(o)},
           (${o}.appointment_date < ${IST_TODAY} OR COALESCE(${o}.status, '') = 'no_show')`;

export const latestPlanJoin = (a = "a") => `LEFT JOIN LATERAL (
  SELECT TRUE AS found, plan.* FROM (
    SELECT ${a}.preferred_date AS date, ${a}.preferred_time_slot AS time_slot,
           ${a}.preferred_doctor AS doctor, ${preferredSetBy(a)} AS set_by,
           ${preferredSetBy(a, "changed_by_id")} AS set_by_id, ${preferredSetAt(a)} AS set_at,
           FALSE AS stale
     WHERE ${a}.preferred_date IS NOT NULL
    UNION ALL
    SELECT ${bookingPlan(a)}
     WHERE ${livePlanRow(a)}
       AND COALESCE(${a}.status, '') NOT IN ('seen', 'completed', 'in_visit', 'in-progress', 'checkedin', 'checked_in')
       AND ${bookingSlot(a)} IS NOT NULL
    UNION ALL
    SELECT ${bookingPlan("o")}
      FROM appointments o
     WHERE ${laterPlanRow(a, "o")} AND ${bookingSlot("o")} IS NOT NULL
    UNION ALL
    SELECT o.preferred_date, o.preferred_time_slot, o.preferred_doctor, ${preferredSetBy("o")},
           ${preferredSetBy("o", "changed_by_id")}, ${preferredSetAt("o")},
           o.preferred_date < ${IST_TODAY}
      FROM appointments o
     WHERE ${laterPlanRow(a, "o")} AND o.preferred_date IS NOT NULL
  ) plan
  ORDER BY plan.set_at DESC NULLS LAST
  LIMIT 1
) lp ON TRUE`;

export const latestPlan = (field, a = "a") =>
  `(CASE WHEN lp.found THEN (CASE WHEN lp.stale THEN NULL ELSE lp.${field} END) ELSE ${a}.preferred_${field} END)`;

export const livePreferredOn = (a, d) =>
  `(CASE WHEN ${a}.preferred_date = ${d} THEN NOT ${preferredSuperseded(a)} ELSE FALSE END)`;

export const dayWindowWhere = (a = "a") => `WHERE (
    ${a}.appointment_date = $1 OR ${a}.preferred_date = $1 OR ${a}.own_follow_up_date = $1
  )
  AND (
    ${a}.appointment_date = $1 OR ${livePreferredOn(a, "$1")} OR ${a}.own_follow_up_date = $1
  )
  AND (
    ${a}.appointment_date = $1
    OR ${livePreferredOn(a, "$1")}
    OR ${a}.file_no IS NULL
    OR ${isLatestFollowUpVisit(a)}
  )
  AND (
    ${a}.appointment_date = $1
    OR ${a}.file_no IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM appointments booked
      WHERE booked.file_no = ${a}.file_no
        AND booked.appointment_date = $1
    )
  )`;

export const IST_TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;

export const callStatusToday = (a = "a") =>
  `CASE WHEN ${a}.call_date = ${IST_TODAY}
        THEN COALESCE(NULLIF(${a}.call_status, ''), 'pending')
        ELSE 'pending' END`;

export const NOT_LAB_ONLY = (a) =>
  `LOWER(TRIM(COALESCE(${a}.doctor_name, ''))) <> '${LAB_ONLY_DOCTOR.toLowerCase()}'`;

export const upcomingBookingElsewhere = (a = "a") => `CASE
  WHEN ${a}.file_no IS NOT NULL AND ${a}.appointment_date IS DISTINCT FROM $1 THEN (
    SELECT MIN(b.appointment_date)
      FROM appointments b
     WHERE b.file_no = ${a}.file_no
       AND b.appointment_date <> ${a}.appointment_date
       AND b.appointment_date >= ${IST_TODAY}
       AND b.status NOT IN ('cancelled', 'no_show')
       AND COALESCE(b.booking_status, '') <> 'cancelled'
       AND COALESCE(NULLIF(TRIM(b.time_slot), ''), NULLIF(TRIM(b.reporting_time_slot), '')) IS NOT NULL
       AND ${NOT_LAB_ONLY("b")}
  ) END`;

export const cancelledBooking = (a) =>
  `(COALESCE(${a}.booking_status, '') = 'cancelled' OR COALESCE(${a}.status, '') = 'cancelled' OR (COALESCE(${a}.call_status, '') = 'cancelled' AND COALESCE(${a}.booking_status, '') <> 'booked'))`;

export const replacedByFollowUp = (a) => `(${cancelledBooking(a)} AND COALESCE((
  SELECT rl.changed_by FROM appointment_change_log rl
   WHERE rl.appointment_id = ${a}.id AND rl.field = 'booking_status'
   ORDER BY rl.changed_at DESC, rl.id DESC LIMIT 1) = '${NEW_FOLLOW_UP_ACTOR.name}', FALSE))`;

export const NOT_REPLACED_BY_FOLLOW_UP = (a = "a") => ` AND NOT ${replacedByFollowUp(a)}`;

const sameDayBooking = (a, other) =>
  `${other}.file_no = ${a}.file_no AND ${other}.appointment_date = ${a}.appointment_date AND ${other}.id <> ${a}.id`;

export const NOT_REPLACED_CANCEL = (a = "a") => ` AND NOT (
    ${a}.file_no IS NOT NULL
    AND ${cancelledBooking(a)}
    AND EXISTS (
      SELECT 1 FROM appointments live
       WHERE ${sameDayBooking(a, "live")}
         AND NOT ${cancelledBooking("live")}
    )
  )`;

export const replacedBookingDoctor = (a = "a") => `CASE
  WHEN ${a}.file_no IS NOT NULL AND NOT ${cancelledBooking(a)} THEN (
    SELECT string_agg(DISTINCT dead.doctor_name, ', ')
      FROM appointments dead
     WHERE ${sameDayBooking(a, "dead")}
       AND ${cancelledBooking("dead")}
       AND ${NOT_LAB_ONLY("dead")}
  ) END`;

export const HAS_SLOT = (a) =>
  `COALESCE(NULLIF(TRIM(${a}.time_slot), ''), NULLIF(TRIM(${a}.reporting_time_slot), '')) IS NOT NULL`;

export const BOOKED_ON_DAY = (a, d) =>
  `COALESCE(${a}.appointment_date = ${d} AND ${HAS_SLOT(a)}, FALSE)`;

const BOOKED_FOR_DAY = (a, d) =>
  `(${BOOKED_ON_DAY(a, d)} OR COALESCE(${a}.preferred_date = ${d}
     AND NULLIF(TRIM(${a}.preferred_time_slot), '') IS NOT NULL, FALSE))`;

const SAME_PATIENT = (o, a) => `(${o}.patient_id = ${a}.patient_id OR ${o}.file_no = ${a}.file_no)`;

export const WAS_BOOKED = (a, d) =>
  `(COALESCE(${a}.booking_status, '') = 'booked'
    OR COALESCE(${a}.booking_status = 'rescheduled' AND ${a}.preferred_date = ${d}, FALSE)
    OR EXISTS (
      SELECT 1 FROM appointments sib
       WHERE ${SAME_PATIENT("sib", a)}
         AND sib.id <> ${a}.id
         AND sib.booking_status = 'booked'
         AND (sib.preferred_date = ${d} OR sib.appointment_date = ${d}))
    OR EXISTS (
      SELECT 1 FROM appointments kept
        JOIN appointment_change_log kl ON kl.appointment_id = kept.id
       WHERE ${SAME_PATIENT("kept", a)}
         AND kl.field = 'booking_status'
         AND kl.old_value = 'booked'
         AND kl.changed_by = 'Visit completed'
         AND (kl.changed_at AT TIME ZONE 'Asia/Kolkata')::date = ${d}))`;

export const confirmedOnDay = (a, d) =>
  `(NOT ${cancelledBooking(a)} AND CASE WHEN ${a}.preferred_date IS NOT NULL
          THEN ${livePreferredOn(a, d)}
          ELSE COALESCE(${a}.own_follow_up_date = ${d} OR ${a}.appointment_date = ${d}, FALSE) END
      AND ${BOOKED_FOR_DAY(a, d)} AND ${WAS_BOOKED(a, d)})`;
