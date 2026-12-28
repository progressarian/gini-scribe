import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { currentSide } from "./consultScope.js";
import { hiddenFromDoctor, isHiddenDocument } from "./consultPrivacy.js";
import { consultsOf } from "./visitConsults.js";
import { IST_TODAY } from "./statusEngine.js";

const PAST_PRESCRIPTION_LIMIT = 20;
const VISIT_PRESCRIPTION_LIMIT = 100;
export const ISSUED_RX_SOURCES = ["visit", "scribe", "healthray"];

const PAST_PRESCRIPTIONS_SQL = `
  SELECT latest.*
    FROM (
      SELECT DISTINCT ON (v.patient_id)
             v.id AS visit_id, v.visit_date::text AS visit_date,
             p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex,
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

export const RX_DAY = `COALESCE(d.doc_date, (d.created_at AT TIME ZONE 'Asia/Kolkata')::date)`;

export const RX_DOCTOR_NAME = `COALESCE(
           NULLIF(btrim(d.extracted_data->'doctor'->>'name'), ''),
           NULLIF(btrim(c.con_name), ''),
           appt.doctor_name
         )`;

export const RX_DOCTOR_JOINS = `
    LEFT JOIN consultations c ON c.id = d.consultation_id AND c.patient_id = d.patient_id
    LEFT JOIN LATERAL (
      SELECT min(btrim(a.doctor_name)) AS doctor_name
        FROM appointments a
       WHERE a.patient_id = d.patient_id AND a.appointment_date = d.doc_date
         AND NULLIF(btrim(a.doctor_name), '') IS NOT NULL
      HAVING count(DISTINCT btrim(a.doctor_name)) = 1
    ) appt ON TRUE`;

const VISIT_PRESCRIPTIONS_SQL = `
  SELECT d.id, d.patient_id, d.doc_type, d.notes, d.consultation_id, ${RX_DAY}::text AS rx_date, d.source, d.title,
         ${RX_DOCTOR_NAME} AS doctor_name
    FROM giniflow_visits v
    JOIN documents d ON d.patient_id = v.patient_id
    ${RX_DOCTOR_JOINS}
   WHERE v.id = $1
     AND d.doc_type = 'prescription'
     AND d.source = ANY($2)
     AND (d.file_url IS NOT NULL OR d.storage_path IS NOT NULL)
     AND ${RX_DAY} < v.visit_date
   ORDER BY ${RX_DAY} DESC, d.id DESC
   LIMIT ${VISIT_PRESCRIPTION_LIMIT}`;

export async function listPreviousPrescriptions(visitId, db = pool) {
  const { rows } = await db.query(VISIT_PRESCRIPTIONS_SQL, [visitId, ISSUED_RX_SOURCES]);
  const own = (await consultsOf(db, visitId))?.[currentSide()];
  const hidden = await hiddenFromDoctor(db, rows[0]?.patient_id, own?.doctor_id);
  const shown = rows.filter((r) => !isHiddenDocument({ ...r, doc_date: r.rx_date }, hidden));
  return shown.map((r) => ({
    id: r.id,
    date: r.rx_date,
    source: r.source,
    title: r.title,
    doctorName: r.doctor_name,
  }));
}
