import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { getCanonical } from "../../utils/labCanonical.js";
import { normalizeWhenToTake } from "../../schemas/index.js";
import { isAbsentFinding, normalizeDiagnosisId } from "../healthray/db.js";
import { NOTE_LAB_SOURCES } from "../lab/labSources.js";
import { enrichMedWithDays } from "../medication/daysOfWeek.js";
import { canonicalMedKey, routeForForm } from "../medication/normalize.js";
import { markMedicationVisitStatus } from "../medication/visitStatus.js";
import { invalidatePatientSummaries } from "../summaryCache.js";
import { visitContext } from "./context.js";
import { updateVisit } from "./updateVisit.js";
import { insertAppointment, insertConsultation } from "./visitRecord.js";
import { formatDate } from "../../../shared/dateFormat.js";

const NUMBER_RE = /^-?\d+(\.\d+)?$/;
const refuse = (status, message) => Object.assign(new Error(message), { status });
const medicineNote = (visit) => `From the prescription dated ${formatDate(visit.visit_date)}`;
const REMOVED_REASON = "Removed when the pasted prescription was corrected";

async function createVisit(db, { patient, doctor, visit }) {
  const consultationId = await insertConsultation(db, { patient, doctor, visit });
  const appointmentId = await insertAppointment(db, { patient, doctor, visit, consultationId });
  return { consultationId, appointmentId };
}

async function updateVitals(db, ids, visit) {
  const { rows } = await db.query(
    `SELECT id, height, weight, bmi, bp_sys, bp_dia, pulse, waist, body_fat FROM vitals
      WHERE patient_id = $1 AND (appointment_id = $2 OR consultation_id = $3)
      ORDER BY recorded_at DESC NULLS LAST, id DESC LIMIT 1 FOR UPDATE`,
    [ids.patientId, ids.appointmentId, ids.consultationId],
  );
  if (!rows.length) return null;
  const v = visit.vitals;
  await db.query(
    `UPDATE vitals
        SET height = COALESCE($2, height), weight = COALESCE($3, weight), bmi = COALESCE($4, bmi),
            bp_sys = COALESCE($5, bp_sys), bp_dia = COALESCE($6, bp_dia),
            pulse = COALESCE($7, pulse), waist = COALESCE($8, waist),
            body_fat = COALESCE($9, body_fat)
      WHERE id = $1`,
    [rows[0].id, v.height, v.weight, v.bmi, v.bp_sys, v.bp_dia, v.pulse, v.waist, v.body_fat],
  );
  return rows[0];
}

