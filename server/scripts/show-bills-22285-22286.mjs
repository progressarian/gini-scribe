import "../loadEnv.js";
import pool from "../config/db.js";

const NUMBERS = ["OPD/2627-22285", "OPD/2627-22286"];
const client = await pool.connect();
try {
  await client.query("BEGIN READ ONLY");
  await client.query("SET LOCAL statement_timeout = '20s'");
  const show = async (label, sql, params) => {
    const { rows } = await client.query(sql, params);
    console.log(`\n## ${label} (${rows.length})`);
    for (const row of rows) console.log(JSON.stringify(row));
    return rows;
  };
  const bills = await show(
    "bills",
    `SELECT b.id, b.bill_no, b.bill_type, b.status, b.series, b.fy, b.visit_id, b.patient_id,
            p.name ILIKE '%test%' AS name_has_test, b.patient_payable, b.paid_amount,
            b.original_bill_id, b.replaced_by_bill_id, b.created_at
       FROM bills b LEFT JOIN patients p ON p.id = b.patient_id
      WHERE b.bill_no = ANY($1)
         OR b.original_bill_id IN (SELECT id FROM bills WHERE bill_no = ANY($1))
      ORDER BY b.created_at`,
    [NUMBERS],
  );
  const ids = bills.map((bill) => bill.id);
  await show("bill_lines", `SELECT * FROM bill_lines WHERE bill_id = ANY($1::uuid[])`, [ids]);
  await show("payments", `SELECT * FROM payments WHERE bill_id = ANY($1::uuid[])`, [ids]);
  await show(
    "billing_requests",
    `SELECT * FROM billing_requests WHERE bill_id = ANY($1::uuid[]) OR credit_note_id = ANY($1::uuid[])`,
    [ids],
  );
  await show("series", `SELECT * FROM bill_series WHERE fy = ANY($1)`, [
    [...new Set(bills.map((bill) => bill.fy))],
  ]);
  await show(
    "later bills in same series",
    `SELECT b.series, b.fy, count(*), min(b.bill_no), max(b.bill_no) FROM bills b
      WHERE b.created_at > (SELECT max(created_at) FROM bills WHERE bill_no = ANY($1))
        AND b.bill_type <> 'credit_note' GROUP BY 1, 2`,
    [NUMBERS],
  );
  const { rows: refs } = await client.query(
    `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
       FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = 'bills'::regclass`,
  );
  console.log("\n## references to these bills");
  for (const { tbl, col } of refs) {
    const { rows } = await client.query(
      `SELECT count(*)::int AS n FROM ${tbl} WHERE ${col} = ANY($1::uuid[])`,
      [ids],
    );
    if (rows[0].n) console.log(tbl, col, rows[0].n);
  }
} finally {
  await client.query("ROLLBACK").catch(() => {});
  client.release();
  await pool.end();
}
