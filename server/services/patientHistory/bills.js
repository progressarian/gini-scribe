import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import { httpError } from "../billing/transaction.js";
import { DUE_BILLS, DUE_MONEY, DUE_OUTSTANDING } from "../billing/dues.js";
import { DUE_SQL as PHARMACY_DUE } from "../pharmacy/billDue.js";
import { generatePharmacyBillPdf } from "../pharmacy/billPdf.js";

const HOSPITAL_FROM = `FROM bills b ${DUE_MONEY}
   WHERE b.patient_id = $1 AND (b.status <> 'draft' OR b.paid_amount > 0)`;

const PHARMACY_FROM = `FROM pharmacy_bills b
   CROSS JOIN LATERAL (
     SELECT COALESCE(SUM(c.net_amount), 0) AS credited, COALESCE(SUM(c.paid_amount), 0) AS refunded
       FROM pharmacy_bills c WHERE c.original_bill_id = b.id AND c.status = 'final') r
   WHERE b.patient_id = $1 AND b.status <> 'draft'`;

const COUNT_SQL = `
  SELECT (SELECT count(*) ${HOSPITAL_FROM})::int + (SELECT count(*) ${PHARMACY_FROM})::int AS count`;

const BILLS_SQL = `
  WITH listed AS (
    SELECT 'hospital' AS kind, b.id, b.bill_no, b.bill_type, b.status, b.bill_date,
           COALESCE(b.finalised_at, b.created_at) AS made_at, b.patient_payable AS total,
           b.paid_amount AS paid,
           CASE WHEN ${DUE_BILLS} THEN ${DUE_OUTSTANDING} ELSE 0 END AS due,
           CASE WHEN b.bill_type = 'invoice' AND b.status = 'final'
                THEN GREATEST(-${DUE_OUTSTANDING}, 0) ELSE 0 END AS refund_owed,
           m.credited, m.refunded, b.pay_later,
           EXISTS (SELECT 1 FROM payments p WHERE p.bill_id = b.id) AS has_payment,
           (SELECT r.bill_no FROM bills r WHERE r.id = b.replaced_by_bill_id) AS replaced_by,
           (SELECT o.bill_no FROM bills o WHERE o.id = b.original_bill_id) AS original_bill_no,
           b.edit_started_at IS NOT NULL AS editing
      ${HOSPITAL_FROM}
    UNION ALL
    SELECT 'pharmacy', b.id, b.bill_no, b.bill_type, b.status, b.bill_date,
           COALESCE(b.finalised_at, b.created_at), b.net_amount, b.paid_amount,
           ${PHARMACY_DUE}, 0, r.credited, r.refunded, b.pay_later, FALSE, NULL,
           (SELECT o.bill_no FROM pharmacy_bills o WHERE o.id = b.original_bill_id), FALSE
      ${PHARMACY_FROM}
  )
  SELECT kind, id, bill_no, bill_type, status, bill_date::text AS day, total, paid, due,
         refund_owed, credited, refunded, pay_later, has_payment, replaced_by, original_bill_no, editing
    FROM listed
   ORDER BY bill_date DESC, made_at DESC, id
   LIMIT $2 OFFSET $3`;

const shapeRow = (row) => ({
  key: `${row.kind}-${row.id}`,
  kind: row.kind,
  id: row.id,
  billNo: row.bill_no,
  isCreditNote: row.bill_type === "credit_note",
  status: row.status,
  day: row.day,
  total: paise(row.total),
  paid: paise(row.paid),
  due: Math.max(0, paise(row.due)),
  refundOwed: paise(row.refund_owed),
  returned: paise(row.credited),
  refunded: paise(row.refunded),
  payLater: row.pay_later,
  hasReceipt: row.has_payment,
  hasPdf: row.kind === "hospital" || row.status === "final",
  replacedBy: row.replaced_by,
  originalBillNo: row.original_bill_no,
  editing: row.editing,
});

export async function countBills(patientId, db = pool) {
  const { rows } = await db.query(COUNT_SQL, [patientId]);
  return rows[0].count;
}

export async function listBills(patientId, { limit, offset }, db = pool) {
  const { rows } = await db.query(BILLS_SQL, [patientId, limit + 1, offset]);
  return { records: rows.slice(0, limit).map(shapeRow), more: rows.length > limit };
}

export async function pharmacyBillPdf(patientId, billId, db = pool) {
  const { rows } = await db.query(
    `SELECT 1 FROM pharmacy_bills WHERE id = $1 AND patient_id = $2`,
    [billId, patientId],
  );
  if (!rows.length) throw httpError(404, "That bill could not be found for this patient");
  return generatePharmacyBillPdf(billId, db);
}
