import pool from "../../config/db.js";
import { httpError } from "../billing/transaction.js";
import { buildVisitPayloadFromDb } from "../prescriptionAutoSave.js";
import { datedFollowUp, followUpDueDate } from "../../../shared/followUp.js";
import { isAbsentFinding, normalizeDiagnosisId, stripPlusSuffix } from "../healthray/db.js";

export const NOTE_SOURCES = { scribe: "scribe", healthray: "healthray" };

export async function listVisitNotes(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT a.id, a.appointment_date::text AS visit_date, a.doctor_name, a.status, a.visit_type,
            a.healthray_clinical_notes AS note,
            to_jsonb(a)->>'notes_read_status' AS notes_status,
            a.updated_at
       FROM appointments a
      WHERE a.patient_id = $1
        AND LENGTH(btrim(COALESCE(a.healthray_clinical_notes, ''))) > 0
      ORDER BY a.appointment_date DESC NULLS LAST, a.id DESC`,
    [patientId],
  );
  return rows.map(({ notes_status, ...row }) => ({
    ...row,
    source: notes_status === "scribe" ? NOTE_SOURCES.scribe : NOTE_SOURCES.healthray,
  }));
}

async function noteAppointment(patientId, appointmentId, db) {
  const { rows } = await db.query(
    `SELECT a.id, a.appointment_date::text AS visit_date, a.consultation_id,
            a.healthray_medications, a.healthray_diagnoses, a.healthray_advice,
            a.healthray_follow_up, a.healthray_investigations, a.follow_up_with,
            c.con_data,
            EXISTS (
              SELECT 1 FROM appointments later
               WHERE later.patient_id = a.patient_id
                 AND later.appointment_date > a.appointment_date
                 AND COALESCE(later.status, '') NOT IN ('cancelled', 'no_show')
            ) AS has_later_visit
       FROM appointments a
       LEFT JOIN LATERAL (
         SELECT con.con_data FROM consultations con
          WHERE con.patient_id = a.patient_id
            AND (con.id = a.consultation_id
                 OR (a.consultation_id IS NULL AND con.visit_date::date = a.appointment_date))
          ORDER BY (con.id = a.consultation_id) DESC, con.created_at DESC
          LIMIT 1
       ) c ON TRUE
      WHERE a.id = $1 AND a.patient_id = $2`,
    [appointmentId, patientId],
  );
  if (!rows.length) throw httpError(404, "This visit was not found for the patient");
  return rows[0];
}

const listOf = (...candidates) => candidates.find((v) => Array.isArray(v) && v.length) || [];

function visitDiagnoses(list) {
  return list
    .filter((dx) => dx && !isAbsentFinding(dx))
    .map((dx) => {
      const label = stripPlusSuffix(dx.label || dx.name);
      const diagnosisId = /[a-z]/i.test(label)
        ? dx.diagnosis_id || normalizeDiagnosisId(dx.id || label)
        : null;
      return diagnosisId
        ? {
            diagnosis_id: diagnosisId,
            label,
            status: dx.status || "Present",
            notes: dx.notes || dx.details || null,
            since_year: /\bsince\b/i.test(dx.notes || dx.details || "")
              ? null
              : dx.since_year || dx.since || null,
          }
        : null;
    })
    .filter(Boolean);
}

const onOrBefore = (day) => (value) => !value || String(value).slice(0, 10) <= day;

const visitFollowUp = (appt) => {
  const fu = appt.healthray_follow_up || appt.con_data?.follow_up || null;
  if (!fu) return null;
  const dated = String(datedFollowUp(fu)?.date || "").slice(0, 10);
  const date =
    (dated > appt.visit_date ? dated : "") || followUpDueDate(appt.visit_date, fu.timing) || null;
  return date || fu.timing || fu.notes
    ? { date, timing: fu.timing || null, notes: fu.notes || null }
    : null;
};

async function vitalsUpTo(patientId, day, db) {
  const { rows } = await db.query(
    `SELECT * FROM vitals
      WHERE patient_id = $1 AND (recorded_at AT TIME ZONE 'Asia/Kolkata')::date <= $2::date
      ORDER BY recorded_at DESC, id DESC LIMIT 2`,
    [patientId, day],
  );
  return rows;
}

function labHistoryUpTo(labHistory, day) {
  const kept = {};
  for (const [name, entries] of Object.entries(labHistory || {})) {
    const upTo = entries.filter((e) => onOrBefore(day)(e.date));
    if (upTo.length) kept[name] = upTo;
  }
  return kept;
}

export async function visitNotePrescription(patientId, appointmentId, db = pool) {
  const appt = await noteAppointment(patientId, appointmentId, db);
  const base = await buildVisitPayloadFromDb(patientId, { appointmentId: appt.id });
  if (!base) throw httpError(404, "Patient not found");
  if (!appt.has_later_visit) return { ...base, appointment_id: appt.id };

  const day = appt.visit_date;
  const con = appt.con_data || {};
  const [latestVitals = {}, prevVitals = {}] = await vitalsUpTo(patientId, day, db);
  const investigations = listOf(appt.healthray_investigations, con.investigations_to_order).map(
    (t) => (typeof t === "string" ? { name: t, urgency: "routine" } : t),
  );
  const followUp = visitFollowUp(appt);
  const followUpWith = appt.follow_up_with || appt.healthray_follow_up?.notes || null;

  return {
    ...base,
    appointment_id: appt.id,
    activeMeds: listOf(appt.healthray_medications, con.medications_confirmed),
    activeDx: visitDiagnoses(listOf(appt.healthray_diagnoses, con.diagnoses)),
    diagnosisText: null,
    advice: base.advice || appt.healthray_advice || null,
    latestVitals,
    prevVitals,
    labResults: base.labResults.filter((r) => onOrBefore(day)(r.test_date)),
    labHistory: labHistoryUpTo(base.labHistory, day),
    consultations: base.consultations.filter((c) => onOrBefore(day)(c.visit_date)),
    appt_plan:
      followUp || investigations.length || followUpWith
        ? {
            follow_up: followUp,
            investigations_to_order: investigations,
            follow_up_with: followUpWith,
          }
        : null,
  };
}
