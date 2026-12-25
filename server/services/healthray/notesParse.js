import pool from "../../config/db.js";
import { BATCH_ENABLED, enqueue } from "../batch/batchQueue.js";
import {
  markNotesRead,
  markNotesReadHash,
  notesHash,
  NOTES_RETRY,
  HEALTHRAY_NOTES_SQL,
} from "./notesRead.js";
import { buildHealthrayParseRequest, readPrescriptionNotes } from "./parser.js";
import {
  maybeAutoSavePrescription,
  stopStaleHealthrayMeds,
  syncDiagnoses,
  syncMedications,
  syncStoppedMedications,
} from "./db.js";

export function analyzeFollowUpDates(text, apptDate) {
  if (!text) return { hasAny: false, matchesApptDate: false };
  const [yyyy, mm, dd] = (apptDate || "").split("-").map((part) => parseInt(part, 10));
  const visitHeader = /FOLLOW\s*UP\s*(TODAY|ON|NOTES?|\s)|OBSERVATIONS?\s*ON/i;
  const datesInLine = /(?<!\d)(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)/g;
  let hasAny = false;
  let matchesApptDate = false;
  for (const line of text.split("\n")) {
    if (!visitHeader.test(line)) continue;
    for (const [, d, m, y] of line.matchAll(datesInLine)) {
      const year = y.length === 2 ? 2000 + parseInt(y, 10) : parseInt(y, 10);
      const day = year * 10000 + parseInt(m, 10) * 100 + parseInt(d, 10);
      const visitDay = yyyy * 10000 + mm * 100 + dd;
      if (day > visitDay) continue;
      hasAny = true;
      if (day === visitDay) matchesApptDate = true;
    }
  }
  return { hasAny, matchesApptDate };
}

export async function backfillPatientOpd(
  patientId,
  { force = false, allowBatch = false, origin = "unknown" } = {},
) {
  if (!patientId) return { status: "no_notes" };

  const { rows } = await pool.query(
    `SELECT id, healthray_id, appointment_date, healthray_clinical_notes, opd_backfilled_at,
            to_jsonb(appointments)->>'notes_read_status' AS notes_read_status,
            to_jsonb(appointments)->>'notes_read_hash' AS notes_read_hash
       FROM appointments
      WHERE patient_id = $1
        AND ${HEALTHRAY_NOTES_SQL("appointments")}
        AND LENGTH(healthray_clinical_notes) > 20
      ORDER BY appointment_date DESC NULLS LAST LIMIT 1`,
    [patientId],
  );

  if (!rows[0]) return { status: "no_notes" };
  const appt = rows[0];

  const readUnchanged =
    appt.notes_read_status === "read" &&
    appt.notes_read_hash === notesHash(appt.healthray_clinical_notes);
  if (!force && (appt.opd_backfilled_at || readUnchanged)) {
    return { status: "skipped", apptId: appt.id };
  }

  const apptDateStr =
    appt.appointment_date instanceof Date
      ? appt.appointment_date.toISOString().slice(0, 10)
      : String(appt.appointment_date).slice(0, 10);
  if (BATCH_ENABLED && allowBatch) {
    await enqueue({
      jobType: "healthray_parse",
      request: buildHealthrayParseRequest(appt.healthray_clinical_notes, apptDateStr),
      context: {
        patientId,
        healthrayId: appt.healthray_id,
        appointmentDate: apptDateStr,
        apptId: appt.id,
        notesHash: notesHash(appt.healthray_clinical_notes),
        origin, // 'daily_backfill' | 'day_before' — for monitoring (see monitoring.sql)
      },
      dedupKey: `opd:${appt.id}`,
    });
    return { status: "enqueued", apptId: appt.id };
  }

  const { parsed, apiError } = await readPrescriptionNotes(
    appt.healthray_clinical_notes,
    apptDateStr,
  );
  if (!parsed) {
    await markNotesRead(appt.id, apiError ? NOTES_RETRY : "failed", appt.healthray_clinical_notes);
    return { status: "parse_failed", apptId: appt.id };
  }

  await applyOpdParse(
    {
      patientId,
      healthrayId: appt.healthray_id,
      appointmentDate: appt.appointment_date,
      apptId: appt.id,
      notesHash: notesHash(appt.healthray_clinical_notes),
    },
    parsed,
  );

  return { status: "parsed", apptId: appt.id };
}

export async function applyOpdParse(ctx, parsed) {
  const { patientId, healthrayId, appointmentDate, apptId } = ctx || {};
  if (!patientId || !apptId || !parsed) return;

  const diagnoses = parsed.diagnoses || [];
  const medications = parsed.medications || [];
  const previousMeds = parsed.previous_medications || [];
  const investigations = parsed.investigations_to_order || [];
  const followUp = parsed.follow_up?.date || parsed.follow_up?.timing ? parsed.follow_up : null;
  const followUpWith = parsed.follow_up_with || followUp?.notes || null;

  await pool.query(
    `UPDATE appointments
        SET healthray_diagnoses = $1::jsonb,
            healthray_medications = $2::jsonb,
            healthray_investigations = CASE WHEN jsonb_array_length($4::jsonb) > 0
                                            THEN $4::jsonb ELSE healthray_investigations END,
            healthray_follow_up = COALESCE($5::jsonb, healthray_follow_up),
            follow_up_with = COALESCE($6, follow_up_with),
            updated_at = NOW()
      WHERE id = $3`,
    [
      JSON.stringify(diagnoses),
      JSON.stringify(medications),
      apptId,
      JSON.stringify(investigations),
      followUp ? JSON.stringify(followUp) : null,
      followUpWith,
    ],
  );

  if (diagnoses.length > 0) {
    await syncDiagnoses(patientId, healthrayId, diagnoses);
  }
  if (medications.length > 0) {
    await syncMedications(patientId, healthrayId, appointmentDate, medications);
    await stopStaleHealthrayMeds(patientId, healthrayId, appointmentDate, medications);
  }
  if (previousMeds.length > 0) {
    await syncStoppedMedications(patientId, healthrayId, previousMeds, medications);
  }

  await pool.query(`UPDATE appointments SET opd_backfilled_at = NOW() WHERE id = $1`, [apptId]);
  await markNotesReadHash(apptId, "read", ctx.notesHash);
  await maybeAutoSavePrescription(apptId);
}
