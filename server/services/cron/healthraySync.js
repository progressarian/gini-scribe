// ── HealthRay → Gini Scribe sync orchestrator ──────────────────────────────

import {
  markNotesRead,
  markNotesReadHash,
  notesHash,
  notesRetryDue,
  NOTES_RETRY,
} from "../healthray/notesRead.js";
import {
  fetchDoctors,
  fetchAppointments,
  fetchClinicalNotes,
  fetchMedicalRecords,
  fetchPreviousAppointmentData,
  fetchPatientRecentVisits,
  getOrgDoctorId,
} from "../healthray/client.js";
import {
  extractClinicalText,
  readPrescriptionNotes,
  extractVitalsFromAnswers,
  buildHealthrayParseRequest,
  extractFollowUpFromNote,
} from "../healthray/parser.js";
import { BATCH_ENABLED, enqueue } from "../batch/batchQueue.js";
import {
  calcAge,
  buildName,
  mapGender,
  mapVisitType,
  mapStatus,
  extractTimeSlot,
  toISTDate,
  buildCompliance,
} from "../healthray/mappers.js";
import {
  ensureSyncColumns,
  findAppointment,
  findAppointmentWithNotes,
  syncFollowUpDate,
  getAppointmentEnrichmentCounts,
  upsertPatient,
  syncDoctors,
  upsertAppointment,
  findUnlinkedBooking,
  syncLabResults,
  syncMedications,
  syncDiagnoses,
  syncStoppedMedications,
  stopStaleHealthrayMeds,
  syncDocuments,
  syncVitals,
  syncSymptoms,
  syncBiomarkersFromLatestLabs,
  markAppointmentAsSeen,
  markAppointmentAsCheckedIn,
  maybeAutoSavePrescription,
} from "../healthray/db.js";
import { applySyncedStatus } from "../appointmentStatus.js";
import { createLogger } from "../logger.js";
import { WAITING_ROLE } from "../flow/journey.js";
import { tryAcquireCronLock, yieldToApp, CRON_LOCK_KEYS } from "./lowPriority.js";
import { recordHealthraySyncOk, recordHealthrayNotInScribe } from "../giniflow/healthrayRefresh.js";
const { log, error } = createLogger("HealthRay Sync");

// Pause between items so user HTTP requests get event-loop time between
// heavy sync steps (appointment enrichment, OPD backfill, stuck recovery).
const YIELD_BETWEEN_ITEMS_MS = 300;

