import { normalizeDiagnosisId } from "../healthray/db.js";
import { notesHash } from "../healthray/notesRead.js";

const testsOf = (visit) => visit.tests.map((name) => ({ name, urgency: "next_visit" }));

export const conDataOf = (visit) => ({
  diagnoses: visit.diagnoses.map((d) => ({ ...d, label: d.name })),
  medications_confirmed: visit.medications,
  investigations_to_order: testsOf(visit),
  follow_up: { date: visit.follow_up_date, notes: visit.follow_up_with },
  follow_up_with: visit.follow_up_with,
});

export const clinicalFieldsOf = (visit) => ({
  healthray_clinical_notes: visit.note,
  healthray_diagnoses: visit.diagnoses.map((d) => ({ id: normalizeDiagnosisId(d.name), ...d })),
  healthray_medications: visit.medications,
  healthray_previous_medications: visit.previous_medications,
  healthray_investigations: testsOf(visit),
  healthray_follow_up:
    visit.follow_up_date || visit.follow_up_with
      ? { date: visit.follow_up_date, timing: null, notes: visit.follow_up_with }
      : null,
  healthray_advice: visit.advice,
  follow_up_date: visit.follow_up_date,
  follow_up_with: visit.follow_up_with,
});

export const columnValue = (value) =>
  value !== null && typeof value === "object" ? JSON.stringify(value) : value;

export async function insertConsultation(db, { patient, doctor, visit }) {
  const { rows } = await db.query(
    `INSERT INTO consultations
       (patient_id, visit_date, visit_type, con_name, con_doctor_id, status, con_transcript, con_data)
     VALUES ($1, $2, 'OPD', $3, $4, 'historical', $5, $6::jsonb) RETURNING id`,
    [patient.id, visit.visit_date, doctor.name, doctor.id, visit.note, conDataOf(visit)],
  );
  return rows[0].id;
}

export async function insertAppointment(db, { patient, doctor, visit, consultationId }) {
  const fields = {
    patient_id: patient.id,
    patient_name: patient.name,
    file_no: patient.file_no,
    phone: patient.phone,
    age: patient.age,
    sex: patient.sex,
    patient_category: patient.scheme_code,
    doctor_name: doctor.name,
    doctor_id: doctor.id,
    appointment_date: visit.visit_date,
    time_slot: visit.time_slot,
    visit_type: visit.visit_type,
    status: "completed",
    consultation_id: consultationId,
    ...clinicalFieldsOf(visit),
    notes_read_status: "read",
    notes_read_hash: notesHash(visit.note),
  };
  const columns = Object.keys(fields);
  const { rows } = await db.query(
    `INSERT INTO appointments (${columns.join(", ")}, notes_read_at, opd_backfilled_at)
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}, NOW(), NOW())
     RETURNING id`,
    Object.values(fields).map(columnValue),
  );
  return rows[0].id;
}
