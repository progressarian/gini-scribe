import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import { likePattern } from "./common.js";

export const HOLDERS_PAGE_SIZE = 25;

const HOLDERS_SQL = `
  SELECT a.patient_id, p.name AS patient_name, COALESCE(p.file_no, p.health_id) AS file_no, p.phone,
         a.balance, COALESCE(r.held, 0) AS held,
         GREATEST(a.balance - COALESCE(r.held, 0), 0) AS available,
         a.updated_at AS last_changed
    FROM deposit_accounts a
    JOIN patients p ON p.id = a.patient_id
    LEFT JOIN LATERAL (
           SELECT SUM(q.amount) AS held FROM billing_requests q
            WHERE q.kind = 'deposit_refund' AND q.patient_id = a.patient_id
              AND q.status IN ('pending', 'approved')) r ON TRUE
   WHERE a.balance > 0`;

const LARGEST_FIRST = `balance DESC, lower(patient_name), patient_id`;

export async function allDepositHolders(db = pool) {
  const { rows } = await db.query(
    `SELECT * FROM (${HOLDERS_SQL}) holders ORDER BY ${LARGEST_FIRST}`,
  );
  return rows;
}

export async function depositHolders(
  { q = "", page = 1 } = {},
  db = pool,
  { pageSize = HOLDERS_PAGE_SIZE } = {},
) {
  const term = String(q ?? "").trim();
  const shownPage = Math.max(1, Number(page) || 1);
  const { rows } = await db.query(
    `WITH found AS (
       SELECT * FROM (${HOLDERS_SQL}) holders
        WHERE $1::text IS NULL OR patient_name ILIKE $1 OR file_no ILIKE $1 OR phone ILIKE $1
     ),
     totals AS (
       SELECT COUNT(*) AS patients, COALESCE(SUM(balance), 0) AS all_balance,
              COALESCE(SUM(held), 0) AS all_held, COALESCE(SUM(available), 0) AS all_available
         FROM found
     ),
     shown AS (SELECT * FROM found ORDER BY ${LARGEST_FIRST} LIMIT $2 OFFSET $3)
     SELECT totals.*, shown.* FROM totals LEFT JOIN shown ON TRUE ORDER BY ${LARGEST_FIRST}`,
    [term ? likePattern(term) : null, pageSize, (shownPage - 1) * pageSize],
  );
  return {
    page: shownPage,
    page_size: pageSize,
    totals: {
      patients: Number(rows[0].patients),
      balance: paise(rows[0].all_balance),
      held: paise(rows[0].all_held),
      available: paise(rows[0].all_available),
    },
    rows: rows
      .filter((row) => row.patient_id !== null)
      .map((row) => ({
        patient: {
          id: row.patient_id,
          name: row.patient_name,
          file_no: row.file_no,
          phone: row.phone,
        },
        balance: paise(row.balance),
        held: paise(row.held),
        available: paise(row.available),
        last_changed: row.last_changed,
      })),
  };
}
