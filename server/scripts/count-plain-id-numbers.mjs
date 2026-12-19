import "../loadEnv.js";
import pool from "../config/db.js";

const client = await pool.connect();
try {
  await client.query("BEGIN READ ONLY");
  const { rows } = await client.query(
    `SELECT COUNT(*) FILTER (WHERE aadhaar <> '')::int AS aadhaar_total,
            COUNT(*) FILTER (WHERE aadhaar <> '' AND aadhaar NOT LIKE '%:%:%')::int AS aadhaar_plain,
            COUNT(*) FILTER (WHERE scheme_ref <> '')::int AS card_total,
            COUNT(*) FILTER (WHERE scheme_ref <> '' AND scheme_ref NOT LIKE '%:%:%')::int AS card_plain
       FROM patients`,
  );
  console.table(rows);
} finally {
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
}
