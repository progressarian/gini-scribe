import pool from "../../config/db.js";
import { handleError } from "../../utils/errorHandler.js";
import { CAPABILITIES as CAP, hasCapability } from "../../../shared/permissions.js";
import { IST_TODAY } from "./statusEngine.js";
import { consultsReady } from "./visitConsults.js";
import { chartForConsult } from "./consultMedicines.js";

const REFUSED = {
  error:
    "This belongs to the other doctor seeing this patient — open the patient at your own station",
  code: "other_doctor_consult",
};

const asSet = (rows, field) =>
  new Set(rows.map((r) => r[field]).filter((v) => v != null && v !== ""));

export async function hiddenFromDoctor(db, patientId, doctorId) {
  if (!patientId || !doctorId || !(await consultsReady(db))) return null;
  const { rows } = await db.query(
    `SELECT own.id AS own_consult_id, own.consultation_id AS own_consultation_id,
            oa.healthray_id::text AS own_healthray_id,
            other.consultation_id, other.appointment_id, a.healthray_id::text AS healthray_id,
            v.visit_date::text AS visit_date, v.visit_date = ${IST_TODAY} AS is_today
       FROM giniflow_visit_consults own
       JOIN giniflow_visit_consults other ON other.visit_id = own.visit_id AND other.id <> own.id
       JOIN giniflow_visits v ON v.id = own.visit_id
       LEFT JOIN appointments oa ON oa.id = own.appointment_id
       LEFT JOIN appointments a ON a.id = other.appointment_id
      WHERE v.patient_id = $1 AND own.doctor_id = $2`,
    [patientId, doctorId],
  );
  if (!rows.length) return null;
  return {
    consultationIds: asSet(rows, "consultation_id"),
    appointmentIds: asSet(rows, "appointment_id"),
    healthrayIds: asSet(rows, "healthray_id"),
    ownConsultationIds: asSet(rows, "own_consultation_id"),
    ownHealthrayIds: asSet(rows, "own_healthray_id"),
    days: asSet(rows, "visit_date"),
    today: rows.find((r) => r.is_today) ?? null,
  };
}

export const healthrayIdOf = (doc) => String(doc.notes || "").match(/healthray_appt:(\d+)/)?.[1];

export function isHiddenDocument(doc, hidden) {
  if (!hidden || doc.doc_type !== "prescription") return false;
  const healthrayId = healthrayIdOf(doc);
  if (hidden.consultationIds.has(doc.consultation_id)) return true;
  if (healthrayId && hidden.healthrayIds.has(healthrayId)) return true;
  if (hidden.ownConsultationIds.has(doc.consultation_id)) return false;
  if (healthrayId && hidden.ownHealthrayIds.has(healthrayId)) return false;
  return hidden.days.has(String(doc.doc_date || "").slice(0, 10));
}

export const withoutHidden = (documents, hidden) =>
  documents
    .filter((doc) => !isHiddenDocument(doc, hidden))
    .map(({ notes: _notes, source: _source, consultation_id: _consultation, ...doc }) => doc);

const isHiddenVisit = (visit, hidden) =>
  visit.source_type === "appointment"
    ? hidden.appointmentIds.has(visit.id)
    : hidden.consultationIds.has(visit.id);

export async function hideOtherConsult(body, hidden, db = pool) {
  const shown = { ...body };
  if (Array.isArray(body.documents))
    shown.documents = body.documents.filter((doc) => !isHiddenDocument(doc, hidden));
  if (Array.isArray(body.consultations))
    shown.consultations = body.consultations.filter((visit) => !isHiddenVisit(visit, hidden));
  if (!hidden.today) return shown;
  for (const field of ["activeMeds", "medications"]) {
    if (Array.isArray(body[field]))
      shown[field] = await chartForConsult(db, hidden.today.own_consult_id, body[field]);
  }
  if (Array.isArray(body.stoppedMeds))
    shown.stoppedMeds = body.stoppedMeds.filter(
      (m) => String(m.stopped_date || "").slice(0, 10) < hidden.today.visit_date,
    );
  for (const field of ["appt_plan", "appt_doctor_note"]) {
    if (field in body) shown[field] = null;
  }
  return shown;
}