export async function insertVitals(db, ids, visit) {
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

export async function insertDiagnoses(db, ids, visit, latest) {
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

async function correctLabs(db, ids, visit) {
  const seen = new Set();
  const corrected = [];
  for (const lab of visit.labs) {
    const canonical = getCanonical(lab.test) || lab.test;
    const key = `${canonical}|${lab.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const numeric = NUMBER_RE.test(lab.value);
    const { rows } = await db.query(
      `WITH old AS (
         SELECT id, test_name, test_date, result, result_text, unit FROM lab_results
        WHERE patient_id = $1 AND canonical_name = $2 AND test_date = $3::date
          AND source = ANY($7::text[])
          AND (result IS DISTINCT FROM $4::numeric
               OR ($4::numeric IS NULL AND result_text IS DISTINCT FROM $5::text)
               OR unit IS DISTINCT FROM COALESCE($6::text, unit))
        FOR UPDATE)
       UPDATE lab_results l
          SET result = $4::numeric, result_text = $5::text, unit = COALESCE($6::text, l.unit)
         FROM old WHERE l.id = old.id
       RETURNING old.*`,
      [
        ids.patientId,
        canonical,
        lab.date,
        numeric ? Number(lab.value) : null,
        numeric ? null : lab.value,
        lab.unit || null,
        NOTE_LAB_SOURCES,
      ],
    );
    corrected.push(...rows);
  }
  return corrected;
}

export async function insertLabs(db, ids, visit) {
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

async function stopRemovedMedicines(db, ids, visit) {
  if (!visit.medications.length) return 0;
  const { rows } = await db.query(
    `SELECT id, UPPER(COALESCE(pharmacy_match, name)) AS key FROM medications
      WHERE patient_id = $1 AND appointment_id = $2 AND is_active = TRUE AND notes = $3
        AND UPPER(COALESCE(pharmacy_match, name)) <> ALL ($4::text[])`,
    [
      ids.patientId,
      ids.appointmentId,
      medicineNote(visit),
      visit.medications.map((m) => (canonicalMedKey(m.name) || m.name).toUpperCase()),
    ],
  );
  if (!rows.length) return 0;
  await db.query(
    `DELETE FROM medications
      WHERE patient_id = $1 AND is_active = FALSE
        AND UPPER(COALESCE(pharmacy_match, name)) = ANY ($2::text[])`,
    [ids.patientId, rows.map((r) => r.key)],
  );
  await db.query(
    `UPDATE medications
        SET is_active = FALSE, stopped_date = CURRENT_DATE, stop_reason = $2, updated_at = NOW()
      WHERE id = ANY ($1::int[])`,
    [rows.map((r) => r.id), REMOVED_REASON],
  );
  return rows.length;
}

export async function insertMedicines(db, ids, visit) {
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
        medicineNote(visit),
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

  const { existing, newer_date: newerDate } = await visitContext(
    patient.id,
    visit.visit_date,
    doctor.id,
    db,
  );
  const target = visit.update_visit;
  if (existing && !target) {
    throw refuse(
      409,
      `${patient.name} already has a visit on ${formatDate(visit.visit_date)}${existing.doctor_name ? ` with ${existing.doctor_name}` : ""}. Nothing was saved.`,
    );
  }
  if (
    target &&
    (!existing ||
      existing.id !== target.appointment_id ||
      existing.consultation_id !== target.consultation_id)
  ) {
    throw refuse(
      409,
      "The visit on this date has changed since you opened it. Nothing was saved. Read the prescription again.",
    );
  }
  if (existing?.written_in_scribe) {
    throw refuse(
      409,
      "The doctor wrote this visit's prescription in Scribe, so it can't be updated from a pasted one. Nothing was saved.",
    );
  }

  const { previous, ...record } = existing
    ? await updateVisit(db, { patient, doctor, visit, existing })
    : await createVisit(db, { patient, doctor, visit });
  const ids = { patientId: patient.id, ...record };
  const vitalsUpdated = existing ? await updateVitals(db, ids, visit) : null;
  if (!vitalsUpdated) await insertVitals(db, ids, visit);
  await insertDiagnoses(db, ids, visit, !newerDate);
  const labsCorrected = existing ? await correctLabs(db, ids, visit) : [];
  const labsSaved = await insertLabs(db, ids, visit);
  const medicinesStopped = existing && !newerDate ? await stopRemovedMedicines(db, ids, visit) : 0;
  if (!newerDate) await insertMedicines(db, ids, visit);

  const result = {
    patient_id: patient.id,
    appointment_id: ids.appointmentId,
    consultation_id: ids.consultationId,
    updated: Boolean(existing),
    labs_saved: labsSaved,
    labs_corrected: labsCorrected.length,
    labs_skipped: visit.labs.length - labsSaved - labsCorrected.length,
    medicines_current: !newerDate,
    medicines_stopped: medicinesStopped,
  };
  await db.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'patient', $3, $4)`,
    [
      actorId,
      existing ? "visit.paste_updated" : "visit.pasted",
      patient.id,
      JSON.stringify({
        ...result,
        visit_date: visit.visit_date,
        ...(existing && { previous: { ...previous, vitals: vitalsUpdated, labs: labsCorrected } }),
      }),
    ],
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
