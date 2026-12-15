import { LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { WITHIN3_VISIT_TYPE } from "../../../shared/slotCapacity.js";

export const AUTO_LAB_BILLING_SQL = (step) =>
  `(${step}.source = 'auto' AND ${step}.step_catalog_id = 'lab_billing')`;

export const JOURNEY_STEPS_SQL = (v) => `
  SELECT json_agg(json_build_object(
           'name', s.step_name,
           'catalogId', s.step_catalog_id,
           'status', s.status,
           'chain', s.chain_status,
           'order', s.step_order,
           'background', COALESCE(c.is_background, FALSE),
           'test', s.step_catalog_id IN ('lab_billing', 'blood_sample', 'lab_processing_2', 'report_upload') OR COALESCE(c.machine, FALSE)
         ) ORDER BY s.step_order) AS steps
    FROM giniflow_visit_steps s
    LEFT JOIN flow_step_catalog c ON c.id = s.step_catalog_id
   WHERE s.visit_id = ${v}.id`;

export const CHECKED_IN_SQL = (v) =>
  `EXISTS (SELECT 1 FROM giniflow_visit_events checked
            WHERE checked.visit_id = ${v}.id AND checked.status = 'checked_in')`;

export async function assertCheckedIn(db, visitId) {
  const { rows } = visitId
    ? await db.query(
        `SELECT p.name, ${CHECKED_IN_SQL("v")} AS checked_in
           FROM giniflow_visits v
           JOIN patients p ON p.id = v.patient_id
          WHERE v.id = $1`,
        [visitId],
      )
    : { rows: [] };
  if (rows[0]?.checked_in) return;
  throw Object.assign(
    new Error(
      `${rows[0]?.name || "This patient"} is not checked in — check them in at Reception first`,
    ),
    { status: 409 },
  );
}

export const TOKEN_QUEUE_ON_SQL = (doc) =>
  `COALESCE((to_jsonb(${doc})->>'token_queue')::boolean, FALSE)`;

export const QUEUE_TOKEN_SQL = (v, doc) =>
  `CASE WHEN ${TOKEN_QUEUE_ON_SQL(doc)} THEN (to_jsonb(${v})->>'token_no')::int END`;

export const FIRST_CHECK_IN_SQL = (v) =>
  `(SELECT MIN(arrival.occurred_at) FROM giniflow_visit_events arrival
     WHERE arrival.visit_id = ${v}.id AND arrival.status = 'checked_in')`;

const PHONE_DIGITS_SQL = (column) => `regexp_replace(${column}, '\\D', '', 'g')`;

export const PATIENT_SEARCH_SQL = (p, term, digits) =>
  `(${term}::text IS NULL
     OR ${p}.name ILIKE '%' || ${term} || '%'
     OR ${p}.file_no ILIKE '%' || ${term} || '%'
     OR (${digits}::text <> '' AND (
          ${PHONE_DIGITS_SQL(`COALESCE(${p}.phone, '')`)} LIKE '%' || ${digits} || '%'
          OR EXISTS (
               SELECT 1 FROM unnest(COALESCE(${p}.alt_phone, '{}'::text[])) ap
                WHERE ${PHONE_DIGITS_SQL("ap")} LIKE '%' || ${digits} || '%'))))`;

export const patientSearchParams = (q) => {
  const raw = typeof q === "string" && q.trim() ? q.trim() : null;
  return {
    raw,
    term: raw ? raw.replace(/[%_\\]/g, "\\$&") : null,
    digits: raw ? raw.replace(/\D/g, "") : "",
  };
};

export const RECENT_CONSULT_DAYS = 3;

export const RECENT_CONSULT_SQL = (v) =>
  `COALESCE(
     (SELECT jsonb_build_object('date', lc.appointment_date::text,
                                'doctor', NULLIF(btrim(lc.doctor_name), ''))
        FROM appointments lc
       WHERE lc.patient_id = ${v}.patient_id
         AND lc.status IN ('completed', 'seen')
         AND lc.appointment_date < ${v}.visit_date
         AND lc.appointment_date >= ${v}.visit_date - 30
         AND (SELECT count(*) FROM generate_series(lc.appointment_date + 1, ${v}.visit_date - 1,
                                                   interval '1 day') gap
               WHERE NOT EXISTS (SELECT 1 FROM clinic_holidays ch
                                  WHERE ch.holiday_date = gap::date)) < ${RECENT_CONSULT_DAYS}
       ORDER BY lc.appointment_date DESC LIMIT 1),
     (SELECT jsonb_build_object('booked', TRUE)
        FROM appointments ba
       WHERE ba.id = ${v}.appointment_id
         AND LOWER(BTRIM(COALESCE(ba.visit_type, ''))) = '${WITHIN3_VISIT_TYPE}'))`;

export const PRIOR_VISITS_SQL = (v) => `
  (SELECT COUNT(*)::int
     FROM (SELECT pc.visit_date::date AS day
             FROM consultations pc
            WHERE pc.patient_id = ${v}.patient_id
              AND pc.visit_date < ${v}.visit_date
              AND COALESCE(pc.visit_type, '') <> 'LAB'
            UNION
           SELECT pa.appointment_date::date
             FROM appointments pa
            WHERE pa.patient_id = ${v}.patient_id
              AND pa.appointment_date < ${v}.visit_date
              AND pa.status IN ('completed', 'seen')
              AND COALESCE(pa.doctor_name, '') <> '${LAB_ONLY_DOCTOR}') prior_days)`;
