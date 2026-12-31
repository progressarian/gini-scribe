import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { pushDefault } from "../../../shared/patientNotifications.js";
import { patientsRefusingMessages } from "../compliance/consents.js";
import { patientSearchCondition } from "../patientSearch.js";
import { categoryEnabled } from "./notificationRules.js";

const NAMES_SHOWN = 20;
const PATIENT_SEARCH_LIMIT = 20;
const DIAGNOSES_SHOWN = 100;
const TODAY = `(NOW() AT TIME ZONE 'Asia/Kolkata')::date`;
const PHONE10 = `right(regexp_replace(COALESCE(p.phone, ''), '\\D', '', 'g'), 10)`;

// A hospital patient who can open the app: a registered phone or a live login,
// theirs or a family member's on the same number. Mirrors familyHospitalIds()
// in access.js, so a message never goes to somebody who could not read it.
const APP_PATIENTS = `
  WITH signed_in AS MATERIALIZED (
    SELECT patient_id AS id FROM patient_push_tokens
    UNION
    SELECT patient_ref::int FROM refresh_tokens
     WHERE kind = 'patient' AND patient_db = 'hospital' AND patient_ref ~ '^\\d{1,9}$'
       AND revoked_at IS NULL AND expires_at > NOW()
    UNION
    SELECT patient_ref::int FROM auth_sessions
     WHERE kind = 'patient' AND patient_db = 'hospital' AND patient_ref ~ '^\\d{1,9}$'
       AND expires_at > NOW()
  ), app_phones AS MATERIALIZED (
    SELECT DISTINCT ${PHONE10} AS phone10
      FROM patients p JOIN signed_in s ON s.id = p.id
     WHERE length(${PHONE10}) = 10
  )`;
const IS_APP_PATIENT = `
  NOT COALESCE(p.is_blocked, false)
  AND (p.id IN (SELECT id FROM signed_in) OR ${PHONE10} IN (SELECT phone10 FROM app_phones))
  AND NOT EXISTS (SELECT 1 FROM patient_app_unlinks u
                   WHERE u.patient_id = p.id AND u.phone_last10 = ${PHONE10}
                     AND u.relinked_at IS NULL)`;

const APPOINTMENT_STATE = {
  active: `COALESCE(a.status, '') NOT IN ('cancelled', 'no_show')
           AND COALESCE(a.booking_status, '') <> 'cancelled'`,
  booked: `COALESCE(a.status, '') NOT IN
             ('cancelled', 'no_show', 'checkedin', 'in_visit', 'seen', 'completed')
           AND COALESCE(a.booking_status, '') <> 'cancelled'`,
  arrived: `a.status IN ('checkedin', 'in_visit')`,
  seen: `a.status IN ('seen', 'completed')`,
  cancelled: `(a.status = 'cancelled' OR a.booking_status = 'cancelled')`,
  no_show: `a.status = 'no_show'`,
};
const DAY_OFFSET = { today: 0, tomorrow: 1 };

function filterConditions(filters) {
  const params = [];
  const bind = (value) => `$${params.push(value)}`;
  const between = (column, { from, to }) =>
    [
      from ? `${column} >= ${bind(from)}::date` : null,
      to ? `${column} <= ${bind(to)}::date` : null,
    ].filter(Boolean);
  const exists = (table, conditions) =>
    `EXISTS (SELECT 1 FROM ${table} WHERE ${conditions.filter(Boolean).join(" AND ")})`;
  const where = [];
  const { patient_ids, appointment, booking, lab, patient, platform } = filters;

  if (patient_ids?.length) where.push(`p.id = ANY(${bind(patient_ids)}::int[])`);

  if (appointment) {
    const offset = DAY_OFFSET[appointment.when];
    where.push(
      exists("appointments a", [
        "a.patient_id = p.id",
        "a.appointment_date IS NOT NULL",
        APPOINTMENT_STATE[appointment.state ?? "active"],
        ...(offset === undefined
          ? between("a.appointment_date", appointment)
          : [`a.appointment_date = ${TODAY} + ${offset}`]),
        appointment.doctor_id
          ? `EXISTS (SELECT 1 FROM doctors d WHERE d.id = ${bind(appointment.doctor_id)}
                       AND (a.doctor_id = d.id OR a.doctor_name IN (d.name, d.short_name)))`
          : null,
        appointment.visit_type ? `a.visit_type = ${bind(appointment.visit_type)}` : null,
      ]),
    );
  }

  if (booking) {
    where.push(
      exists("app_service_requests r", [
        "r.patient_id = p.id",
        booking.service_id ? `r.service_id = ${bind(booking.service_id)}` : null,
        booking.status ? `r.status = ${bind(booking.status)}` : null,
        ...between("r.requested_date", booking),
      ]),
    );
  }

  if (lab?.state === "report_ready") {
    where.push(
      exists("documents d", [
        "d.patient_id = p.id",
        "d.doc_type = 'lab_report'",
        "NOT d.uploaded_by_patient",
        ...between("d.doc_date", lab),
      ]),
    );
  }
  if (lab?.state === "request_pending") {
    where.push(
      exists("lab_test_requests l", [
        "l.patient_id = p.id",
        "l.status = 'pending'",
        ...between("(l.created_at AT TIME ZONE 'Asia/Kolkata')::date", lab),
      ]),
    );
  }

  if (patient) {
    const age = patientAgeSql("p");
    if (patient.scheme_codes?.length)
      where.push(`COALESCE(p.scheme_code, 'general') = ANY(${bind(patient.scheme_codes)}::text[])`);
    if (patient.diagnosis_ids?.length)
      where.push(
        exists("diagnoses dx", [
          "dx.patient_id = p.id",
          "dx.is_active",
          `dx.diagnosis_id = ANY(${bind(patient.diagnosis_ids)}::text[])`,
        ]),
      );
    if (patient.age_from != null) where.push(`${age} >= ${bind(patient.age_from)}::int`);
    if (patient.age_to != null) where.push(`${age} <= ${bind(patient.age_to)}::int`);
    if (patient.sex) where.push(`p.sex = ${bind(patient.sex)}`);
    if (patient.city)
      where.push(`strpos(lower(COALESCE(p.address, '')), lower(${bind(patient.city)})) > 0`);
    if (patient.not_seen_days)
      where.push(
        `NOT ${exists("appointments a", [
          "a.patient_id = p.id",
          APPOINTMENT_STATE.seen,
          `a.appointment_date > ${TODAY} - ${bind(patient.not_seen_days)}::int`,
        ])}`,
      );
    if (patient.no_upcoming)
      where.push(
        `NOT ${exists("appointments a", [
          "a.patient_id = p.id",
          APPOINTMENT_STATE.booked,
          `a.appointment_date >= ${TODAY}`,
        ])}`,
      );
  }

  if (platform)
    where.push(
      exists("patient_push_tokens t", ["t.patient_id = p.id", `t.platform = ${bind(platform)}`]),
    );

  return { where, params };
}