// ── Build patient data from HealthRay appointment ───────────────────────────
export function buildPatientData(appt) {
  const fm = appt.family_member || {};
  const pat = appt.patient || {};

  const addr = pat.address || appt.address || {};
  const addressParts = [
    addr.house_no,
    addr.street_address,
    addr.address1,
    addr.city,
    addr.state,
    addr.zipcode,
  ].filter((p) => p && p !== "null");

  let dob = null;
  if (fm.birth_date) {
    const [dd, mm, yyyy] = fm.birth_date.split("-").map(Number);
    if (dd && mm && yyyy >= 1900)
      dob = `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  }

  return {
    name: buildName(fm),
    phone: pat.mobile_no || null,
    fileNo: appt.patient_case_id || null,
    sex: mapGender(fm.gender),
    age: calcAge(fm.birth_date),
    address: addressParts.length > 0 ? addressParts.join(", ") : null,
    dob,
    email: pat.email || null,
    bloodGroup: fm.blood_group || null,
    abhaId: fm.abha_health_number || null,
    healthId: fm.healthray_id || null,
  };
}

// ── Build vitals & biomarkers from appointment data ─────────────────────────
// HealthRay returns the patient's last-recorded weight/height on every
// appointment, even when no fresh measurement was taken. Each JSON blob
// carries an `updated_at` — accept the value only if it was recorded on
// the appointment date itself. Otherwise the value is a stale carry-forward
// from a previous visit and must be dropped.
function buildVitalsAndBiomarkers(appt, apptDate) {
  const pickFresh = (raw, key) => {
    try {
      const j = JSON.parse(raw || "{}");
      const v = j?.[key];
      if (v == null || v === "") return null;
      if (!j.updated_at) return null;
      if (toISTDate(j.updated_at) !== apptDate) return null;
      const n = parseFloat(v);
      return isNaN(n) ? null : n;
    } catch {
      return null;
    }
  };

  const weight = pickFresh(appt.weight, "weight");
  const height = pickFresh(appt.height, "height");
  const bmi = weight && height ? +(weight / (height / 100) ** 2).toFixed(2) : null;

  const opdVitals = {};
  if (weight) opdVitals.weight = weight;
  if (height) opdVitals.height = height;
  if (bmi) opdVitals.bmi = bmi;

  const biomarkers = {};
  // Use toISTDate (not a naive split) so an IST-midnight follow-up stored as a
  // UTC instant (…T18:30:00Z) maps to the correct calendar day, not one early.
  // Must match how appointment_date is derived from app_date_time.
  if (appt.followup_days) biomarkers.followup = toISTDate(appt.followup_days);
  if (appt.rmo_doctor) biomarkers.rmo = appt.rmo_doctor;
  if (appt.reason) biomarkers.reason = appt.reason;
  if (appt.tag) biomarkers.tag = appt.tag;
  if (appt.engaged_start) biomarkers.engagedStart = appt.engaged_start;
  if (appt.engaged_end) biomarkers.engagedEnd = appt.engaged_end;
  if (appt.appointment_number) biomarkers.appointmentNumber = appt.appointment_number;
  if (weight) biomarkers.weight = weight;

  return { opdVitals, biomarkers };
}

async function persistNoteFollowUp(appointmentId, followUp) {
  if (!appointmentId || !followUp) return false;
  const { rowCount } = await pool.query(
    `UPDATE appointments
        SET healthray_follow_up = $2::jsonb,
            follow_up_with = COALESCE(follow_up_with, $3),
            updated_at = NOW()
      WHERE id = $1
        AND COALESCE(healthray_follow_up->>'date', '') = ''
        AND COALESCE(healthray_follow_up->>'timing', '') = ''
        AND follow_up_date IS NULL
        AND COALESCE(biomarkers->>'followup', '') = ''`,
    [appointmentId, JSON.stringify(followUp), followUp.notes || null],
  );
  return rowCount > 0;
}

// ── Analyse follow-up date headers in a raw clinical text string ─────────────
// Returns whether the note has ANY dated follow-up sections and whether any of
// them matches the given appointment date (YYYY-MM-DD). Used to decide if
// OBSERVATIONS baseline data should be treated as this visit's prescription.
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

// ── Fetch clinical text — handles show_previous_appointment fallback ────────
async function fetchClinicalText(appt, healthrayId, doctorId) {
  const clinicalData = await fetchClinicalNotes(healthrayId, doctorId);

  // One-shot debug dump: set HEALTHRAY_DUMP_RAW=1 and optionally
  // HEALTHRAY_DUMP_PATIENT=<file_no> (e.g. P_174857) to print the raw
  // clinical-notes + medical-records payload for a single patient. Used to
  // locate where Diagnosis summary text lives on a given visit's JSON.
  if (process.env.HEALTHRAY_DUMP_RAW === "1") {
    const wantFileNo = process.env.HEALTHRAY_DUMP_PATIENT || "";
    const thisFileNo = appt.patient_case_id || "";
    if (!wantFileNo || wantFileNo === thisFileNo) {
      log(
        "DumpRaw",
        `${thisFileNo || healthrayId} clinicalData:\n${JSON.stringify(clinicalData, null, 2)}`,
      );
      try {
        const records = await fetchMedicalRecords(healthrayId);
        log(
          "DumpRaw",
          `${thisFileNo || healthrayId} medicalRecords:\n${JSON.stringify(records, null, 2)}`,
        );
      } catch (e) {
        log("DumpRaw", `${thisFileNo || healthrayId} medicalRecords fetch failed: ${e.message}`);
      }
    }
  }

  if (!clinicalData || !Array.isArray(clinicalData)) return null;

  const selCount = clinicalData.reduce(
    (sum, m) =>
      sum + (m.categories || []).reduce((s, c) => s + (c.topics?.selected?.length || 0), 0),
    0,
  );

  // If 0 selected topics and show_previous_appointment, get from previous appointment
  let effectiveData = clinicalData;
  if (selCount === 0 && appt.show_previous_appointment) {
    const patientHrId = appt.patient?.id || appt.self_user_id;
    if (patientHrId) {
      try {
        const prevData = await fetchPreviousAppointmentData(healthrayId, patientHrId, doctorId);
        if (prevData?.[0]?.menus?.length > 0) {
          log(
            "Enrich",
            `${healthrayId}: Using previous appointment data (${prevData[0].menus.length} menus)`,
          );
          effectiveData = prevData[0].menus;
        }
      } catch {}
    }
    // DB fallback
    if (effectiveData === clinicalData) {
      const fileNo = appt.patient_case_id;
      const phone = appt.patient?.mobile_no;
      if (fileNo || phone) {
        const { rows } = await findAppointmentWithNotes(fileNo, phone, healthrayId);
        if (rows?.[0]?.healthray_id) {
          try {
            const prevNotes = await fetchClinicalNotes(rows[0].healthray_id, doctorId);
            const prevSel = (prevNotes || []).reduce(
              (sum, m) =>
                sum +
                (m.categories || []).reduce((s, c) => s + (c.topics?.selected?.length || 0), 0),
              0,
            );
            if (prevSel > 0) {
              log("Enrich", `${healthrayId}: Using DB previous appt ${rows[0].healthray_id}`);
              effectiveData = prevNotes;
            }
          } catch {}
        }
      }
    }
  }

  const sections = extractClinicalText(effectiveData);

  return {
    text: Object.values(sections).join("\n\n---\n\n"),
    raw: effectiveData,
  };
}

// ── Sync documents for an appointment ───────────────────────────────────────
const DOCS_IDLE_REFRESH_MS = Number(process.env.HEALTHRAY_DOCS_IDLE_REFRESH_MIN || 30) * 60 * 1000;
const DOCS_AWAITING_RX_MS = Number(process.env.HEALTHRAY_DOCS_AWAITING_RX_MIN || 10) * 60 * 1000;
const DOCS_NEVER = ["cancelled", "no_show"];
const DOCS_LIVE_REFRESH_MS = Number(process.env.HEALTHRAY_DOCS_LIVE_REFRESH_MIN || 5) * 60 * 1000;
const DOCS_LIVE = ["checkedin", "in_visit"];
const lastDocsFetch = new Map();

function docsDue(healthrayId, status, storedStatus) {
  if (DOCS_NEVER.includes(status)) return false;
  const since = Date.now() - (lastDocsFetch.get(healthrayId) || 0);
  if (DOCS_LIVE.includes(status)) return since >= DOCS_LIVE_REFRESH_MS;
  if (status === "completed" && storedStatus !== "seen") return since >= DOCS_AWAITING_RX_MS;
  return since >= DOCS_IDLE_REFRESH_MS;
}

function markDocsFetched(healthrayId) {
  if (lastDocsFetch.size > 5000) lastDocsFetch.clear();
  lastDocsFetch.set(healthrayId, Date.now());
}

async function syncAppointmentDocs(healthrayId, patientId, apptDate) {
  try {
    const records = await fetchMedicalRecords(healthrayId);
    if (records?.length > 0) await syncDocuments(patientId, records, apptDate, healthrayId);
  } catch {}
}

// Auto-mark-seen gate: we only promote an appointment to seen/completed once a
// printable prescription PDF has actually arrived from HealthRay. "Printable"
// means we have either persisted the file to storage or at least captured its
// source URL — without that, the doctor cannot reprint, so the visit is not
// truly done.
async function hasReceivedPrescriptionPdf(healthrayId, patientId) {
  if (!healthrayId || !patientId) return false;
  const { rows } = await pool.query(
    `SELECT 1
       FROM documents
      WHERE patient_id = $1
        AND source = 'healthray'
        AND doc_type = 'prescription'
        AND notes LIKE $2
        AND (storage_path IS NOT NULL OR file_url IS NOT NULL)
      LIMIT 1`,
    [patientId, `%healthray_appt:${healthrayId}%`],
  );
  return rows.length > 0;
}

// ── Re-extract the patient's most recent prescription by fetching it fresh
// from HealthRay (same flow as the manual
// scripts/reextract-last-prescription-by-date.js): walk the patient's local
// appointments newest-first, ask HealthRay for medical_records on each
// healthray_id, pick the newest Prescription/Rx record, upsert it into our
// documents table via syncDocuments, then runPrescriptionExtraction.
//
// Uses the unified CLINICAL_EXTRACTION_PROMPT (HealthRay parity) so
// medications, diagnoses, labs, vitals, symptoms, and biomarkers are all
// refreshed with the latest extraction logic.
//
// Guarded against redundant work: skip if the resolved prescription document
// was already re-extracted with this path within the last 24 hours.
const MAX_APPTS_WALK_REEXTRACT = 10;

function _isPrescriptionRecord(rec) {
  const rt = (rec?.record_type || "").toLowerCase();
  return rt.includes("prescription") || rt.includes("rx");
}

function _compareRecordsNewestFirst(a, b) {
  const ta = a.app_date_time ? Date.parse(a.app_date_time) : 0;
  const tb = b.app_date_time ? Date.parse(b.app_date_time) : 0;
  if (tb !== ta) return tb - ta;
  return (Number(b.id) || 0) - (Number(a.id) || 0);
}

async function reextractLastPrescription(patientId, ctx) {
  if (!patientId) return;
  try {
    const { default: pool } = await import("../../config/db.js");

    // Walk local appointments (newest first) and ask HealthRay for records.
    const { rows: appts } = await pool.query(
      `SELECT id AS local_appt_id, healthray_id, appointment_date
         FROM appointments
        WHERE patient_id = $1
          AND healthray_id IS NOT NULL
        ORDER BY appointment_date DESC NULLS LAST, id DESC
        LIMIT $2`,
      [patientId, MAX_APPTS_WALK_REEXTRACT],
    );

    let chosen = null;
    for (const appt of appts) {
      let records;
      try {
        records = await fetchMedicalRecords(appt.healthray_id);
      } catch (e) {
        error("ReExtract", `${ctx}: fetchMedicalRecords ${appt.healthray_id} — ${e.message}`);
        continue;
      }
      const rx = (records || []).filter(_isPrescriptionRecord);
      if (rx.length === 0) continue;
      rx.sort(_compareRecordsNewestFirst);
      chosen = {
        record: rx[0],
        healthrayApptId: appt.healthray_id,
        apptDate:
          appt.appointment_date instanceof Date
            ? appt.appointment_date.toISOString().slice(0, 10)
            : String(appt.appointment_date).slice(0, 10),
      };
      break;
    }

    if (!chosen) {
      log("ReExtract", `${ctx}: patient=${patientId} no HealthRay prescription found`);
      return;
    }

    // Upsert the prescription doc into our documents table.
    await syncDocuments(patientId, [chosen.record], chosen.apptDate, chosen.healthrayApptId);

    // Locate the synced document row.
    const { rows: docRows } = await pool.query(
      `SELECT id, extracted_data FROM documents
        WHERE patient_id = $1 AND file_name = $2 AND source = 'healthray'
        LIMIT 1`,
      [patientId, chosen.record.file_name],
    );
    const doc = docRows[0];
    if (!doc) {
      error(
        "ReExtract",
        `${ctx}: patient=${patientId} synced doc row not found for file=${chosen.record.file_name}`,
      );
      return;
    }

    // 24h guard — avoid re-calling Claude on every cron resync.
    let ext = doc.extracted_data;
    if (typeof ext === "string") {
      try {
        ext = JSON.parse(ext);
      } catch {
        ext = null;
      }
    }
    const lastTs = ext?._reextractedAt ? Date.parse(ext._reextractedAt) : 0;
    if (lastTs && Date.now() - lastTs < 24 * 60 * 60 * 1000) {
      log(
        "ReExtract",
        `${ctx}: patient=${patientId} doc=${doc.id} skipped — re-extracted within 24h`,
      );
      return;
    }

    const { runPrescriptionExtraction } = await import("../../routes/documents.js");
    const result = await runPrescriptionExtraction(doc.id);
    if (result?.success) {
      await pool.query(
        `UPDATE documents
            SET extracted_data = extracted_data || jsonb_build_object('_reextractedAt', $1::text)
          WHERE id = $2`,
        [new Date().toISOString(), doc.id],
      );
      log(
        "ReExtract",
        `${ctx}: patient=${patientId} doc=${doc.id} ok — meds=${result.medicinesExtracted} ` +
          `dx=${result.diagnosesExtracted} labs=${result.labsExtracted} ` +
          `sx=${result.symptomsExtracted} vitals=${result.vitalsExtracted}`,
      );
    } else {
      error(
        "ReExtract",
        `${ctx}: patient=${patientId} doc=${doc.id} fail — ${result?.error || "unknown"}`,
      );
    }
  } catch (e) {
    error("ReExtract", `${ctx}: patient=${patientId} crash — ${e.message}`);
  }
}

// ── Sync a single appointment ───────────────────────────────────────────────
const healthrayPatientIdOf = (appt) =>
  appt.patient?.id != null
    ? String(appt.patient.id)
    : appt.self_user_id != null
      ? String(appt.self_user_id)
      : null;

async function rememberHealthrayPatientId(localApptId, appt) {
  const hrPatientId = healthrayPatientIdOf(appt);
  if (!localApptId || !hrPatientId) return;
  await pool.query(
    `UPDATE appointments SET healthray_patient_id = $2
      WHERE id = $1 AND healthray_patient_id IS DISTINCT FROM $2`,
    [localApptId, hrPatientId],
  );
}

async function syncAppointment(appt, localDoctorName, opts = {}) {
  const force = !!opts.force;
  const healthrayId = String(appt.id);
  const doctorId = appt.doctor_id || appt.doctor?.id;
  const apptDate = toISTDate(appt.app_date_time);
  const fileNo = appt.patient_case_id || null;
  const existing = await findAppointment(healthrayId, fileNo, apptDate);
  const isNewAppointment = !existing;
  const followUpDate = appt.followup_days ? toISTDate(appt.followup_days) : null;
  const status = mapStatus(appt.status);
  const isCompleted = status === "completed";

  // ── FAST PATH: completed appointment with notes — only sync new docs ──
  // Skip re-enrichment ONLY if diagnoses AND medications were already extracted.
  // If either JSONB is empty despite having notes, fall through to re-parse.
  // `force` bypasses fast-path entirely for hard resyncs from the UI.
  const alreadyEnriched =
    existing?.healthray_diagnoses?.length > 0 && existing?.healthray_medications?.length > 0;
  if (!force && existing && existing.healthray_clinical_notes && alreadyEnriched) {
    await rememberHealthrayPatientId(existing.id, appt);
    if (existing.patient_id && docsDue(healthrayId, status, existing.status)) {
      await syncAppointmentDocs(healthrayId, existing.patient_id, apptDate);
      markDocsFetched(healthrayId);
    }
    // Propagate live status transitions even on fast-path so checked-in /
    // in_visit moves picked up by HealthRay reach the UI without waiting for
    // a full re-enrichment.
    if (status && status !== existing.status) {
      if (isCompleted && existing.patient_id) {
        const hasRxPdf = await hasReceivedPrescriptionPdf(healthrayId, existing.patient_id);
        if (hasRxPdf) {
          await markAppointmentAsSeen(existing.id, "completed");
          await syncFlowFromAppointment(existing.id, "completed");
        }
      } else if (await applySyncedStatus(existing.id, status)) {
        await syncFlowFromAppointment(existing.id, status);
      }
    } else if (isCompleted && existing.patient_id) {
      const hasRxPdf = await hasReceivedPrescriptionPdf(healthrayId, existing.patient_id);
      if (hasRxPdf) {
        await markAppointmentAsSeen(existing.id, "completed");
        await syncFlowFromAppointment(existing.id, "completed");
      }
    }
    if (await syncFollowUpDate(existing.id, followUpDate)) {
      await maybeAutoSavePrescription(existing.id);
    }
    return { skipped: true, id: existing.id };
  }

  // ── Build patient & vitals ──
  const patientData = buildPatientData(appt);
  const patientId = await upsertPatient(patientData);
  const { opdVitals, biomarkers } = buildVitalsAndBiomarkers(appt, apptDate);

  // ── Fetch clinical text ──
  // API calls: 1 fetchClinicalNotes + (maybe 1 fetchPreviousAppointmentData if show_previous)
  let clinical = {
    clinicalRaw: null,
    parsedClinical: null,
    healthrayDiagnoses: [],
    healthrayMedications: [],
    healthrayStoppedMedications: [],
    healthrayLabs: [],
    healthrayAdvice: null,
    healthrayInvestigations: [],
    healthrayFollowUp: null,
    healthrayFollowUpWith: null,
  };

  // Declared out here (not inside the `if (doctorId)` block) because the
  // normalized-table sync below passes it to syncLabResults() — a block-scoped
  // const threw ReferenceError there and killed the whole sync tail.
  let rawText = null;
  let notesReadStatus = null;

  if (doctorId) {
    try {
      const clinicalResult = await fetchClinicalText(appt, healthrayId, doctorId);
      rawText = clinicalResult?.text || null;
      const clinicalRawData = clinicalResult?.raw || null;

      // Deterministic vitals extraction from structured answers[] —
      // independent of clinical text length / AI parse. Merges over AI-derived
      // values where present.
      if (clinicalRawData) {
        const answersVitals = extractVitalsFromAnswers(clinicalRawData);
        if (answersVitals) {
          if (answersVitals.weight) opdVitals.weight = answersVitals.weight;
          if (answersVitals.height) opdVitals.height = answersVitals.height;
          if (answersVitals.bmi) opdVitals.bmi = answersVitals.bmi;
          if (answersVitals.bpSys) opdVitals.bpSys = answersVitals.bpSys;
          if (answersVitals.bpDia) opdVitals.bpDia = answersVitals.bpDia;
          if (answersVitals.pulse) opdVitals.pulse = answersVitals.pulse;
          if (answersVitals.waist) opdVitals.waist = answersVitals.waist;
          if (answersVitals.bodyFat) opdVitals.bodyFat = answersVitals.bodyFat;
          if (answersVitals.muscleMass) opdVitals.muscleMass = answersVitals.muscleMass;
          if (answersVitals.bpStandingSys) opdVitals.bpStandingSys = answersVitals.bpStandingSys;
          if (answersVitals.bpStandingDia) opdVitals.bpStandingDia = answersVitals.bpStandingDia;
          // Mirror into biomarkers so the OPD row chips render them.
          if (opdVitals.bpSys) biomarkers.bpSys = opdVitals.bpSys;
          if (opdVitals.bpDia) biomarkers.bpDia = opdVitals.bpDia;
          if (opdVitals.pulse) biomarkers.pulse = opdVitals.pulse;
          if (opdVitals.waist) biomarkers.waist = opdVitals.waist;
          if (opdVitals.bodyFat) biomarkers.bodyFat = opdVitals.bodyFat;
        }
      }

      const noteFollowUp = extractFollowUpFromNote(rawText, apptDate);

      if (rawText && rawText.trim().length > 20) {
        // Skip AI if text unchanged — but still propagate live status changes.
        // Without this branch, an appt that was once enriched (or has stable
        // clinical text) never reflects HealthRay status transitions until
        // the text itself changes (e.g. P_175172: text stayed at 382 chars
        // after checkout, so cron kept short-circuiting and the row stayed
        // `in_visit` even after Rx PDF landed).
        if (
          !force &&
          rawText === (existing?.healthray_clinical_notes || "") &&
          !notesRetryDue(existing)
        ) {
          await syncAppointmentDocs(healthrayId, patientId, apptDate);
          if (status && status !== existing.status) {
            if (status === "completed" && existing.patient_id) {
              const hasRxPdf = await hasReceivedPrescriptionPdf(healthrayId, existing.patient_id);
              if (hasRxPdf) await markAppointmentAsSeen(existing.id, "completed");
            } else {
              await applySyncedStatus(existing.id, status);
            }
          } else if (status === "completed" && existing.patient_id) {
            const hasRxPdf = await hasReceivedPrescriptionPdf(healthrayId, existing.patient_id);
            if (hasRxPdf) await markAppointmentAsSeen(existing.id, "completed");
          }
          // Vitals can be recorded in HealthRay after the clinical note has
          // stabilized (so we keep hitting this skip). Propagate the persisted
          // opd_vitals to the Flow board so the vitals step still auto-completes.
          // Only for still-active visits — completed/cancelled ones get all steps
          // reconciled via the status path, so this would be redundant work.
          if (status && !["completed", "cancelled", "no_show"].includes(status)) {
            await syncFlowVitalsFromOpdColumn(existing.id);
          }
          const fuChanged = await syncFollowUpDate(existing.id, followUpDate);
          const noteFuChanged = await persistNoteFollowUp(existing.id, noteFollowUp);
          if (fuChanged || noteFuChanged) {
            await maybeAutoSavePrescription(existing.id);
          }
          return { skipped: true, id: existing.id };
        }

        clinical.clinicalRaw = rawText;

        // Guard: only parse OBSERVATIONS-based data if this is a first visit
        // (note has no follow-up date sections at all). If the note has follow-up
        // sections but none match today's appointment date, the patient likely
        // didn't visit — skip the AI parse to avoid syncing stale OBSERVATIONS data.
        const { hasAny: noteHasFuDates, matchesApptDate: noteMatchesDate } = analyzeFollowUpDates(
          rawText,
          apptDate,
        );
        const skipParse = noteHasFuDates && !noteMatchesDate;
        if (skipParse) {
          log(
            "Enrich",
            `${healthrayId}: skip parse — note has follow-up dates but none match ${apptDate}`,
          );
        }

        // Parse with AI
        const { parsed, apiError: parseApiError } = skipParse
          ? { parsed: null, apiError: false }
          : await readPrescriptionNotes(rawText, apptDate);

        // Drop any labs the AI tagged as "today" when a matching FOLLOW UP
        // section exists — those "today" entries come from the OBSERVATIONS
        // baseline block, not from the actual visit. The prompt rule is
        // unreliable for this; code-level filtering is the only safe fix.
        if (parsed?.labs?.length && noteMatchesDate) {
          parsed.labs = parsed.labs.filter((lab) => lab.date !== "today");
        }

        // Guard against a flaky re-parse silently wiping prior good data.
        // parsePrescriptionWithAi returns null on any hard failure (API error,
        // missing JSON in response, repair failure). We also treat a non-null
        // parse that yields zero diagnoses + zero medications + zero
        // previous-medications for a substantive clinical text as a parse
        // failure — it's indistinguishable from the real failure mode and
        // overwriting existing JSONB with blanks is always the wrong move
        // (see P_179683: rich 2316-char prescription got wiped on re-sync).
        const parseHasContent =
          parsed &&
          ((parsed.diagnoses?.length || 0) > 0 ||
            (parsed.medications?.length || 0) > 0 ||
            (parsed.previous_medications?.length || 0) > 0);
        notesReadStatus = skipParse
          ? "skipped_date_mismatch"
          : parseApiError
            ? NOTES_RETRY
            : !parsed
              ? "failed"
              : parseHasContent
                ? "read"
                : "empty";

        if (!parseHasContent && existing?.id) {
          const prior = await getAppointmentEnrichmentCounts(existing.id);
          const hadPrior = prior && (prior.dx > 0 || prior.meds > 0 || prior.prev_meds > 0);
          if (hadPrior) {
            error(
              "Enrich",
              `${healthrayId}: parse ${parsed === null ? "returned null" : "produced no dx/meds/prev"} for ${rawText.length}-char clinical — appt ${existing.id} has prior enrichment (dx=${prior.dx} meds=${prior.meds} prev=${prior.prev_meds}); preserving existing JSONB and skipping medication sync`,
            );
            await markNotesRead(existing.id, notesReadStatus, rawText);
            if (existing.patient_id)
              await syncAppointmentDocs(healthrayId, existing.patient_id, apptDate);
            if (await persistNoteFollowUp(existing.id, noteFollowUp)) {
              await maybeAutoSavePrescription(existing.id);
            }
            return { skipped: true, id: existing.id, parseFailed: true };
          }
        }

        if (parsed) {
          clinical.parsedClinical = parsed;
          clinical.healthrayDiagnoses = parsed.diagnoses || [];
          clinical.healthrayMedications = parsed.medications || [];
          clinical.healthrayStoppedMedications = parsed.previous_medications || [];
          clinical.healthrayLabs = parsed.labs || [];
          clinical.healthrayAdvice = parsed.advice || null;
          clinical.healthrayInvestigations = parsed.investigations_to_order || [];
          const parsedFollowUp = parsed.follow_up || null;
          clinical.healthrayFollowUp =
            parsedFollowUp?.date || parsedFollowUp?.timing
              ? parsedFollowUp
              : noteFollowUp || parsedFollowUp;
          clinical.healthrayFollowUpWith =
            parsed.follow_up_with || clinical.healthrayFollowUp?.notes || null;

          // Merge prescription-parsed BP / waist / bodyFat, but ONLY from the
          // vitals entry whose date matches apptDate. Weight / height / BMI
          // stay owned by appt.weight/appt.height (date-gated in
          // buildVitalsAndBiomarkers via updated_at) — we don't override them
          // with the parser's guess.
          const datedVitals = Array.isArray(parsed.vitals) ? parsed.vitals : [];
          const isTodayMarker = (v) => {
            const d = (v?.date || "").toString().trim().toLowerCase();
            return d === "today" || d === "date today" || d === "observation today";
          };
          const todaysVitals = datedVitals.find(
            (v) => v && (v.date === apptDate || isTodayMarker(v)),
          );
          if (todaysVitals) {
            const cleanNum = (val) => {
              const n = parseFloat(val);
              return isNaN(n) ? null : n;
            };
            const bpSys = cleanNum(todaysVitals.bpSys);
            const bpDia = cleanNum(todaysVitals.bpDia);
            const waist = cleanNum(todaysVitals.waist);
            const bodyFat = cleanNum(todaysVitals.bodyFat);
            if (bpSys) opdVitals.bpSys = bpSys;
            if (bpDia) opdVitals.bpDia = bpDia;
            if (waist) opdVitals.waist = waist;
            if (bodyFat) opdVitals.bodyFat = bodyFat;
            if (opdVitals.bpSys) biomarkers.bpSys = opdVitals.bpSys;
            if (opdVitals.bpDia) biomarkers.bpDia = opdVitals.bpDia;
            if (opdVitals.waist) biomarkers.waist = opdVitals.waist;
          }

          // Lab values (hba1c, fg, ldl, etc.) are synced to lab_results by syncLabResults()
          // and then merged into appointments.biomarkers by syncBiomarkersFromLatestLabs().
          // No direct mapLabsToBiomarkers() call needed — avoids duplicate writes.

          log(
            "Enrich",
            `${healthrayId}: ${clinical.healthrayDiagnoses.length} dx, ${clinical.healthrayLabs.length} labs, ${clinical.healthrayMedications.length} meds`,
          );
        } else if (noteFollowUp) {
          clinical.healthrayFollowUp = noteFollowUp;
          clinical.healthrayFollowUpWith = noteFollowUp.notes || null;
        }
      }
    } catch (e) {
      error("Enrich", `${healthrayId}: ${e.message}`);
    }
  }

  // ── Build compliance ──
  const compliance = buildCompliance(
    clinical.parsedClinical,
    clinical.healthrayMedications,
    clinical.healthrayAdvice,
  );
  if (Object.keys(compliance).length > 0) {
    log("Compliance", `${healthrayId}: ${Object.keys(compliance).join(",")}`);
  }

  // ── Stamp source & prescription date on vitals so UI can show origin ──
  if (Object.keys(opdVitals).length > 0) {
    opdVitals._source = "healthray";
    opdVitals._prescriptionDate = apptDate; // date the prescription carrying these vitals is from
  }

  // ── Save appointment ──
  const bookingId = existing ? null : await findUnlinkedBooking(patientId, apptDate);
  const localApptId = await upsertAppointment(existing?.id || bookingId, {
    patientId,
    name: appt.patient_name || patientData.name,
    fileNo: patientData.fileNo,
    phone: patientData.phone,
    localDoctorName,
    apptDate,
    timeSlot: extractTimeSlot(appt.app_date_time),
    visitType: mapVisitType(appt.reason),
    status,
    isWalkin: appt.tag === "Walk-in" || appt.booking_type === "Walk-in",
    age: patientData.age,
    sex: patientData.sex,
    notes: [appt.reason, appt.rmo_doctor ? `RMO: ${appt.rmo_doctor}` : null]
      .filter(Boolean)
      .join(" | "),
    healthrayId,
    opdVitals,
    biomarkers,
    compliance,
    clinicalRaw: clinical.clinicalRaw,
    healthrayDiagnoses: clinical.healthrayDiagnoses,
    healthrayMedications: clinical.healthrayMedications,
    healthrayPreviousMedications: clinical.healthrayStoppedMedications,
    healthrayLabs: clinical.healthrayLabs,
    healthrayAdvice: clinical.healthrayAdvice,
    healthrayInvestigations: clinical.healthrayInvestigations,
    healthrayFollowUp: clinical.healthrayFollowUp,
    healthrayFollowUpWith: clinical.healthrayFollowUpWith,
    familyMemberId: patientData.healthId,
  });
  await rememberHealthrayPatientId(localApptId, appt);
  if (notesReadStatus) await markNotesRead(localApptId, notesReadStatus, rawText);
  // ── Sync to normalized tables + documents ──
  await syncVitals(patientId, localApptId, apptDate, opdVitals);
  // Propagate "vitals taken" into the Flow board so /flow/checkin and
  // /flow/coordinator auto-advance past the Vitals step without a manual click.
  await syncFlowVitalsFromAppointment(localApptId, opdVitals);
  // Pass the note so syncLabResults can reject lab dates the extractor invented
  // rather than read out of it (see collectNoteDates).
  await syncLabResults(patientId, localApptId, apptDate, clinical.healthrayLabs, rawText);
  await syncBiomarkersFromLatestLabs(patientId, localApptId);
  await syncMedications(patientId, healthrayId, apptDate, clinical.healthrayMedications);
  await syncStoppedMedications(
    patientId,
    healthrayId,
    clinical.healthrayStoppedMedications,
    clinical.healthrayMedications,
  );
  if (clinical.healthrayMedications.length > 0) {
    await stopStaleHealthrayMeds(patientId, healthrayId, apptDate, clinical.healthrayMedications);
  }
  await syncDiagnoses(patientId, healthrayId, clinical.healthrayDiagnoses, { apptDate });
  await syncSymptoms(patientId, localApptId, clinical.parsedClinical?.symptoms);
  await syncAppointmentDocs(healthrayId, patientId, apptDate);

  // Mark this appointment as already backfilled so the per-insert listener
  // and runDailyOpdBackfill skip re-spending Claude tokens on the same notes.
  if (clinical.parsedClinical) {
    await pool.query(`UPDATE appointments SET opd_backfilled_at = NOW() WHERE id = $1`, [
      localApptId,
    ]);
  }

  // ── Auto-mark status based on HealthRay data ──
  // HealthRay status mapping (see mappers.mapStatus):
  //   Checkout  → completed   (doctor checked out / printed Rx)
  //   Engaged   → in-progress (doctor is currently seeing the patient)
  //   Waiting   → checkedin   (patient has arrived; doctor not started)
  //   Cancelled / NoShow → cancelled / no_show
  //
  // upsertAppointment has already written the mapped status above. The only
  // promotion the cron performs is to seen/completed, and only when BOTH:
  //   1. HealthRay status is 'completed' (Checkout)
  //   2. The prescription PDF has been received locally (printable)
  // If only the status is completed but the PDF hasn't synced yet, leave the
  // appointment in its current state — the next sync pass will finish the job
  // once the PDF arrives.
  if (isCompleted) {
    const hasRxPdf = await hasReceivedPrescriptionPdf(healthrayId, patientId);
    if (hasRxPdf) {
      await markAppointmentAsSeen(localApptId, "completed");
      await syncFlowFromAppointment(localApptId, "completed");
    }
  }

  // If this appointment is already marked seen/completed and the clinical
  // extraction we just ran has produced medications/diagnoses, (re)generate
  // the prescription PDF so it reflects the latest HealthRay data instead of
  // an earlier auto-save written when meds were still empty.
  if (clinical.healthrayMedications.length > 0 || clinical.healthrayDiagnoses.length > 0) {
    maybeAutoSavePrescription(localApptId).catch((e) =>
      error("autoSavePrescription", `appt=${localApptId}: ${e.message}`),
    );
  }

  // ── On first entry of a new appointment, re-extract the patient's last
  // prescription via the unified clinical prompt so medications, diagnoses,
  // labs, vitals and biomarkers reflect the current extractor (not whatever
  // prompt was in use when the doc was first uploaded). 24h self-guarded.
  if (isNewAppointment) {
    await reextractLastPrescription(patientId, `appt=${localApptId} healthray=${healthrayId}`);
  }

  return { skipped: false, id: localApptId, enriched: !!clinical.parsedClinical };
}

// Propagate appointment status into the Flow system so the floor/coordinator
// views reflect HealthRay changes in near-real-time. Mirrors parts of
// reconcileFromAppointments() in server/routes/flow.js but runs inside the
// sync job so updates are applied eagerly when HealthRay reports status.
async function syncFlowFromAppointment(appointmentId, newStatus) {
  if (!appointmentId || !newStatus) return;
  try {
    const visits = (
      await pool.query(`SELECT * FROM flow_visits WHERE appointment_id=$1`, [appointmentId])
    ).rows;
    if (!visits || !visits.length) return;

    for (const v of visits) {
      try {
        if (newStatus === "completed" || newStatus === "seen") {
          await pool.query(
            `UPDATE flow_visits SET status='completed', actual_completion=COALESCE(actual_completion, NOW()), current_step_id=NULL, updated_at=NOW() WHERE id=$1 AND status='in_progress'`,
            [v.id],
          );
          await pool.query(
            `UPDATE flow_visit_steps
               SET status='completed', completed_at=COALESCE(completed_at, NOW()),
                   actual_duration_min = COALESCE(actual_duration_min,
                     CASE WHEN started_at IS NOT NULL
                          THEN GREATEST(0, ROUND(EXTRACT(EPOCH FROM (NOW() - started_at)) / 60))::int
                          END)
             WHERE visit_id=$1 AND status='in_progress'`,
            [v.id],
          );
          await pool.query(
            `UPDATE flow_visit_steps
               SET status='completed', completed_at=COALESCE(completed_at, NOW()),
                   data = COALESCE(data,'{}'::jsonb) || '{"auto_completed":"opd"}'::jsonb
             WHERE visit_id=$1 AND status IN ('ready','pending')`,
            [v.id],
          );
        } else if (newStatus === "cancelled") {
          await pool.query(
            `UPDATE flow_visits SET status='cancelled', updated_at=NOW() WHERE appointment_id=$1 AND status='in_progress'`,
            [appointmentId],
          );
        } else if (newStatus === "in_visit") {
          // Pull the flow forward to the doctor's consult step (sd/chief) if behind.
          const stepsRes = await pool.query(
            `SELECT * FROM flow_visit_steps WHERE visit_id=$1 ORDER BY step_order ASC`,
            [v.id],
          );
          const steps = stepsRes.rows || [];
          const doc = steps.find(
            (s) =>
              (s.assigned_role === "sd" || s.assigned_role === "chief") &&
              !["completed", "skipped"].includes(s.status),
          );
          if (doc) {
            const pastDoctor =
              doc &&
              steps.some(
                (s) =>
                  s.step_order > doc.step_order && ["in_progress", "completed"].includes(s.status),
              );
            if (doc.status !== "in_progress" && !pastDoctor) {
              // Complete earlier in_progress step(s)
              await pool.query(
                `UPDATE flow_visit_steps
                   SET status='completed', completed_at=COALESCE(completed_at, NOW()),
                       actual_duration_min = COALESCE(actual_duration_min,
                         CASE WHEN started_at IS NOT NULL
                              THEN GREATEST(0, ROUND(EXTRACT(EPOCH FROM (NOW() - started_at)) / 60))::int
                              END)
                 WHERE visit_id=$1 AND step_order < $2 AND status='in_progress'`,
                [v.id, doc.step_order],
              );
              await pool.query(
                `UPDATE flow_visit_steps
                   SET status='completed', completed_at=COALESCE(completed_at, NOW()),
                       data = COALESCE(data,'{}'::jsonb) || '{"auto_completed":"opd"}'::jsonb
                 WHERE visit_id=$1 AND step_order < $2 AND status IN ('ready','pending')
                   AND NOT is_background`,
                [v.id, doc.step_order],
              );
              // The doctor can only see one patient at a time. HealthRay
              // reporting a patient at the doctor stage means they reached the
              // queue, not that they are in the room — so when that doctor is
              // already mid-consultation this step waits at `ready`, exactly as
              // syncFlowVitalsFromAppointment and the advance/start endpoints do.
              // Without this, one doctor showed four consultations at once.
              const docBusy = await flowStationBusy(doc.assigned_role, doc.assigned_staff_id);
              const docStatus = docBusy ? "ready" : "in_progress";
              await pool.query(
                `UPDATE flow_visit_steps
                    SET status=$2,
                        started_at = CASE WHEN $2='in_progress' AND started_at IS NULL
                                          THEN NOW() ELSE started_at END
                  WHERE id=$1`,
                [doc.id, docStatus],
              );
              await pool.query(
                "UPDATE flow_visits SET current_step_id=$2, current_step_order=$3, updated_at=NOW() WHERE id=$1",
                [v.id, doc.id, doc.step_order],
              );
            }
          }
        }
      } catch (e) {
        console.error("syncFlowFromAppointment update failed:", e.message);
      }
    }
  } catch (e) {
    console.error("syncFlowFromAppointment failed:", e.message);
  }
}

// Map the opdVitals object produced by buildVitalsAndBiomarkers/extractVitalsFromAnswers
// into the flow_visit_steps `data` keys that the Vitals Station form
// (src/components/flow/StationQueue.jsx VitalsForm) reads/writes. Returns null
// when HealthRay surfaced no usable vital for the day (mirrors syncVitals' guard,
// extended to the full field set so any fresh vital counts as "vitals taken").
function mapOpdVitalsToFlowData(opdVitals) {
  if (!opdVitals) return null;
  const num = (v) => {
    const n = parseFloat(v);
    return isNaN(n) ? null : n;
  };
  const out = {};
  const pairs = [
    ["weight", "weight"],
    ["height", "height"],
    ["bmi", "bmi"],
    ["bpSys", "bp_sys"],
    ["bpDia", "bp_dia"],
    ["pulse", "pulse"],
    ["waist", "waist"],
    ["bodyFat", "body_fat"],
    ["muscleMass", "muscle_mass"],
    ["bpStandingSys", "bp_standing_sys"],
    ["bpStandingDia", "bp_standing_dia"],
  ];
  for (const [src, dst] of pairs) {
    const n = num(opdVitals[src]);
    if (n != null) out[dst] = n;
  }
  if (Object.keys(out).length === 0) return null; // nothing fresh to record
  out.auto_completed = "healthray_vitals";
  out.source = "healthray";
  return out;
}

// Is the station for `role`/`staffId` currently occupied by another in-progress
// step today? Mirrors stationBusy() in server/routes/flow.js so the pull-forward
// below leaves the next step `ready` (not `in_progress`) when the station is busy.
async function flowStationBusy(role, staffId) {
  if (!role || role === WAITING_ROLE) return false;
  const params = [role];
  let sql = `SELECT 1 FROM flow_visit_steps s
             JOIN flow_visits v ON v.id = s.visit_id
             WHERE s.status='in_progress' AND s.assigned_role=$1 AND NOT s.is_background
               AND v.status='in_progress' AND v.visit_date=CURRENT_DATE`;
  if (staffId) {
    params.push(staffId);
    sql += ` AND s.assigned_staff_id=$${params.length}`;
  }
  return (await pool.query(sql + " LIMIT 1", params)).rowCount > 0;
}

// Auto-complete the Flow "Vitals" step for an appointment when HealthRay reports
// that vitals were taken that day, then pull the visit forward to the next step.
// HealthRay has no explicit "vitals done" flag, so the presence of any fresh
// vital (already validated for apptDate by buildVitalsAndBiomarkers /
// extractVitalsFromAnswers, then written by syncVitals) is the signal. The vital
// values are copied into the step's `data` so the floor/coordinator boards show
// them just as if a Vitals Associate had entered them manually.
//
// Idempotent + non-destructive: a vitals step already `completed`/`skipped`
// (e.g. entered manually at the station) is left untouched.
export async function syncFlowVitalsFromAppointment(appointmentId, opdVitals) {
  if (!appointmentId) return;
  const data = mapOpdVitalsToFlowData(opdVitals);
  if (!data) return; // no fresh vital → nothing to propagate
  try {
    const visits = (
      await pool.query(`SELECT * FROM flow_visits WHERE appointment_id=$1`, [appointmentId])
    ).rows;
    if (!visits || !visits.length) return;

    for (const v of visits) {
      try {
        // The Vitals step — identified by catalog id, with assigned_role as a fallback.
        const vital = (
          await pool.query(
            `SELECT * FROM flow_visit_steps
               WHERE visit_id=$1 AND (step_catalog_id='vitals' OR assigned_role='vitals_associate')
               ORDER BY step_order ASC LIMIT 1`,
            [v.id],
          )
        ).rows[0];
        // Skip if absent or already in a terminal state (don't clobber manual entry).
        if (!vital || ["completed", "skipped"].includes(vital.status)) continue;

        // 1) Complete the vitals step, merging the HealthRay values into its data.
        await pool.query(
          `UPDATE flow_visit_steps
             SET status='completed', completed_at=COALESCE(completed_at, NOW()),
                 actual_duration_min = COALESCE(actual_duration_min,
                   CASE WHEN started_at IS NOT NULL
                        THEN GREATEST(0, ROUND(EXTRACT(EPOCH FROM (NOW() - started_at)) / 60))::int
                        END),
                 data = COALESCE(data,'{}'::jsonb) || $2::jsonb
           WHERE id=$1`,
          [vital.id, JSON.stringify(data)],
        );

        // 2) Pull the flow forward to the next open step (mirrors the advance
        //    endpoint: in_progress if the station is free, else ready).
        // Never a background step — see the same guard in the advance endpoint.
        const next = (
          await pool.query(
            `SELECT * FROM flow_visit_steps
               WHERE visit_id=$1 AND step_order > $2 AND status IN ('pending','ready')
                 AND NOT is_background
               ORDER BY step_order ASC LIMIT 1`,
            [v.id, vital.step_order],
          )
        ).rows[0];

        if (next) {
          const busy = await flowStationBusy(next.assigned_role, next.assigned_staff_id);
          const nextStatus = busy ? "ready" : "in_progress";
          await pool.query(
            `UPDATE flow_visit_steps
               SET status=$2, started_at = CASE WHEN $2='in_progress' AND started_at IS NULL THEN NOW() ELSE started_at END
             WHERE id=$1`,
            [next.id, nextStatus],
          );
          await pool.query(
            "UPDATE flow_visits SET current_step_id=$2, current_step_order=$3, updated_at=NOW() WHERE id=$1",
            [v.id, next.id, next.step_order],
          );
        } else {
          // Vitals was the last open step → the visit is complete.
          await pool.query(
            `UPDATE flow_visits SET status='completed', actual_completion=COALESCE(actual_completion, NOW()), current_step_id=NULL, updated_at=NOW() WHERE id=$1`,
            [v.id],
          );
        }
      } catch (e) {
        console.error("syncFlowVitalsFromAppointment update failed:", e.message);
      }
    }
  } catch (e) {
    console.error("syncFlowVitalsFromAppointment failed:", e.message);
  }
}

// Near-real-time "vitals taken today" sync for one appointment, independent of
// the 2-3 min full enrichment loop. Fetches the patient's recent visits
// (is_all=1, so TODAY's in-progress visit is included — unlike the copy_previous
// path which returns the PRIOR visit), extracts vitals ONLY from the entry dated
// today (freshness guard — never a carried-forward weight), persists them to
// opd_vitals, and advances the Flow Vitals step. Safe to call repeatedly: it
// no-ops once vitals are found, and syncFlowVitalsFromAppointment skips a Vitals
// step that's already completed.
export async function syncTodayVitalsForVisit({ appointmentId, patientHrId, doctorId, apptDate }) {
  // Scope by our logged-in account id, not the appointment's treating doctor —
  // get_previous_appt_data uses doctor_id as a permission filter, and the
  // treating doctor's id returns a narrower set that omits today's visit.
  const scopeDoctorId = getOrgDoctorId() || doctorId;
  if (!appointmentId || !patientHrId || !scopeDoctorId || !apptDate) return false;
  try {
    const visits = await fetchPatientRecentVisits(patientHrId, scopeDoctorId);
    if (!Array.isArray(visits)) return false;
    // Only trust the entry whose appointment date is TODAY — the freshness gate.
    const todayVisit = visits.find((v) => toISTDate(v.app_date_time) === apptDate);
    if (!todayVisit?.menus) return false;
    const vitals = extractVitalsFromAnswers(todayVisit.menus);
    if (!vitals) return false; // vitals not recorded yet → leave step pending

    const stamped = { ...vitals, _source: "healthray", _prescriptionDate: apptDate };
    await pool.query(
      `UPDATE appointments SET opd_vitals = COALESCE(opd_vitals, '{}'::jsonb) || $2::jsonb, updated_at = NOW() WHERE id = $1`,
      [appointmentId, JSON.stringify(stamped)],
    );
    await syncFlowVitalsFromAppointment(appointmentId, vitals);
    log("Vitals", `appt ${appointmentId}: today's vitals synced from HealthRay (real-time)`);
    return true;
  } catch (e) {
    console.error("syncTodayVitalsForVisit failed:", e.message);
    return false;
  }
}

