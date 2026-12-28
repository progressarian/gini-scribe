import pool from "../../config/db.js";
import { atSide } from "../giniflow/consultScope.js";
import { RX_DAY, RX_DOCTOR_JOINS, RX_DOCTOR_NAME } from "../giniflow/pastPrescriptions.js";
import { printStateOf, rxForVisit } from "../giniflow/printRx.js";
import { IST_TODAY } from "../giniflow/statusEngine.js";

const BEING_CHANGED = "The doctor is changing this prescription";
const CONSULT_SIDES = ["sd", "chief"];

const FILES = `d.patient_id = $1 AND d.doc_type = 'prescription'
     AND (d.file_url IS NOT NULL OR d.storage_path IS NOT NULL)`;

const COUNT_SQL = `SELECT count(*)::int AS count FROM documents d WHERE ${FILES}`;

const LIST_SQL = `
  SELECT d.id, ${RX_DAY}::text AS day, d.source, d.title, ${RX_DOCTOR_NAME} AS doctor_name
    FROM documents d
    ${RX_DOCTOR_JOINS}
   WHERE ${FILES}
   ORDER BY ${RX_DAY} DESC, d.id DESC
   LIMIT $2 OFFSET $3`;

const OPEN_VISITS_SQL = `
  SELECT id FROM giniflow_visits
   WHERE patient_id = $1 AND (visit_date = ${IST_TODAY} OR editing_by IS NOT NULL)`;

async function documentsBeingChanged(patientId, db) {
  const { rows } = await db.query(OPEN_VISITS_SQL, [patientId]);
  const changing = new Set();
  for (const { id } of rows) {
    for (const side of CONSULT_SIDES) {
      const state = printStateOf(await atSide(side, () => rxForVisit(id, db)));
      const beingChanged = state.consultationId && (state.rxDraft || state.rxStale);
      if (beingChanged && state.documentId) changing.add(state.documentId);
    }
  }
  return changing;
}

export async function countPrescriptions(patientId, db = pool) {
  const { rows } = await db.query(COUNT_SQL, [patientId]);
  return rows[0].count;
}

export async function listPrescriptions(patientId, { limit, offset }, db = pool) {
  const { rows } = await db.query(LIST_SQL, [patientId, limit + 1, offset]);
  const changing = await documentsBeingChanged(patientId, db);
  return {
    records: rows.slice(0, limit).map((row) => ({
      key: `rx-${row.id}`,
      documentId: row.id,
      day: row.day,
      title: row.title,
      source: row.source,
      doctorName: row.doctor_name,
      notReady: changing.has(row.id) ? BEING_CHANGED : null,
    })),
    more: rows.length > limit,
  };
}
