import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "../loadEnv.js";
import pool from "../config/db.js";
import { writeAudit } from "../services/billing/audit.js";

const NUMBERS = ["OPD/2627-22285", "OPD/2627-22286"];
const PATIENT_ID = 60435;
const EXPECTED = {
  bills: 6,
  bill_lines: 15,
  payments: 6,
  billing_requests: 2,
};
const HANDLED = new Set([
  "bills.original_bill_id",
  "bill_lines.bill_id",
  "bill_lines.credited_line_id",
  "bill_line_discounts.bill_line_id",
  "payments.bill_id",
  "billing_requests.bill_id",
  "billing_requests.credit_note_id",
]);
const REASON = "Bill and its credit notes deleted at the hospital's request";
const BACKUP_DIR = path.join(os.homedir(), "gini-backups", "bills-22285-22286");
const apply = process.argv.includes("--apply");

const client = await pool.connect();
const select = async (sql, params) => (await client.query(sql, params)).rows;

async function unexpectedReferences(idsByTable) {
  const found = [];
  for (const [table, ids] of Object.entries(idsByTable)) {
    const refs = await select(
      `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
         FROM pg_constraint c
         JOIN unnest(c.conkey, c.confkey) AS k(con, ref) ON TRUE
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.con
         JOIN pg_attribute r ON r.attrelid = c.confrelid AND r.attnum = k.ref
        WHERE c.contype = 'f' AND c.confrelid = $1::regclass AND r.attname = 'id'`,
      [table],
    );
    for (const { tbl, col } of refs) {
      if (HANDLED.has(`${tbl}.${col}`)) continue;
      const [{ n }] = await select(
        `SELECT count(*)::int AS n FROM ${tbl} WHERE ${col}::text = ANY($1::text[])`,
        [ids],
      );
      if (n) found.push(`${tbl}.${col}: ${n}`);
    }
  }
  return [...new Set(found)];
}

try {
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query("SET LOCAL statement_timeout = '30s'");

  const bills = await select(
    `SELECT * FROM bills
      WHERE bill_no = ANY($1)
         OR original_bill_id IN (SELECT id FROM bills WHERE bill_no = ANY($1))
      ORDER BY created_at FOR UPDATE`,
    [NUMBERS],
  );
  const billIds = bills.map((bill) => bill.id);
  const lines = await select(
    `SELECT * FROM bill_lines WHERE bill_id = ANY($1::uuid[]) FOR UPDATE`,
    [billIds],
  );
  const lineIds = lines.map((line) => line.id);
  const discounts = await select(
    `SELECT * FROM bill_line_discounts WHERE bill_line_id = ANY($1::uuid[]) FOR UPDATE`,
    [lineIds],
  );
  const payments = await select(
    `SELECT * FROM payments WHERE bill_id = ANY($1::uuid[]) FOR UPDATE`,
    [billIds],
  );
  const requests = await select(
    `SELECT * FROM billing_requests
      WHERE bill_id = ANY($1::uuid[]) OR credit_note_id = ANY($1::uuid[]) FOR UPDATE`,
    [billIds],
  );

  const actual = {
    bills: bills.length,
    bill_lines: lines.length,
    payments: payments.length,
    billing_requests: requests.length,
  };
  if (JSON.stringify(actual) !== JSON.stringify(EXPECTED)) {
    throw new Error(`Records changed since they were checked: ${JSON.stringify(actual)}`);
  }
  if (bills.some((bill) => Number(bill.patient_id) !== PATIENT_ID)) {
    throw new Error("A bill belongs to a different patient");
  }
  const strays = await unexpectedReferences({
    bills: billIds,
    bill_lines: lineIds,
    payments: payments.map((row) => row.id),
    billing_requests: requests.map((row) => row.id),
  });
  if (strays.length) throw new Error(`Unexpected linked records: ${strays.join(", ")}`);

  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(BACKUP_DIR, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        bills,
        bill_lines: lines,
        bill_line_discounts: discounts,
        payments,
        billing_requests: requests,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log("backup", file);

  const counts = {};
  const remove = async (label, sql, ids) => {
    counts[label] = (counts[label] ?? 0) + (await client.query(sql, [ids])).rowCount;
  };
  await remove("payments", `DELETE FROM payments WHERE bill_id = ANY($1::uuid[])`, billIds);
  await remove(
    "bill_line_discounts",
    `DELETE FROM bill_line_discounts WHERE bill_line_id = ANY($1::uuid[])`,
    lineIds,
  );
  await remove(
    "bill_lines",
    `DELETE FROM bill_lines WHERE id = ANY($1::uuid[]) AND credited_line_id IS NOT NULL`,
    lineIds,
  );
  await remove("bill_lines", `DELETE FROM bill_lines WHERE id = ANY($1::uuid[])`, lineIds);
  await remove(
    "billing_requests",
    `DELETE FROM billing_requests WHERE id = ANY($1::uuid[])`,
    requests.map((row) => row.id),
  );
  await remove(
    "bills",
    `DELETE FROM bills WHERE id = ANY($1::uuid[]) AND original_bill_id IS NOT NULL`,
    billIds,
  );
  await remove("bills", `DELETE FROM bills WHERE id = ANY($1::uuid[])`, billIds);

  for (const bill of bills) {
    await writeAudit(client, {
      entity: "bills",
      entityId: bill.id,
      action: "delete",
      before: {
        ...bill,
        lines: lines.filter((row) => row.bill_id === bill.id),
        payments: payments.filter((row) => row.bill_id === bill.id),
        requests: requests.filter((row) => row.bill_id === bill.id),
      },
      after: { deleted: true, reason: REASON },
      actorId: null,
      ip: "script:delete-bills-22285-22286",
    });
  }
  await client.query("SET CONSTRAINTS ALL IMMEDIATE");
  console.log("deleted", JSON.stringify({ ...counts, audit_rows: bills.length }));

  await client.query(apply ? "COMMIT" : "ROLLBACK");
  console.log(apply ? "APPLIED" : "DRY RUN, rolled back");
  const [{ n }] = await select(`SELECT count(*)::int AS n FROM bills WHERE id = ANY($1::uuid[])`, [
    billIds,
  ]);
  console.log("bills still in the database", n);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("FAILED:", error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