// Read the appointment's persisted `opd_vitals` column — the authoritative
// "vitals taken today" signal (it captures HealthRay's structured vital_sign
// form answers, stamped with _prescriptionDate) — and propagate it to the Flow
// vitals step. This is the reliable source because:
//   • it survives the rawText-unchanged fast-skip (which returns before syncVitals);
//   • it's freshness-aware (only today's vitals carry _prescriptionDate=apptDate),
//     unlike the `vitals` table which can hold a carry-forward from a prior visit.
export async function syncFlowVitalsFromOpdColumn(appointmentId) {
  if (!appointmentId) return;
  try {
    const row = (
      await pool.query(
        `SELECT opd_vitals, to_char(appointment_date, 'YYYY-MM-DD') AS appt_date
           FROM appointments WHERE id=$1`,
        [appointmentId],
      )
    ).rows[0];
    const ov = row?.opd_vitals;
    if (!ov || typeof ov !== "object") return;
    // Only propagate vitals recorded for this appointment's own date.
    if (ov._prescriptionDate && ov._prescriptionDate !== row.appt_date) return;
    await syncFlowVitalsFromAppointment(appointmentId, ov);
  } catch (e) {
    console.error("syncFlowVitalsFromOpdColumn failed:", e.message);
  }
}

// ── Helper: run async tasks with limited concurrency ────────────────────────
async function runBatch(items, concurrency, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = await Promise.allSettled(items.slice(i, i + concurrency).map(fn));
    results.push(...batch);
  }
  return results;
}

