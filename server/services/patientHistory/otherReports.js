import pool from "../../config/db.js";
import { REGISTRATION_FILE_KINDS } from "../../../shared/patientIdentity.js";
import { CONSENT_DOC_TYPE } from "../billing/deposits.js";
import { reportHoldReason } from "../giniflow/reportAccess.js";

const LISTED_ELSEWHERE = ["prescription"];
const PRIVATE_TYPES = [
  ...Object.values(REGISTRATION_FILE_KINDS).map((kind) => kind.docType),
  CONSENT_DOC_TYPE,
];
const PRIVATE_SOURCES = ["registration", "billing_counter"];

const FROM = `FROM documents d
    LEFT JOIN giniflow_lab_orders o ON o.id = d.giniflow_lab_order_id
   WHERE d.patient_id = $1
     AND (d.file_url IS NOT NULL OR d.storage_path IS NOT NULL)
     AND COALESCE(d.doc_type, '') <> ALL($2::text[])
     AND COALESCE(d.source, '') <> ALL($3::text[])
     AND (d.doc_type IS DISTINCT FROM 'lab_report' OR o.kind = 'machine')
     AND NOT EXISTS (SELECT 1 FROM patients p
                      WHERE p.id = d.patient_id AND d.id IN (p.id_doc_id, p.scheme_card_doc_id))`;

const DAY = `COALESCE(d.doc_date, (d.created_at AT TIME ZONE 'Asia/Kolkata')::date)`;

const LIST_SQL = `
  SELECT d.id, d.doc_type, ${DAY}::text AS day, o.id AS order_id,
         COALESCE(NULLIF(btrim(d.title), ''), d.file_name) AS title
    ${FROM}
   ORDER BY ${DAY} DESC, d.id DESC
   LIMIT $4 OFFSET $5`;

const paramsFor = (patientId) => [
  patientId,
  [...LISTED_ELSEWHERE, ...PRIVATE_TYPES],
  PRIVATE_SOURCES,
];

export async function countOtherReports(patientId, db = pool) {
  const { rows } = await db.query(`SELECT count(*)::int AS count ${FROM}`, paramsFor(patientId));
  return rows[0].count;
}

export async function listOtherReports(patientId, { limit, offset }, db = pool) {
  const { rows } = await db.query(LIST_SQL, [...paramsFor(patientId), limit + 1, offset]);
  const records = [];
  for (const row of rows.slice(0, limit)) {
    records.push({
      key: `file-${row.id}`,
      documentId: row.id,
      day: row.day,
      type: row.order_id ? "machine" : row.doc_type,
      title: row.title,
      notReady: row.order_id ? await reportHoldReason({ orderId: row.order_id }, db) : null,
    });
  }
  return { records, more: rows.length > limit };
}