export async function audienceIds(filters = {}, db = pool) {
  const { where, params } = filterConditions(filters);
  const { rows } = await db.query(
    `${APP_PATIENTS}
     SELECT p.id FROM patients p
      WHERE ${[IS_APP_PATIENT, ...where].join("\n        AND ")}
      ORDER BY p.id`,
    params,
  );
  return rows.map((r) => r.id);
}

export async function previewAudience({ category, filters }, db = pool) {
  const ids = await audienceIds(filters, db);
  const [enabled, refused, { rows: phones }, { rows: names }] = await Promise.all([
    categoryEnabled(category, db),
    patientsRefusingMessages(ids, db),
    db.query(
      `SELECT DISTINCT t.patient_id AS id
         FROM patient_push_tokens t
         LEFT JOIN patient_notification_prefs f
           ON f.patient_id = t.patient_id AND f.category = $2
        WHERE t.patient_id = ANY($1::int[]) AND COALESCE(f.push_enabled, $3)`,
      [ids, category, pushDefault(category)],
    ),
    db.query(
      `SELECT id, name, file_no FROM patients WHERE id = ANY($1::int[])
        ORDER BY lower(name), id LIMIT ${NAMES_SHOWN}`,
      [ids],
    ),
  ]);
  return {
    matched: ids.length,
    alerts: phones.filter((r) => !refused.has(r.id)).length,
    category_enabled: enabled,
    names,
  };
}

export async function searchAppPatients(q, db = pool) {
  const search = await patientSearchCondition(q, 1);
  if (!search) return [];
  const { rows } = await db.query(
    `${APP_PATIENTS}
     SELECT p.id, p.name, p.file_no, p.phone FROM patients p
      WHERE ${IS_APP_PATIENT} AND ${search.sql}
      ORDER BY lower(p.name), p.id LIMIT ${PATIENT_SEARCH_LIMIT}`,
    search.params,
  );
  return rows;
}

export async function audienceOptions(db = pool) {
  const [doctors, visitTypes, schemes, diagnoses, services] = await Promise.all([
    db.query(
      `SELECT id, name FROM doctors
        WHERE is_active AND lower(role) IN ('consultant', 'mo') ORDER BY name`,
    ),
    db.query(
      `SELECT visit_type AS value FROM appointments
        WHERE appointment_date > ${TODAY} - 180 AND btrim(COALESCE(visit_type, '')) <> ''
        GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 20`,
    ),
    db.query(`SELECT code, label FROM patient_schemes WHERE is_active ORDER BY sort_order, label`),
    db.query(
      `SELECT diagnosis_id AS value, MIN(label) AS label FROM diagnoses
        WHERE is_active AND btrim(COALESCE(diagnosis_id, '')) <> ''
        GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT ${DIAGNOSES_SHOWN}`,
    ),
    db.query(
      `SELECT service_id AS value, MAX(service_name) AS label FROM app_service_requests
        GROUP BY 1 ORDER BY 2`,
    ),
  ]);
  return {
    doctors: doctors.rows,
    visit_types: visitTypes.rows.map((r) => r.value),
    schemes: [{ code: "general", label: "General (no category)" }, ...schemes.rows],
    diagnoses: diagnoses.rows,
    services: services.rows,
  };
}