// ── Overlap guard — prevents scheduled syncs from stacking when one run
// takes longer than the 5-minute interval. Date-range backfill (passes
// `prefetched`) bypasses the guard since it owns its own orchestration.
let syncInFlight = false;

// Doctors (HealthRay ids) that had >=1 appointment on a given date in the most
// recent FULL sync. The tight status loop polls only these instead of all ~29
// doctors every tick — a large cut in requests to HealthRay's WAF. A doctor who
// gets a brand-new appointment is picked up by the next full sync (≤3 min) and
// added here, so the lag is bounded. Falls back to "all doctors" when no entry
// exists yet (cold start), so nothing is ever silently dropped.
const doctorsWithApptsByDate = new Map(); // date(YYYY-MM-DD) -> Set(rayDoctorId)
export function getDoctorsWithApptsToday(date) {
  return doctorsWithApptsByDate.get(date) || null;
}

// ── Run sync for a given date ───────────────────────────────────────────────
// Accepts optional pre-fetched doctors to avoid redundant API calls in range sync
export async function runSync(date, prefetched = null, opts = {}) {
  const force = !!opts.force;
  if (!prefetched && !force && syncInFlight) {
    log("Sync", `Skipping ${date} — previous run still in progress`);
    return { date, skippedRun: true };
  }

  // Only the 5-min scheduled call takes the global cron lock. Range-sync calls
  // (which pass `prefetched`) are orchestrated by syncDateRange and share that
  // caller's lock — otherwise a long range backfill would starve itself.
  let releaseLock = null;
  if (!prefetched) {
    releaseLock = await tryAcquireCronLock(`HealthRay Sync ${date}`, CRON_LOCK_KEYS.HEALTHRAY_SYNC);
    if (!releaseLock) return { date, skippedRun: true };
  }

  if (!prefetched) syncInFlight = true;
  const startTime = Date.now();
  log("Sync", `Starting for ${date}...`);

  try {
    await ensureSyncColumns();

    const rayDoctors = prefetched?.rayDoctors || (await fetchDoctors());
    const doctorMap = prefetched?.doctorMap || (await syncDoctors(rayDoctors));
    if (!prefetched) log("Sync", `${doctorMap.size} doctors mapped`);

    let totalCreated = 0,
      totalSkipped = 0,
      totalEnriched = 0,
      totalErrors = 0;

    const activeDoctors = rayDoctors.filter((doc) => !doc.is_deactivated);

    // Fetch all doctors' appointments in parallel
    const apptFetches = await Promise.allSettled(
      activeDoctors.map(async (doc) => {
        const localName = doctorMap.get(doc.id) || doc.doctor_name;
        const appointments = await fetchAppointments(doc.id, date);
        return { docId: doc.id, localName, appointments: appointments || [] };
      }),
    );

    // Record which doctors actually have appointments today so the lighter
    // status loop can skip the empty ones. Only update on a complete pass
    // (no rejected fetches) so a transient failure can't wrongly shrink the set.
    if (apptFetches.every((s) => s.status === "fulfilled")) {
      const withAppts = new Set(
        apptFetches.filter((s) => s.value.appointments.length).map((s) => s.value.docId),
      );
      doctorsWithApptsByDate.set(date, withAppts);
      // Keep the map bounded — only need a few recent dates.
      while (doctorsWithApptsByDate.size > 7) {
        doctorsWithApptsByDate.delete(doctorsWithApptsByDate.keys().next().value);
      }
    }

    // Process each doctor's appointments in batches of 5
    for (const settled of apptFetches) {
      if (settled.status === "rejected") {
        error("Sync", settled.reason?.message);
        continue;
      }
      const { localName, appointments } = settled.value;
      if (!appointments.length) continue;
      log("Sync", `${localName}: ${appointments.length} appointments`);

      // Sequential per-appointment processing with event-loop yields — keeps
      // the DB pool and Node loop free so user-facing requests stay snappy
      // while this background sync drains its work.
      for (const appt of appointments) {
        try {
          const value = await syncAppointment(appt, localName, { force });
          if (value?.skipped) {
            totalSkipped++;
          } else {
            totalCreated++;
            if (value?.enriched) totalEnriched++;
          }
        } catch (e) {
          totalErrors++;
          error("Sync", e?.message);
        }
        await yieldToApp(YIELD_BETWEEN_ITEMS_MS);
      }
    }

    if (
      date === toISTDate(new Date().toISOString()) &&
      apptFetches.every((s) => s.status === "fulfilled")
    ) {
      await recordHealthraySyncOk().catch((e) => error("Sync", `heartbeat: ${e.message}`));
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    log(
      "Sync",
      `Done ${date} in ${elapsed}s — created: ${totalCreated}, enriched: ${totalEnriched}, skipped: ${totalSkipped}, errors: ${totalErrors}`,
    );

    return { date, totalCreated, totalEnriched, totalSkipped, totalErrors };
  } catch (e) {
    error("Sync", `Fatal: ${e.message}`);
    throw e;
  } finally {
    if (!prefetched) syncInFlight = false;
    if (releaseLock) await releaseLock();
  }
}

// ── Date-range backfill ─────────────────────────────────────────────────────
// Runs in the background; caller gets a status object to poll via rangeStatus.
const rangeStatus = { running: false, from: null, to: null, done: 0, total: 0, errors: 0 };

export function getRangeSyncStatus() {
  return { ...rangeStatus };
}

export async function syncDateRange(from, to) {
  if (rangeStatus.running) throw new Error("Range sync already in progress");

  // Build list of dates (inclusive)
  const dates = [];
  const cursor = new Date(from);
  const end = new Date(to);
  while (cursor <= end) {
    dates.push(cursor.toISOString().split("T")[0]);
    cursor.setDate(cursor.getDate() + 1);
  }

  Object.assign(rangeStatus, { running: true, from, to, done: 0, total: dates.length, errors: 0 });
  log("Range", `Starting backfill ${from} → ${to} (${dates.length} days)`);

  // Run async in background — don't await
  (async () => {
    // Fetch doctors once for the entire range — avoids 450 redundant API calls
    const rayDoctors = await fetchDoctors();
    const doctorMap = await syncDoctors(rayDoctors);
    const prefetched = { rayDoctors, doctorMap };
    log("Range", `${doctorMap.size} doctors cached for range`);

    // Process 2 dates concurrently (keeps DB pool + AI calls predictable)
    for (let i = 0; i < dates.length; i += 2) {
      const batch = dates.slice(i, i + 2);
      await Promise.allSettled(
        batch.map(async (date) => {
          try {
            await runSync(date, prefetched);
          } catch (e) {
            error("Range", `${date}: ${e.message}`);
            rangeStatus.errors++;
          }
          rangeStatus.done++;
        }),
      );
    }
    log("Range", `Backfill complete — ${dates.length} days, ${rangeStatus.errors} errors`);
    rangeStatus.running = false;
  })();

  return { started: true, total: dates.length };
}

// ── Daily OPD re-parse: fixes diagnoses + medicines for today's patients ─────
// Re-parses clinical notes for all patients with today's appointments.
// Corrects stale "Absent" diagnoses in JSONB and keeps normalized tables current.
// Runs once per day — does NOT use the fast-path skip.
import pool from "../../config/db.js";

// Per-patient OPD backfill: re-parse the patient's latest clinical notes
// and refresh JSONB + normalised diagnoses / medications tables.
//
// Used by:
//   - runDailyOpdBackfill (24h safety net, today's patients only)
//   - appointmentInsertListener (fires on AFTER INSERT trigger, any source
//     except 'healthray' which already syncs inline in syncAppointment)
//
// Returns { status, apptId? }:
//   - 'no_notes'   no appointment with substantial clinical notes (>20 chars)
//   - 'skipped'    the latest-notes appointment is already flagged opd_backfilled_at
//   - 'parse_failed' Claude returned null
//   - 'parsed'     re-parse + sync succeeded; opd_backfilled_at stamped
export async function backfillPatientOpd(
  patientId,
  { force = false, allowBatch = false, origin = "unknown" } = {},
) {
  if (!patientId) return { status: "no_notes" };

  const { rows } = await pool.query(
    `SELECT id, healthray_id, appointment_date, healthray_clinical_notes, opd_backfilled_at
       FROM appointments
      WHERE patient_id = $1
        AND healthray_clinical_notes IS NOT NULL
        AND LENGTH(healthray_clinical_notes) > 20
      ORDER BY appointment_date DESC NULLS LAST LIMIT 1`,
    [patientId],
  );

  if (!rows[0]) return { status: "no_notes" };
  const appt = rows[0];

  if (!force && appt.opd_backfilled_at) {
    return { status: "skipped", apptId: appt.id };
  }

  const apptDateStr =
    appt.appointment_date instanceof Date
      ? appt.appointment_date.toISOString().slice(0, 10)
      : String(appt.appointment_date).slice(0, 10);

  // Batch path: enqueue the parse and return. The result handler applies it via
  // applyOpdParse (and stamps opd_backfilled_at) when the batch completes (~1h),
  // so we do NOT stamp here — an un-applied appointment stays eligible and is
  // simply re-enqueued (deduped) on the next daily run if the batch failed.
  //
  // Gated on `allowBatch` so only latency-insensitive callers batch: the daily
  // backfill and day-before (source='sheets') imports opt in; same-day walk-in /
  // GHM inserts pass allowBatch=false and parse inline so the call team sees
  // clinical context immediately.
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

// ── Apply a parsed OPD prescription to the DB (shared by inline + batch) ─────
// Writes the appointment JSONB, normalizes diagnoses/medications into their
// tables, and stamps opd_backfilled_at. Extracted from backfillPatientOpd so
// the batch result handler can apply a batched parse the same way the inline
// path does.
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

let dailyBackfillInFlight = false;
export async function runDailyOpdBackfill(dateStr) {
  if (dailyBackfillInFlight) {
    log("Daily Backfill", "Skipping — previous run still in progress");
    return { skippedRun: true };
  }
  // Wait behind the global cron lock so this heavy re-parse never runs while
  // the 5-min sync or lab sync is already working the DB.
  const releaseLock = await tryAcquireCronLock(
    "Daily OPD Backfill",
    CRON_LOCK_KEYS.DAILY_OPD_BACKFILL,
  );
  if (!releaseLock) return { skippedRun: true };
  dailyBackfillInFlight = true;
  const date = dateStr || toISTDate(new Date().toISOString());
  log("Daily Backfill", `Starting OPD re-parse for ${date}...`);
  try {
    const { rows: patients } = await pool.query(
      `SELECT DISTINCT patient_id FROM appointments
     WHERE appointment_date = $1 AND patient_id IS NOT NULL`,
      [date],
    );

    if (!patients.length) {
      log("Daily Backfill", `No patients found for ${date}`);
      return { date, total: 0, done: 0, errors: 0, fixed: 0, skipped: 0 };
    }

    let done = 0,
      errors = 0,
      fixed = 0,
      skipped = 0,
      queued = 0;

    for (const { patient_id } of patients) {
      try {
        const result = await backfillPatientOpd(patient_id, {
          allowBatch: true,
          origin: "daily_backfill",
        });
        if (result.status === "parsed") fixed++;
        else if (result.status === "enqueued") queued++;
        else if (result.status === "skipped") skipped++;
        else if (result.status === "parse_failed") errors++;
      } catch (e) {
        error("Daily Backfill", `Patient ${patient_id}: ${e.message}`);
        errors++;
      }
      done++;
      // Small delay to avoid connection pressure during long backfill runs
      await new Promise((r) => setTimeout(r, 200));
    }

    log(
      "Daily Backfill",
      `Done ${date} — ${done} patients, ${fixed} re-parsed, ${queued} queued (batch), ${skipped} skipped (already backfilled), ${errors} errors`,
    );
    return { date, total: patients.length, done, fixed, queued, skipped, errors };
  } finally {
    dailyBackfillInFlight = false;
    await releaseLock();
  }
}

// ── Stuck-status recovery ──────────────────────────────────────────────────
// Finds appointments within the last `windowDays` whose HealthRay enrichment
// is complete (diagnoses + medications present) but status was never promoted
// to 'seen' — typically because the doctor never clicked "Checkout" in
// HealthRay, so mapStatus() kept returning in-progress/scheduled.
// Calls markAppointmentAsSeen() to create the consultation and fix status.
let stuckRecoveryInFlight = false;
export async function runStuckStatusRecovery(windowDays) {
  if (stuckRecoveryInFlight) {
    log("Stuck Recovery", "Skipping — previous run still in progress");
    return { skippedRun: true };
  }
  const releaseLock = await tryAcquireCronLock(
    "Stuck Status Recovery",
    CRON_LOCK_KEYS.STUCK_STATUS_RECOVERY,
  );
  if (!releaseLock) return { skippedRun: true };
  stuckRecoveryInFlight = true;
  const days = Number.isFinite(+windowDays)
    ? Math.max(1, +windowDays)
    : Math.max(1, +(process.env.STUCK_STATUS_WINDOW_DAYS || 5));

  log("Stuck Recovery", `Scanning last ${days} days for enriched-but-unseen appointments...`);
  try {
    // Only recover appointments that also have a printable prescription PDF
    // (storage_path or file_url present) linked via notes → matches the gate
    // used in the live sync path.
    const { rows } = await pool.query(
      `SELECT a.id, a.file_no
       FROM appointments a
      WHERE a.status NOT IN ('seen', 'completed', 'cancelled', 'no_show')
        AND a.appointment_date >= (CURRENT_DATE - ($1 || ' days')::interval)
        AND jsonb_array_length(COALESCE(a.healthray_diagnoses,'[]'::jsonb))  > 0
        AND jsonb_array_length(COALESCE(a.healthray_medications,'[]'::jsonb)) > 0
        AND EXISTS (
          SELECT 1 FROM documents d
           WHERE d.patient_id = a.patient_id
             AND d.source = 'healthray'
             AND d.doc_type = 'prescription'
             AND d.notes LIKE '%healthray_appt:' || a.healthray_id || '%'
             AND (d.storage_path IS NOT NULL OR d.file_url IS NOT NULL)
        )
      ORDER BY a.appointment_date DESC NULLS LAST`,
      [String(days)],
    );

    if (!rows.length) {
      log("Stuck Recovery", "No stuck appointments found");
      return { windowDays: days, total: 0, fixed: 0, errors: 0 };
    }

    log("Stuck Recovery", `Found ${rows.length} stuck appointments`);

    let fixed = 0;
    let errors = 0;
    for (const r of rows) {
      try {
        const result = await markAppointmentAsSeen(r.id);
        if (result) fixed++;
      } catch (e) {
        errors++;
        error("Stuck Recovery", `id=${r.id} (${r.file_no}): ${e.message}`);
      }
      await new Promise((res) => setTimeout(res, 100));
    }

    log("Stuck Recovery", `Done — ${fixed} fixed, ${errors} errors (window=${days}d)`);
    return { windowDays: days, total: rows.length, fixed, errors };
  } finally {
    stuckRecoveryInFlight = false;
    await releaseLock();
  }
}

// ── Missing-medications recovery ──────────────────────────────────────────
// Detects patients with an upcoming appointment whose latest HealthRay
// prescription has medications in the appointments JSONB but zero active rows
// in the medications table tagged to that healthray_id. Replays the same
// chronological resync the manual fix script uses.
let missingMedsRecoveryInFlight = false;
export async function runMissingMedsRecovery() {
  if (missingMedsRecoveryInFlight) {
    log("Missing Meds Recovery", "Skipping — previous run still in progress");
    return { skippedRun: true };
  }
  const releaseLock = await tryAcquireCronLock(
    "Missing Meds Recovery",
    CRON_LOCK_KEYS.MISSING_MEDS_RECOVERY,
  );
  if (!releaseLock) return { skippedRun: true };
  missingMedsRecoveryInFlight = true;

  try {
    // For each patient with a future appointment, find the LATEST appointment
    // that has a note or medications. If its medications are not parsed yet,
    // leave the patient alone; otherwise check whether any active medications
    // row is tagged to that healthray_id. If not, the patient needs a
    // chronological resync of all their healthray prescriptions.
    const { rows: affected } = await pool.query(`
      WITH future_pts AS (
        SELECT DISTINCT patient_id FROM appointments WHERE appointment_date >= CURRENT_DATE
      ),
      latest_rx AS (
        SELECT DISTINCT ON (a.patient_id)
               a.patient_id, a.healthray_id,
               jsonb_array_length(COALESCE(a.healthray_medications,'[]'::jsonb)) AS meds
        FROM appointments a
        WHERE a.healthray_id IS NOT NULL
          AND (jsonb_array_length(COALESCE(a.healthray_medications,'[]'::jsonb)) > 0
               OR LENGTH(COALESCE(a.healthray_clinical_notes, '')) > 20)
          AND a.patient_id IN (SELECT patient_id FROM future_pts)
        ORDER BY a.patient_id, a.appointment_date DESC NULLS LAST, a.id DESC
      ),
      tagged AS (
        SELECT m.patient_id, SUBSTRING(m.notes FROM 'healthray:([0-9]+)') AS hr_id
        FROM medications m
        WHERE m.source = 'healthray'
          AND m.is_active = true
          AND m.notes LIKE 'healthray:%'
      )
      SELECT DISTINCT l.patient_id
      FROM latest_rx l
      WHERE l.meds > 0
        AND NOT EXISTS (
        SELECT 1 FROM tagged t
        WHERE t.patient_id = l.patient_id AND t.hr_id = l.healthray_id::text
      );
    `);

    if (!affected.length) {
      log("Missing Meds Recovery", "No patients with missing meds");
      return { total: 0, fixed: 0, errors: 0 };
    }

    log("Missing Meds Recovery", `Found ${affected.length} patients to resync`);

    let fixed = 0;
    let errors = 0;
    for (const { patient_id } of affected) {
      try {
        const { rows: appts } = await pool.query(
          `SELECT healthray_id, appointment_date, healthray_medications
           FROM appointments
           WHERE patient_id = $1
             AND healthray_id IS NOT NULL
             AND jsonb_array_length(COALESCE(healthray_medications,'[]'::jsonb)) > 0
           ORDER BY appointment_date ASC, id ASC`,
          [patient_id],
        );
        for (const a of appts) {
          await syncMedications(
            patient_id,
            a.healthray_id,
            a.appointment_date,
            a.healthray_medications,
          );
          await stopStaleHealthrayMeds(
            patient_id,
            a.healthray_id,
            a.appointment_date,
            a.healthray_medications,
          );
        }
        fixed++;
      } catch (e) {
        errors++;
        error("Missing Meds Recovery", `patient_id=${patient_id}: ${e.message}`);
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    log("Missing Meds Recovery", `Done — ${fixed} fixed, ${errors} errors`);
    return { total: affected.length, fixed, errors };
  } finally {
    missingMedsRecoveryInFlight = false;
    await releaseLock();
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

export function syncWalkingAppointmentsByDate(date) {
  return runSync(date);
}

export function syncWalkingAppointments() {
  return runSync(toISTDate(new Date().toISOString()));
}

export const syncTodayWalkingAppointments = syncWalkingAppointments;

export async function forceResyncAppointment(date, healthrayId) {
  await ensureSyncColumns();
  const rayDoctors = await fetchDoctors();
  const doctorMap = await syncDoctors(rayDoctors);
  for (const doc of rayDoctors.filter((d) => !d.is_deactivated)) {
    const appointments = (await fetchAppointments(doc.id, date)) || [];
    const appt = appointments.find((a) => String(a.id) === String(healthrayId));
    if (appt) {
      return syncAppointment(appt, doctorMap.get(doc.id) || doc.doctor_name, { force: true });
    }
  }
  return null;
}

// Hard resync — bypasses fast-path skip so every appointment is re-fetched +
// re-enriched + status-updated from HealthRay. Triggered by the OPD UI.
export function forceResyncDate(date) {
  return runSync(date, null, { force: true });
}

// ── Lightweight status-only sync ────────────────────────────────────────────
// Pulls the appointment list for a date from HealthRay and writes ONLY the
// mapped status back to local appointments. Skips clinical-text fetch / AI
// parse / lab sync — much cheaper than runSync — so it's safe to run on a
// ~10s loop. When status flips to `completed` we also kick a documents fetch
// so the prescription PDF lands in the same tick (and the row promotes to
// `seen` once the PDF is on disk).
let statusSyncInFlight = false;
export async function syncAppointmentStatuses(date) {
  if (statusSyncInFlight) return { date, skippedRun: true };
  statusSyncInFlight = true;
  const startTime = Date.now();
  try {
    const rayDoctors = await fetchDoctors();
    const activeDoctors = rayDoctors.filter((doc) => !doc.is_deactivated);
    // Poll only doctors the last full sync saw with appointments today; fall
    // back to all of them until that set is populated (cold start). Cuts the
    // per-tick request count from ~29 to just the doctors actually in clinic.
    const known = getDoctorsWithApptsToday(date);
    const scanDoctors =
      known && known.size ? activeDoctors.filter((doc) => known.has(doc.id)) : activeDoctors;
    const apptFetches = await Promise.allSettled(
      scanDoctors.map((doc) => fetchAppointments(doc.id, date)),
    );

    // Bound the real-time vitals pull: only patients whose Flow journey is still
    // waiting on the Vitals step (a handful at a time). For each, we fetch
    // today's vitals below; everyone else is skipped, so this adds at most a few
    // extra HealthRay calls per tick.
    const pendingVitals = new Set(
      (
        await pool
          .query(
            `SELECT a.healthray_id
               FROM flow_visit_steps s
               JOIN flow_visits fv ON fv.id = s.visit_id
               JOIN appointments a ON a.id = fv.appointment_id
              WHERE fv.status = 'in_progress' AND fv.visit_date = CURRENT_DATE
                AND (s.step_catalog_id = 'vitals' OR s.assigned_role = 'vitals_associate')
                AND s.status NOT IN ('completed', 'skipped')
                AND a.healthray_id IS NOT NULL`,
          )
          .catch(() => ({ rows: [] }))
      ).rows.map((r) => String(r.healthray_id)),
    );

    let scanned = 0;
    let updated = 0;
    let rxFetched = 0;
    let vitalsSynced = 0;
    const notInScribe = [];
    for (const settled of apptFetches) {
      if (settled.status === "rejected") continue;
      const appts = settled.value || [];
      for (const appt of appts) {
        scanned++;
        const healthrayId = String(appt.id);
        const apptDate = toISTDate(appt.app_date_time);
        const fileNo = appt.patient_case_id || null;
        const newStatus = mapStatus(appt.status);
        if (!newStatus) continue;
        const existing = await findAppointment(healthrayId, fileNo, apptDate);
        if (!existing) {
          if (apptDate === date && !["cancelled", "no_show"].includes(newStatus)) {
            notInScribe.push({
              healthrayId,
              fileNo,
              name: appt.patient_name || null,
              doctor: appt.doctor_name || null,
              slotAt: appt.app_date_time || null,
              status: newStatus,
            });
          }
          continue;
        }

        // Persist HealthRay billing flags (already in this payload — no extra
        // call) so the OPD/Flow screens can show Paid/Due without hitting
        // HealthRay per view. Only writes when the value actually changed.
        {
          const billPaid = appt.is_bill_paid ?? null; // "Paid" / "Due" / null
          const billCreated =
            appt.is_bill_created === 1 ||
            appt.is_bill_created === true ||
            appt.is_bill_created === "1"
              ? true
              : appt.is_bill_created === 0 || appt.is_bill_created === false
                ? false
                : null;
          // HealthRay patient id — needed to pull billing transactions
          // (get_transactions is keyed by patient_id, which scribe otherwise
          // doesn't store). Comes free in this payload.
          const hrPatientId = healthrayPatientIdOf(appt);
          if (billPaid != null || billCreated != null || hrPatientId != null) {
            await pool.query(
              `UPDATE appointments
                  SET bill_paid=$2::text, bill_created=$3::boolean,
                      healthray_patient_id=COALESCE($4::text, healthray_patient_id), updated_at=NOW()
                WHERE id=$1 AND (bill_paid IS DISTINCT FROM $2::text
                                 OR bill_created IS DISTINCT FROM $3::boolean
                                 OR ($4::text IS NOT NULL AND healthray_patient_id IS DISTINCT FROM $4::text))`,
              [existing.id, billPaid, billCreated, hrPatientId],
            );
          }
        }

        // Real-time Vitals: if this patient's journey is still waiting on the
        // Vitals step, pull today's vitals now and advance the step (~30-45s
        // latency instead of the 2-3 min full sync). Freshness-guarded inside.
        if (pendingVitals.has(healthrayId)) {
          const patientHrId = appt.patient?.id || appt.self_user_id;
          if (patientHrId) {
            const ok = await syncTodayVitalsForVisit({
              appointmentId: existing.id,
              patientHrId,
              doctorId: appt.doctor_id,
              apptDate,
            });
            if (ok) vitalsSynced++;
          }
        }

        if (newStatus === "completed" && existing.patient_id) {
          // First make sure the Rx PDF is present locally — pull it now if
          // HealthRay has it but we don't, so we don't have to wait for the
          // 5-min full sync to discover the prescription.
          let hasRxPdf = await hasReceivedPrescriptionPdf(healthrayId, existing.patient_id);
          if (!hasRxPdf && docsDue(healthrayId, newStatus, existing.status)) {
            await syncAppointmentDocs(healthrayId, existing.patient_id, apptDate);
            markDocsFetched(healthrayId);
            rxFetched++;
            hasRxPdf = await hasReceivedPrescriptionPdf(healthrayId, existing.patient_id);
          }
          if (hasRxPdf) {
            if (existing.status !== "seen" && existing.status !== "completed") {
              await markAppointmentAsSeen(existing.id, "completed");
              updated++;
            }
            continue;
          }
          // PDF still not here — keep the row at in_visit so the UI shows
          // "checkout pending PDF" rather than prematurely flipping to seen.
          if (existing.status !== "in_visit") {
            await pool.query(
              `UPDATE appointments SET status = 'in_visit', updated_at = NOW() WHERE id = $1`,
              [existing.id],
            );
            updated++;
          }
          continue;
        }

        if (existing.status === newStatus) continue;
        if (await applySyncedStatus(existing.id, newStatus)) updated++;
      }
    }

    if (
      date === toISTDate(new Date().toISOString()) &&
      apptFetches.every((s) => s.status === "fulfilled")
    ) {
      await recordHealthrayNotInScribe(date, notInScribe).catch((e) =>
        error("Status Sync", `not-in-scribe list: ${e.message}`),
      );
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    log(
      "Status Sync",
      `${date} in ${elapsed}s — scanned ${scanned}, updated ${updated}, rx-fetched ${rxFetched}, vitals-synced ${vitalsSynced}`,
    );
    return { date, scanned, updated, rxFetched, vitalsSynced };
  } catch (e) {
    error("Status Sync", `Fatal: ${e.message}`);
    throw e;
  } finally {
    statusSyncInFlight = false;
  }
}
