// One visit's prescription for the patient app, rendered in today's format by
// the same generator the chart prints old visits with. Nothing is saved.
//
// A patient must never see a prescription the doctor has not issued, so a visit
// qualifies only once an issued prescription document is on file for that day
// and nobody on the floor has the consult open for editing.
import pool from "../../config/db.js";
import { httpError } from "../billing/transaction.js";
import { createRateLimiter } from "../cron/lowPriority.js";
import { ISSUED_RX_SOURCES, RX_DAY } from "../giniflow/pastPrescriptions.js";
import { withAppointmentRxContext } from "../prescriptionAutoSave.js";
import { prescriptionLayoutChangedAt } from "../prescriptionFooter.js";
import { generatePrescriptionPdf } from "../prescriptionHtmlPdf.js";
import { visitNotePrescription } from "../visit/visitNotes.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CACHE_MS = 5 * 60 * 1000;
const CACHE_MAX = 30;

// Each render is a Chromium page in the API process; patients re-opening the
// same file must not queue behind each other or crowd out the floor's printing.
const renderGate = createRateLimiter({ ratePerSec: 2, maxConcurrent: 2 });
const cache = new Map();

const ISSUED_SQL = `
  SELECT d.id AS document_id, d.file_name,
         (SELECT a.id FROM appointments a
           WHERE a.patient_id = d.patient_id AND a.appointment_date = $2::date
             AND COALESCE(a.status, '') NOT IN ('cancelled', 'no_show')
             AND btrim(COALESCE(a.doctor_name, '')) <> 'Dr. Hospital Admin'
           ORDER BY (a.status IN ('completed', 'seen')) DESC, a.id DESC
           LIMIT 1) AS appointment_id,
         EXISTS (SELECT 1 FROM giniflow_visits v
                  WHERE v.patient_id = d.patient_id AND v.visit_date = $2::date
                    AND v.editing_by IS NOT NULL) AS editing
    FROM documents d
   WHERE d.patient_id = $1
     AND d.doc_type = 'prescription'
     AND d.source = ANY($3)
     AND (d.file_url IS NOT NULL OR d.storage_path IS NOT NULL)
     AND ${RX_DAY} = $2::date
   ORDER BY array_position($3, d.source::text), d.id DESC
   LIMIT 1`;

const isDay = (day) => {
  if (!DAY.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
};

export async function issuedPrescription(patientId, day, db = pool) {
  if (!isDay(day)) throw httpError(400, "Choose a valid visit date");
  const { rows } = await db.query(ISSUED_SQL, [patientId, day, ISSUED_RX_SOURCES]);
  if (!rows.length) throw httpError(404, "No prescription was found for this visit");
  if (rows[0].editing) throw httpError(409, "Your doctor is updating this prescription");
  return rows[0];
}

// Old visits carry flags read from the notes by AI. Those mark a whole repeat
// list as "new" and give "-" for an unknown year, so neither is shown to a patient.
export function forPatient(payload) {
  const meds = payload.activeMeds || [];
  const newUnreliable = meds.length > 1 && meds.every((m) => m.is_new);
  return {
    ...payload,
    activeMeds: newUnreliable ? meds.map((m) => ({ ...m, is_new: false })) : meds,
    activeDx: (payload.activeDx || []).map((dx) => ({
      ...dx,
      since_year: /\d/.test(String(dx.since_year ?? "")) ? dx.since_year : null,
    })),
  };
}

async function renderPdf(patientId, appointmentId) {
  const payload = await visitNotePrescription(patientId, appointmentId);
  if (!payload.activeMeds?.length) return null;
  const data = await withAppointmentRxContext(patientId, appointmentId, forPatient(payload));
  const release = await renderGate.acquire();
  try {
    return Buffer.from(await generatePrescriptionPdf(data));
  } finally {
    release();
  }
}

async function storedFile(documentId) {
  const { resolveDocumentUrl } = await import("../../routes/documents.js");
  const file = await resolveDocumentUrl(documentId);
  if (file.error) throw httpError(file.status || 404, file.error);
  if (file.buffer) return { bytes: file.buffer, contentType: file.mimeType || "application/pdf" };
  const resp = await fetch(file.url);
  if (!resp.ok) throw httpError(404, "The prescription could not be read");
  return {
    bytes: Buffer.from(await resp.arrayBuffer()),
    contentType: resp.headers.get("content-type") || file.mimeType || "application/pdf",
  };
}

// A visit whose medicines never reached Scribe would print an empty
// prescription; the copy the doctor issued is the truth there.
async function buildFile(patientId, issued) {
  if (issued.appointment_id) {
    try {
      const bytes = await renderPdf(patientId, issued.appointment_id);
      if (bytes) return { bytes, contentType: "application/pdf" };
    } catch (e) {
      console.error("[patient prescription] render failed, using the stored copy:", e.message);
    }
  }
  return storedFile(issued.document_id);
}

export async function prescriptionFile(patientId, day) {
  const [issued, layoutChangedAt] = await Promise.all([
    issuedPrescription(patientId, day),
    prescriptionLayoutChangedAt(),
  ]);
  const key = `${patientId}:${day}:${issued.document_id}:${layoutChangedAt?.getTime() ?? 0}`;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.file;
  cache.delete(key);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  const file = buildFile(patientId, issued);
  cache.set(key, { file, until: Date.now() + CACHE_MS });
  file.catch(() => cache.delete(key));
  return file;
}
