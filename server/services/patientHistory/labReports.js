import pool from "../../config/db.js";
import { httpError } from "../billing/transaction.js";
import { labHistory } from "../giniflow/labHistory.js";
import { typedCaseReport, typedOrderReport } from "../giniflow/labTypedReport.js";
import { assertReportable, reportHoldReason, signedReportOf } from "../giniflow/reportAccess.js";

const RECORDS_READ = 1000;
const NOT_ISSUED = "The lab has not approved this report yet. Ask the lab to approve it first";

const ISSUED_SQL = `
  SELECT DISTINCT lab_order_id, lab_case_no FROM lab_reports
   WHERE patient_id = $1 AND document_id IS NOT NULL`;

const OWNER_SQL = {
  orderId: `SELECT v.patient_id FROM giniflow_lab_orders o JOIN giniflow_visits v ON v.id = o.visit_id
             WHERE o.id = $1 AND o.kind = 'lab' AND o.sample_status <> 'cancelled'`,
  caseNo: `SELECT patient_id FROM lab_cases WHERE case_no = $1`,
};

const targetOf = (record) => {
  if (record.caseNo) return { caseNo: record.caseNo };
  const orderId = record.orderId ?? record.extraOf;
  return orderId ? { orderId } : null;
};

async function openableReport(record, issued, db) {
  const target = targetOf(record);
  if (target && (await reportHoldReason(target, db))) return null;
  const approved =
    issued.has(record.orderId ?? record.caseNo) && !!(await signedReportOf(target, db));
  if (!approved && !record.docId) return null;
  return {
    key: record.key,
    day: record.day,
    labNo: record.labNo ?? null,
    title: record.title ?? null,
    tests: record.tests,
    orderId: record.orderId ?? null,
    caseNo: record.caseNo ?? null,
    documentId: record.docId ?? null,
    approved,
  };
}

async function openableReports(patientId, db) {
  const [{ records }, { rows }] = await Promise.all([
    labHistory(patientId, db, { limit: RECORDS_READ }),
    db.query(ISSUED_SQL, [patientId]),
  ]);
  const issued = new Set(rows.map((row) => row.lab_order_id ?? row.lab_case_no));
  const openable = [];
  for (const record of records) {
    if (!record.docId && !issued.has(record.orderId ?? record.caseNo)) continue;
    const report = await openableReport(record, issued, db);
    if (report) openable.push(report);
  }
  return openable;
}

export async function countLabReports(patientId, db = pool) {
  return (await openableReports(patientId, db)).length;
}

export async function listLabReports(patientId, { limit, offset }, db = pool) {
  const reports = await openableReports(patientId, db);
  const end = offset + limit;
  return { records: reports.slice(offset, end), more: reports.length > end };
}

export async function approvedLabReport(patientId, target, db = pool) {
  const [[field, ref]] = Object.entries(target);
  const { rows } = await db.query(OWNER_SQL[field], [ref]);
  if (rows[0]?.patient_id !== patientId) {
    throw httpError(404, "That report could not be found for this patient");
  }
  await assertReportable(target, db);
  if (!(await signedReportOf(target, db))) throw httpError(409, NOT_ISSUED);
  const options = { values: "approved" };
  return field === "caseNo"
    ? typedCaseReport(ref, options, db)
    : typedOrderReport(ref, options, db);
}
