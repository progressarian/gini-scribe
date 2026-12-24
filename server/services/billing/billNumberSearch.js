import { likePattern } from "./common.js";

const RUNNING_NUMBER = /^\d+$/;
const BILL_NUMBER_MIN = 3;

export function billNumberPattern(q) {
  const text = String(q ?? "").trim();
  if (text.length < BILL_NUMBER_MIN || !/\d/.test(text)) return null;
  return RUNNING_NUMBER.test(text) ? `%${text}` : likePattern(text);
}

export async function patientsOnBillNumber(q, patientIds, db) {
  const pattern = billNumberPattern(q);
  if (!pattern || !patientIds.length) return new Set();
  const { rows } = await db.query(
    `SELECT DISTINCT b.patient_id
       FROM bills b
       JOIN patients p ON p.id = b.patient_id
      WHERE b.patient_id = ANY($1::int[])
        AND b.bill_no ILIKE $2
        AND NOT COALESCE(p.is_blocked, FALSE)`,
    [patientIds, pattern],
  );
  return new Set(rows.map((row) => row.patient_id));
}
