import pool from "../../config/db.js";
import { consultKey, currentSide } from "./consultScope.js";
import { consultsOf } from "./visitConsults.js";
import { savePrescriptionForVisit, buildVisitPayloadFromDb } from "../prescriptionAutoSave.js";
import { generatePrescriptionPdf } from "../prescriptionHtmlPdf.js";
import {
  RX_NOTES_WAIT_COLUMNS,
  RX_NOTES_WAIT_JOIN,
  healthrayFallback,
} from "../healthray/notesRead.js";
import { applyDraftMedicines } from "./draftRxMeds.js";
import { PLAN_CHANGED_SINCE_RX_SQL } from "./rxFreshness.js";

const rxForVisitSql = ({ only }) => `
  SELECT v.id AS visit_id, v.visit_date::text AS visit_date, v.current_status,
         v.appointment_id, v.editing_by,
         p.id AS patient_id, p.name, p.file_no,
         cons.id AS consultation_id,
         d.id AS document_id, d.file_url, d.file_name, d.source AS doc_source,
         d.created_at AS rendered_at,
         meds.last_change,
         ${PLAN_CHANGED_SINCE_RX_SQL("v", "d", only)} AS plan_changed,
         ${RX_NOTES_WAIT_COLUMNS("d.source")}
    FROM giniflow_visits v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN LATERAL (
      SELECT id FROM consultations c
       WHERE c.patient_id = v.patient_id AND c.visit_date = v.visit_date
         AND ($2::int IS NULL OR c.id = $2)
       ORDER BY id DESC LIMIT 1
    ) cons ON TRUE
    LEFT JOIN LATERAL (
      SELECT id, file_url, storage_path, file_name, source, created_at, extracted_data
        FROM documents dd
       WHERE dd.patient_id = v.patient_id
         AND dd.doc_type = 'prescription'
         AND (dd.file_url IS NOT NULL OR dd.storage_path IS NOT NULL)
         AND dd.consultation_id IS NOT DISTINCT FROM cons.id
       ORDER BY dd.id DESC LIMIT 1
    ) d ON TRUE
    LEFT JOIN LATERAL (
      SELECT max(m.updated_at) AS last_change
        FROM medications m
       WHERE m.consultation_id = cons.id
    ) meds ON TRUE
    ${RX_NOTES_WAIT_JOIN("v")}
   WHERE v.id = $1`;

const NO_CONSULTATION = 0;

async function ownConsult(visitId, db) {
  const key = await consultKey(db, visitId);
  return { key, consult: (await consultsOf(db, visitId))?.[key.side] ?? null };
}

const ownConsultationId = (consult) =>
  consult ? (consult.consultation_id ?? NO_CONSULTATION) : null;

async function medicinesSavedAt(consultId, db) {
  const { rows } = await db.query(
    `SELECT max(created_at) AS at FROM giniflow_consult_rx_items WHERE consult_id = $1`,
    [consultId],
  );
  return rows[0].at;
}

export async function assertDoctorChosen(visitId, db) {
  if (currentSide()) return;
  const pair = await consultsOf(db, visitId);
  if (!pair) return;
  throw Object.assign(
    new Error("Two doctors prescribed for this patient — choose whose prescription to open"),
    {
      status: 409,
      reason: "choose_doctor",
      doctors: ["chief", "sd"].map((side) => ({ side, doctorName: pair[side].doctor_name })),
    },
  );
}

const isStale = (r) =>
  r.doc_source === "visit" &&
  (!!r.plan_changed ||
    (!!r.last_change && !!r.rendered_at && new Date(r.last_change) > new Date(r.rendered_at)));

export function printStateOf(r) {
  const rxDraft = !r.consultation_id || r.editing_by != null;
  const rxStale = !rxDraft && isStale(r);
  return {
    consultationId: r.consultation_id,
    documentId: r.document_id,
    rxDraft,
    rxStale,
    rxFromHealthray: r.doc_source === "healthray",
    canPrint: rxDraft || (!!r.document_id && !rxStale),
  };
}

export async function rxForVisit(visitId, db) {
  const { key, consult } = await ownConsult(visitId, db);
  const { rows } = await db.query(rxForVisitSql(key), [visitId, ownConsultationId(consult)]);
  if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
  return {
    ...rows[0],
    key,
    consult,
    ...(consult && {
      appointment_id: consult.appointment_id ?? rows[0].appointment_id,
      editing_by: consult.editing_by,
      last_change: await medicinesSavedAt(consult.id, db),
    }),
  };
}

export async function getPrintableRx(visitId, db = pool) {
  const r = await rxForVisit(visitId, db);
  const fallback = r.consult ? null : healthrayFallback(r);
  if (fallback) return fallback;

  if (!r.consultation_id || r.editing_by != null) return { ...r, draft: true };
  if (!r.document_id) {
    throw Object.assign(new Error("The prescription is still being prepared"), {
      status: 409,
      reason: "not_ready",
    });
  }
  if (isStale(r)) {
    throw Object.assign(new Error("The prescription changed after this copy was made"), {
      status: 409,
      reason: "stale",
      renderedAt: new Date(r.rendered_at).toISOString(),
      changedAt: r.last_change ? new Date(r.last_change).toISOString() : null,
    });
  }

  return r;
}