const dayOf = (value) => String(value || "").slice(0, 10);

const isHiddenOutcome = (visit, hidden) =>
  hidden.days.has(dayOf(visit.visit_date)) &&
  (hidden.consultationIds.has(visit.id) || hidden.appointmentIds.has(visit.id));

async function ownMedTimeline(timeline, { own_consult_id: consultId, visit_date: today }, db) {
  const active = await chartForConsult(
    db,
    consultId,
    timeline.filter((m) => m.is_active),
  );
  return [
    ...timeline.filter((m) => !m.is_active && dayOf(m.stopped_date) < today),
    ...active.map((m) => ({ ...m, visit_date: m.visit_date ?? m.started_date ?? today })),
  ];
}

export async function hideOtherOutcomes(body, hidden, db = pool) {
  return {
    ...body,
    visits: body.visits.filter((visit) => !isHiddenOutcome(visit, hidden)),
    med_timeline: hidden.today
      ? await ownMedTimeline(body.med_timeline, hidden.today, db)
      : body.med_timeline,
  };
}

const hideOtherDocuments = async (documents, hidden) =>
  documents.filter((doc) => !isHiddenDocument(doc, hidden));

const hideOtherMedicines = async (medicines, hidden) =>
  hidden.today ? chartForConsult(pool, hidden.today.own_consult_id, medicines) : medicines;

export const viewerDoctorId = (req) => req.assistedDoctor?.id ?? req.doctor?.doctor_id ?? null;

export const hiddenFromViewer = (req, patientId) =>
  hasCapability(req.doctor?.role, CAP.ADMIN)
    ? null
    : hiddenFromDoctor(pool, patientId, viewerDoctorId(req));

const numericId = (value) => (/^\d+$/.test(value || "") ? Number(value) : null);

const privateBody = (hide) => (param) => async (req, res, next) => {
  try {
    const hidden = await hiddenFromViewer(req, numericId(req.params[param]));
    if (!hidden) return next();
    const send = res.json.bind(res);
    res.json = (body) => {
      res.json = send;
      if (res.statusCode >= 400) return send(body);
      hide(body, hidden)
        .then(send)
        .catch((e) => handleError(res, e, "Patient chart"));
      return res;
    };
    next();
  } catch (e) {
    handleError(res, e, "Patient chart");
  }
};

export const privateChart = privateBody((body, hidden) => hideOtherConsult(body, hidden));
export const privateOutcomes = privateBody((body, hidden) => hideOtherOutcomes(body, hidden));
export const privateDocumentList = privateBody(hideOtherDocuments);
export const privateMedicineList = privateBody(hideOtherMedicines);

const privateRow = (sql, isHidden) => async (req, res, next) => {
  try {
    const id = numericId(req.params.id);
    if (!id || !viewerDoctorId(req)) return next();
    const { rows } = await pool.query(sql, [id]);
    const hidden = rows.length ? await hiddenFromViewer(req, rows[0].patient_id) : null;
    if (hidden && isHidden(rows[0], hidden)) return res.status(403).json(REFUSED);
    next();
  } catch (e) {
    handleError(res, e, "Patient record");
  }
};

export const privateDocument = privateRow(
  `SELECT patient_id, doc_type, notes, consultation_id, doc_date::text AS doc_date
     FROM documents WHERE id = $1`,
  isHiddenDocument,
);

export const privateConsultation = privateRow(
  `SELECT id, patient_id FROM consultations WHERE id = $1`,
  (row, hidden) => hidden.consultationIds.has(row.id),
);

export const refuseOtherDoctor = (res) => res.status(403).json(REFUSED);
