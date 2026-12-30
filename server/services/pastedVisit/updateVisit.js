import { notesHash } from "../healthray/notesRead.js";
import {
  clinicalFieldsOf,
  columnValue,
  conDataOf,
  insertAppointment,
  insertConsultation,
} from "./visitRecord.js";

const isFilled = (value) =>
  Array.isArray(value)
    ? value.length > 0
    : value !== null && typeof value === "object"
      ? Object.values(value).some(isFilled)
      : Boolean(value);

const filledOnly = (fields) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => isFilled(value)));

async function findConsultation(db, { patient, doctorId, visit, linkedId }) {
  const { rows } = await db.query(
    `SELECT id, status, con_transcript, con_data FROM consultations
      WHERE patient_id = $1
        AND (id = $2::int
             OR (visit_date = $3::date AND (con_doctor_id = $4::int OR con_doctor_id IS NULL)))
      ORDER BY (id = $2::int) DESC NULLS LAST, (con_doctor_id = $4::int) DESC NULLS LAST, id
      LIMIT 1 FOR UPDATE`,
    [patient.id, linkedId, visit.visit_date, doctorId],
  );
  return rows[0] ?? null;
}

async function updateConsultation(db, consultation, visit) {
  await db.query(
    `UPDATE consultations
        SET con_data = COALESCE(con_data, '{}'::jsonb) || $2::jsonb,
            con_transcript = CASE
              WHEN status = 'historical' OR COALESCE(con_transcript, '') = '' THEN $3
              ELSE con_transcript END
      WHERE id = $1`,
    [consultation.id, JSON.stringify(filledOnly(conDataOf(visit))), visit.note],
  );
}

async function updateAppointment(db, { appointmentId, consultationId, doctor, visit }) {
  const fields = { ...filledOnly(clinicalFieldsOf(visit)), notes_read_hash: notesHash(visit.note) };
  const columns = Object.keys(fields);
  await db.query(
    `UPDATE appointments
        SET ${columns.map((column, i) => `${column} = $${i + 5}`).join(", ")},
            consultation_id = $2,
            doctor_id = CASE WHEN doctor_name IS NULL THEN $3::int ELSE doctor_id END,
            doctor_name = COALESCE(doctor_name, $4),
            status = CASE
              WHEN appointment_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
                   AND COALESCE(status, '') NOT IN ('seen', 'completed') THEN 'completed'
              ELSE status END,
            notes_read_status = 'read', notes_read_at = NOW(),
            opd_backfilled_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [
      appointmentId,
      consultationId,
      doctor.id,
      doctor.name,
      ...Object.values(fields).map(columnValue),
    ],
  );
}

async function readAppointment(db, appointmentId, visit) {
  if (!appointmentId) return null;
  const { rows } = await db.query(
    `SELECT status, doctor_id, doctor_name, consultation_id,
            ${Object.keys(clinicalFieldsOf(visit)).join(", ")}
       FROM appointments WHERE id = $1 FOR UPDATE`,
    [appointmentId],
  );
  return rows[0] ?? null;
}

export async function updateVisit(db, { patient, doctor, visit, existing }) {
  const appointment = await readAppointment(db, existing.id, visit);
  const visitDoctor = appointment?.doctor_name
    ? { id: appointment.doctor_id, name: appointment.doctor_name }
    : doctor;
  const consultation = await findConsultation(db, {
    patient,
    doctorId: visitDoctor.id,
    visit,
    linkedId: existing.consultation_id,
  });
  if (consultation) await updateConsultation(db, consultation, visit);
  const consultationId =
    consultation?.id ?? (await insertConsultation(db, { patient, doctor: visitDoctor, visit }));

  let appointmentId = existing.id;
  if (appointment) {
    await updateAppointment(db, { appointmentId, consultationId, doctor, visit });
  } else {
    appointmentId = await insertAppointment(db, { patient, doctor, visit, consultationId });
  }
  return { consultationId, appointmentId, previous: { appointment, consultation } };
}
