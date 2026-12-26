import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { getCanonical } from "../../utils/labCanonical.js";
import { normalizeWhenToTake } from "../../schemas/index.js";
import { isAbsentFinding, normalizeDiagnosisId } from "../healthray/db.js";
import { notesHash } from "../healthray/notesRead.js";
import { enrichMedWithDays } from "../medication/daysOfWeek.js";
import { canonicalMedKey, routeForForm } from "../medication/normalize.js";
import { markMedicationVisitStatus } from "../medication/visitStatus.js";
import { invalidatePatientSummaries } from "../summaryCache.js";
import { visitContext } from "./context.js";

const NUMBER_RE = /^-?\d+(\.\d+)?$/;
const refuse = (status, message) => Object.assign(new Error(message), { status });
const dayText = (iso) => iso.split("-").reverse().join("/");

const conDataOf = (visit) => ({
  diagnoses: visit.diagnoses.map((d) => ({ ...d, label: d.name })),
  medications_confirmed: visit.medications,
  investigations_to_order: testsOf(visit),
  follow_up: { date: visit.follow_up_date, notes: visit.follow_up_with },
  follow_up_with: visit.follow_up_with,
});

const testsOf = (visit) => visit.tests.map((name) => ({ name, urgency: "next_visit" }));

async function insertVisit(db, { patient, doctor, visit }) {
  const consultation = await db.query(
    `INSERT INTO consultations
       (patient_id, visit_date, visit_type, con_name, con_doctor_id, status, con_transcript, con_data)
     VALUES ($1, $2, 'OPD', $3, $4, 'historical', $5, $6::jsonb) RETURNING id`,
    [patient.id, visit.visit_date, doctor.name, doctor.id, visit.note, conDataOf(visit)],
  );
  const consultationId = consultation.rows[0].id;
  const diagnoses = visit.diagnoses.map((d) => ({ id: normalizeDiagnosisId(d.name), ...d }));
  const followUp =
    visit.follow_up_date || visit.follow_up_with
      ? { date: visit.follow_up_date, timing: null, notes: visit.follow_up_with }
      : null;
  const appointment = await db.query(
    `INSERT INTO appointments
       (patient_id, patient_name, file_no, phone, age, sex, patient_category, doctor_name, doctor_id,
        appointment_date, time_slot, visit_type, status, consultation_id, healthray_clinical_notes,
        healthray_diagnoses, healthray_medications, healthray_previous_medications,
        healthray_investigations, healthray_follow_up, healthray_advice, follow_up_date,
        follow_up_with, notes_read_status, notes_read_hash, notes_read_at, opd_backfilled_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'completed', $13, $14, $15::jsonb,
             $16::jsonb, $17::jsonb, $18::jsonb, $19::jsonb, $20, $21, $22, 'read', $23, NOW(), NOW())
     RETURNING id`,
    [
      patient.id,
      patient.name,
      patient.file_no,
      patient.phone,
      patient.age,
      patient.sex,
      patient.scheme_code,
      doctor.name,
      doctor.id,
      visit.visit_date,
      visit.time_slot,
      visit.visit_type,
      consultationId,
      visit.note,
      JSON.stringify(diagnoses),
      JSON.stringify(visit.medications),
      JSON.stringify(visit.previous_medications),
      JSON.stringify(testsOf(visit)),
      followUp && JSON.stringify(followUp),
      visit.advice,
      visit.follow_up_date,
      visit.follow_up_with,
      notesHash(visit.note),
    ],
  );
  return { consultationId, appointmentId: appointment.rows[0].id };
}

async function insertVitals(db, ids, visit) {
  const v = visit.vitals;
  if (!Object.values(v).some((value) => value !== null)) return;
  await db.query(
    `INSERT INTO vitals
       (patient_id, consultation_id, appointment_id, recorded_at, height, weight, bmi, bp_sys,
        bp_dia, pulse, waist, body_fat, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'prescription_parsed')`,
    [
      ids.patientId,
      ids.consultationId,
      ids.appointmentId,
      visit.visit_date,
      v.height,
      v.weight,
      v.bmi,
      v.bp_sys,
      v.bp_dia,
      v.pulse,
      v.waist,
      v.body_fat,
    ],
  );
}

async function insertDiagnoses(db, ids, visit, latest) {
  const onConflict = latest
    ? `DO UPDATE SET status = EXCLUDED.status, is_active = TRUE, updated_at = NOW(),
         notes = COALESCE(EXCLUDED.notes, diagnoses.notes)`
    : "DO NOTHING";
  for (const diagnosis of visit.diagnoses) {
    const id = normalizeDiagnosisId(diagnosis.name);
    if (!id || isAbsentFinding(diagnosis)) continue;
    await db.query(
      `INSERT INTO diagnoses (patient_id, consultation_id, diagnosis_id, label, status, notes)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (patient_id, diagnosis_id) ${onConflict}`,
      [
        ids.patientId,
        ids.consultationId,
        id,
        diagnosis.name,
        diagnosis.status,
        diagnosis.details || null,
      ],
    );
  }
}

