import { LAB_PRINT_COPY_SOURCE } from "../../../shared/labReportLayout.js";
import pool from "../../config/db.js";
import { searchCounterPatients } from "../billing/patientLookup.js";
import { httpError } from "../billing/transaction.js";
import { ORDER_COLLECTED_SQL } from "./homeCollection.js";
import { rungFor, SAMPLE_STATUS_TO_STAGE } from "../../../shared/labStages.js";
import { opensLabGate } from "../../../shared/labPayment.js";
import { ORDER_RESULTS_AT_SQL } from "./labTimes.js";

const HISTORY_MAX = 60;

const LAB_SUMMARY_SQL = `
  SELECT x.patient_id, count(*)::int AS records, max(x.day)::text AS last_day
    FROM (
      SELECT v.patient_id, v.visit_date AS day
        FROM giniflow_lab_orders o JOIN giniflow_visits v ON v.id = o.visit_id
       WHERE v.patient_id = ANY($1::int[]) AND o.kind = 'lab' AND o.sample_status <> 'cancelled'
      UNION ALL
      SELECT c.patient_id, c.case_date FROM lab_cases c WHERE c.patient_id = ANY($1::int[])
      UNION ALL
      SELECT d.patient_id, d.doc_date FROM documents d
       WHERE d.patient_id = ANY($1::int[]) AND d.doc_type = 'lab_report'
         AND d.giniflow_lab_order_id IS NULL
         AND d.source IS DISTINCT FROM '${LAB_PRINT_COPY_SOURCE}'
         AND NOT EXISTS (SELECT 1 FROM lab_reports lr WHERE lr.document_id = d.id)
         AND NOT EXISTS (SELECT 1 FROM lab_cases lc
                          WHERE lc.patient_id = d.patient_id
                            AND lc.pdf_storage_path = d.storage_path)
    ) x
   GROUP BY x.patient_id`;

export async function searchLabPatients(q, db = pool) {
  const { patients, more } = await searchCounterPatients(q, db);
  if (!patients.length) return { patients: [], more: false };
  const { rows } = await db.query(LAB_SUMMARY_SQL, [patients.map((patient) => patient.id)]);
  const summary = new Map(rows.map((row) => [row.patient_id, row]));
  return {
    more,
    patients: patients.map((patient) => ({
      id: patient.id,
      name: patient.name,
      fileNo: patient.file_no,
      refNo: patient.ref_no,
      phone: patient.phone,
      age: patient.age,
      sex: patient.sex,
      records: summary.get(patient.id)?.records ?? 0,
      lastDay: summary.get(patient.id)?.last_day ?? null,
    })),
  };
}

const ORDERS_SQL = `
  SELECT o.id, o.case_no AS lab_no, v.visit_date::text AS day, o.sample_status, o.payment_status,
         o.report_file_url IS NOT NULL AS has_report, o.uploaded_at,
         ${ORDER_COLLECTED_SQL("o")} AS collected,
         ${ORDER_RESULTS_AT_SQL("o")} AS results_at,
         (SELECT d.id FROM documents d WHERE d.giniflow_lab_order_id = o.id) AS doc_id,
         EXISTS (SELECT 1 FROM lab_results r WHERE r.lab_order_id = o.id) AS has_values,
         COALESCE((SELECT array_agg(t.test_name ORDER BY t.test_name)
                     FROM giniflow_lab_order_tests t
                    WHERE t.lab_order_id = o.id AND t.status <> 'cancelled'), '{}') AS tests
    FROM giniflow_lab_orders o JOIN giniflow_visits v ON v.id = o.visit_id
   WHERE v.patient_id = $1 AND o.kind = 'lab' AND o.sample_status <> 'cancelled'
   ORDER BY v.visit_date DESC, o.created_at DESC
   LIMIT $2`;

