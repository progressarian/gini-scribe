import "../loadEnv.js";
import pool from "../config/db.js";

const SHIFTS = ["986cdb86-daee-4e1f-ae84-3a47c79d2be9", "3d603881-f5bb-40dd-9ab0-c23d229ec5aa"];
const ORDERS = ["a129d70c-4729-43a0-94b3-8a4fbcb83ea7", "64536fbe-d6c8-4ebc-bc40-bd2119719ce7"];
const HIDDEN = /name|phone|mobile|address|email|dob|note|token/i;
const client = await pool.connect();
try {
  await client.query("BEGIN READ ONLY");
  await client.query("SET LOCAL statement_timeout = '20s'");
  const { rows: fk } = await client.query(
    `SELECT confrelid::regclass::text AS tbl FROM pg_constraint
      WHERE conrelid = 'payments'::regclass AND contype = 'f'
        AND conkey[1] = (SELECT attnum FROM pg_attribute
                          WHERE attrelid = 'payments'::regclass AND attname = 'shift_id')`,
  );
  const show = async (label, sql, params) => {
    const { rows } = await client.query(sql, params);
    console.log(`\n## ${label} (${rows.length})`);
    for (const row of rows)
      console.log(
        JSON.stringify(
          Object.fromEntries(Object.entries(row).filter(([key]) => !HIDDEN.test(key))),
        ),
      );
  };
  await show("shifts", `SELECT * FROM ${fk[0].tbl} WHERE id = ANY($1::uuid[])`, [SHIFTS]);
  await show("orders", `SELECT * FROM giniflow_lab_orders WHERE id = ANY($1::uuid[])`, [ORDERS]);
  await show(
    "other bills on the same lab orders",
    `SELECT DISTINCT b.bill_no, b.status, b.paid_amount FROM bill_lines l JOIN bills b ON b.id = l.bill_id WHERE l.lab_order_id = ANY($1::uuid[])`,
    [ORDERS],
  );
} finally {
  await client.query("ROLLBACK").catch(() => {});
  client.release();
  await pool.end();
}