async function insertLabs(db, ids, visit) {
  let saved = 0;
  for (const lab of visit.labs) {
    const numeric = NUMBER_RE.test(lab.value);
    const { rowCount } = await db.query(
      `INSERT INTO lab_results
         (patient_id, consultation_id, appointment_id, test_date, test_name, canonical_name,
          result, result_text, unit, source)
       SELECT $1, $2, $3, $4::date, $5, $6::text, $7, $8, $9, 'prescription_parsed'
        WHERE NOT EXISTS (
          SELECT 1 FROM lab_results
           WHERE patient_id = $1 AND canonical_name = $6::text AND test_date = $4::date)
       ON CONFLICT DO NOTHING`,
      [
        ids.patientId,
        ids.consultationId,
        ids.appointmentId,
        lab.date,
        lab.test,
        getCanonical(lab.test) || lab.test,
        numeric ? Number(lab.value) : null,
        numeric ? null : lab.value,
        lab.unit || null,
      ],
    );
    saved += rowCount;
  }
  return saved;
}

async function insertMedicines(db, ids, visit) {
  for (const raw of visit.medications) {
    const med = enrichMedWithDays(raw, visit.visit_date);
    await db.query(
      `INSERT INTO medications
         (patient_id, consultation_id, appointment_id, name, pharmacy_match, form, dose, frequency,
          timing, when_to_take, days_of_week, route, instructions, is_active, started_date,
          last_prescribed_date, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::when_to_take_pill[], $11::int[], $12, $13,
               TRUE, $14, $14, $15)
       ON CONFLICT (patient_id, UPPER(COALESCE(pharmacy_match, name))) WHERE is_active = true
       DO UPDATE SET
         consultation_id = EXCLUDED.consultation_id,
         appointment_id = EXCLUDED.appointment_id,
         form = COALESCE(EXCLUDED.form, medications.form),
         dose = COALESCE(EXCLUDED.dose, medications.dose),
         frequency = COALESCE(EXCLUDED.frequency, medications.frequency),
         timing = COALESCE(EXCLUDED.timing, medications.timing),
         when_to_take = COALESCE(EXCLUDED.when_to_take, medications.when_to_take),
         days_of_week = COALESCE(EXCLUDED.days_of_week, medications.days_of_week),
         route = COALESCE(EXCLUDED.route, medications.route),
         instructions = COALESCE(EXCLUDED.instructions, medications.instructions),
         started_date = LEAST(medications.started_date, EXCLUDED.started_date),
         last_prescribed_date = EXCLUDED.last_prescribed_date,
         updated_at = NOW()`,
      [
        ids.patientId,
        ids.consultationId,
        ids.appointmentId,
        med.name,
        canonicalMedKey(med.name),
        med.form || null,
        med.dose || null,
        med.frequency || null,
        med.timing || null,
        normalizeWhenToTake(med.when_to_take),
        med.days_of_week?.length ? med.days_of_week : null,
        med.route || routeForForm(med.form) || "Oral",
        med.instructions || null,
        visit.visit_date,
        `From the prescription dated ${dayText(visit.visit_date)}`,
      ],
    );
  }
  await markMedicationVisitStatus(ids.patientId, db);
}

async function writeVisit(db, visit, actorId) {
  const patient = (
    await db.query(
      `SELECT id, name, file_no, phone, ${patientAgeSql("patients")} AS age, sex, scheme_code FROM patients
        WHERE id = $1 FOR NO KEY UPDATE`,
      [visit.patient_id],
    )
  ).rows[0];
  if (!patient) throw refuse(404, "Patient not found. Search for the patient again.");
  const doctor = (await db.query(`SELECT id, name FROM doctors WHERE id = $1`, [visit.doctor_id]))
    .rows[0];
  if (!doctor) throw refuse(404, "Doctor not found. Choose the doctor again.");

  const { existing, newer_date: newerDate } = await visitContext(patient.id, visit.visit_date, db);
  if (existing) {
    throw refuse(
      409,
      `${patient.name} already has a visit on ${dayText(visit.visit_date)}${existing.doctor_name ? ` with ${existing.doctor_name}` : ""}. Nothing was saved.`,
    );
  }

  const ids = { patientId: patient.id, ...(await insertVisit(db, { patient, doctor, visit })) };
  await insertVitals(db, ids, visit);
  await insertDiagnoses(db, ids, visit, !newerDate);
  const labsSaved = await insertLabs(db, ids, visit);
  if (!newerDate) await insertMedicines(db, ids, visit);

  const result = {
    patient_id: patient.id,
    appointment_id: ids.appointmentId,
    consultation_id: ids.consultationId,
    labs_saved: labsSaved,
    labs_skipped: visit.labs.length - labsSaved,
    medicines_current: !newerDate,
  };
  await db.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
     VALUES ($1, 'visit.pasted', 'patient', $2, $3)`,
    [actorId, patient.id, JSON.stringify({ ...result, visit_date: visit.visit_date })],
  );
  return result;
}

export async function savePastedVisit(visit, actorId) {
  const client = await pool.connect();
  let result;
  try {
    await client.query("BEGIN");
    result = await writeVisit(client, visit, actorId);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  invalidatePatientSummaries(result.patient_id).catch(() => {});
  return result;
}