const rxFileName = (r, suffix = "") =>
  `Rx_${String(r.name || "patient").replace(/[^a-zA-Z0-9._-]/g, "_")}_${r.file_no || r.patient_id}${suffix}.pdf`;

async function buildDraftRxFile(r, db) {
  const [payload, { rows: items }] = await Promise.all([
    buildVisitPayloadFromDb(r.patient_id, {
      appointmentId: r.appointment_id,
      visitId: r.visit_id,
    }),
    db.query(
      `SELECT * FROM giniflow_rx_items
        WHERE visit_id = $1${r.key.only()} ORDER BY sort_order, created_at`,
      [r.visit_id],
    ),
  ]);
  if (!payload) {
    throw Object.assign(new Error("Could not build the draft prescription"), { status: 500 });
  }
  const pdf = await generatePrescriptionPdf({
    ...payload,
    activeMeds: applyDraftMedicines(payload.activeMeds, items),
    consultations: [{ visit_date: r.visit_date, con_data: {} }, ...(payload.consultations || [])],
    provisional: true,
  });
  return {
    bytes: Buffer.from(pdf),
    contentType: "application/pdf",
    fileName: rxFileName(r, "_DRAFT"),
    draft: true,
  };
}

export async function previewRxFile(visitId, db = pool) {
  return buildDraftRxFile(await rxForVisit(visitId, db), db);
}

export async function fetchRxFile(visitId, db = pool) {
  await assertDoctorChosen(visitId, db);
  const r = await getPrintableRx(visitId, db);
  if (r.draft) return buildDraftRxFile(r, db);

  const { resolveDocumentUrl } = await import("../../routes/documents.js");
  const resolved = await resolveDocumentUrl(r.document_id);
  if (resolved?.error) {
    throw Object.assign(new Error(resolved.error), { status: resolved.status || 502 });
  }

  const fileName = rxFileName(r, r.doc_source === "healthray" ? "_HealthRay" : "");

  if (resolved.buffer) {
    return {
      bytes: resolved.buffer,
      contentType: resolved.mimeType || "application/pdf",
      fileName,
    };
  }

  const resp = await fetch(resolved.url);
  if (!resp.ok) {
    throw Object.assign(new Error("The stored prescription could not be read"), {
      status: resp.status === 404 ? 404 : 502,
    });
  }
  return {
    bytes: Buffer.from(await resp.arrayBuffer()),
    contentType: resp.headers.get("content-type") || resolved.mimeType || "application/pdf",
    fileName,
  };
}

export async function regenerateRx(visitId, db = pool) {
  await assertDoctorChosen(visitId, db);
  const { consult } = await ownConsult(visitId, db);
  const { rows } = await db.query(
    `SELECT v.patient_id, v.appointment_id, cons.id AS consultation_id
       FROM giniflow_visits v
       LEFT JOIN LATERAL (
         SELECT id FROM consultations c
          WHERE c.patient_id = v.patient_id AND c.visit_date = v.visit_date
            AND ($2::int IS NULL OR c.id = $2)
          ORDER BY id DESC LIMIT 1
       ) cons ON TRUE
      WHERE v.id = $1`,
    [visitId, ownConsultationId(consult)],
  );
  if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
  const {
    patient_id: pid,
    appointment_id: visitAppointmentId,
    consultation_id: consultationId,
  } = rows[0];
  const appointmentId = consult?.appointment_id ?? visitAppointmentId;

  if (!consultationId) {
    throw Object.assign(new Error("This visit has no consultation to re-issue from"), {
      status: 409,
      reason: "not_finalized",
    });
  }

  const existing = await db.query(
    `SELECT source FROM documents
      WHERE consultation_id = $1 AND doc_type = 'prescription'
        AND (file_url IS NOT NULL OR storage_path IS NOT NULL)
      ORDER BY id DESC LIMIT 1`,
    [consultationId],
  );
  if (existing.rows[0]?.source === "healthray") {
    throw Object.assign(
      new Error("This prescription came from HealthRay — it cannot be re-issued here"),
      {
        status: 409,
        reason: "healthray_rx",
      },
    );
  }

  const payload = await buildVisitPayloadFromDb(pid, { appointmentId, visitId });
  if (!payload) {
    throw Object.assign(new Error("Could not rebuild the prescription"), { status: 500 });
  }

  const saved = await savePrescriptionForVisit(pid, payload, {
    source: "visit",
    appointmentId,
    visitId,
    consultationId,
    clientInitiated: true,
    overwrite: true,
  });

  return {
    ok: true,
    documentId: saved?.document?.id ?? null,
    fileName: saved?.file_name ?? null,
  };
}