const CASES_SQL = `
  SELECT c.case_no, c.patient_case_no AS lab_no, c.case_date::text AS day,
         COALESCE(c.test_names, '{}') AS tests, c.results_synced,
         c.raw_detail_json->>'reported_on' IS NOT NULL AS reported,
         (SELECT d.id FROM documents d
           WHERE d.storage_path = c.pdf_storage_path AND d.patient_id = c.patient_id
           ORDER BY d.id DESC LIMIT 1) AS doc_id,
         EXISTS (SELECT 1 FROM lab_results r WHERE r.lab_case_no = c.case_no) AS has_values
    FROM lab_cases c WHERE c.patient_id = $1
   ORDER BY c.case_date DESC NULLS LAST, c.id DESC
   LIMIT $2`;

const DOCUMENTS_SQL = `
  SELECT d.id, COALESCE(NULLIF(btrim(d.title), ''), d.file_name) AS title,
         COALESCE(d.doc_date, d.created_at::date)::text AS day,
         (SELECT o.id FROM giniflow_lab_orders o
           WHERE o.id = d.giniflow_extra_report_of) AS extra_of
    FROM documents d
   WHERE d.patient_id = $1 AND d.doc_type = 'lab_report' AND d.giniflow_lab_order_id IS NULL
     AND d.source IS DISTINCT FROM '${LAB_PRINT_COPY_SOURCE}'
     AND NOT EXISTS (SELECT 1 FROM lab_reports lr WHERE lr.document_id = d.id)
     AND (d.storage_path IS NOT NULL OR d.file_url IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM lab_cases lc
                      WHERE lc.patient_id = d.patient_id AND lc.pdf_storage_path = d.storage_path)
   ORDER BY COALESCE(d.doc_date, d.created_at::date) DESC, d.id DESC
   LIMIT $2`;

const caseStatus = (row) => {
  if (row.reported || row.doc_id) return "Reported";
  return row.results_synced || row.has_values ? "Partly reported" : "Waiting for results";
};

const orderRecord = (row) => ({
  key: `order-${row.id}`,
  kind: "order",
  orderId: row.id,
  labNo: row.lab_no,
  day: row.day,
  tests: row.tests,
  status:
    row.sample_status === "uploaded"
      ? "Uploaded"
      : (rungFor(SAMPLE_STATUS_TO_STAGE[row.sample_status])?.stageLabel ?? "Sent to outside lab"),
  done: row.sample_status === "uploaded",
  paymentPending: !opensLabGate(row.payment_status),
  collectedAt: row.collected?.at ?? null,
  resultsAt: row.sample_status === "uploaded" ? row.results_at || row.uploaded_at : null,
  docId: row.doc_id,
  hasReport: row.has_report,
  hasValues: row.has_values,
});

const caseRecord = (row) => ({
  key: `case-${row.case_no}`,
  kind: "case",
  caseNo: row.case_no,
  labNo: row.lab_no,
  day: row.day,
  tests: row.tests,
  status: caseStatus(row),
  done: row.reported || !!row.doc_id,
  docId: row.doc_id,
  hasReport: !!row.doc_id,
  hasValues: row.has_values,
});

const documentRecord = (row) => ({
  key: `document-${row.id}`,
  kind: "document",
  day: row.day,
  tests: [],
  title: row.title || "Lab report",
  status: "Report on file",
  done: true,
  docId: row.id,
  extraOf: row.extra_of,
  hasReport: true,
  hasValues: false,
});

export async function labHistory(patientId, db = pool, { limit = HISTORY_MAX } = {}) {
  const { rows: found } = await db.query(
    `SELECT 1 FROM patients WHERE id = $1 AND NOT COALESCE(is_blocked, FALSE)`,
    [patientId],
  );
  if (!found.length) throw httpError(404, "That patient could not be found");
  const [orders, cases, documents] = await Promise.all(
    [ORDERS_SQL, CASES_SQL, DOCUMENTS_SQL].map((sql) => db.query(sql, [patientId, limit + 1])),
  );
  const records = [
    ...orders.rows.map(orderRecord),
    ...cases.rows.map(caseRecord),
    ...documents.rows.map(documentRecord),
  ].sort((a, b) => (b.day || "").localeCompare(a.day || ""));
  return { records: records.slice(0, limit), more: records.length > limit };
}
