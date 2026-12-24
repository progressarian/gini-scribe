import "../loadEnv.js";
import pool from "../config/db.js";

const RENAMES = [
  { id: 20, from: "Reception 1", to: "Komal" },
  { id: 21, from: "Reception 2", to: "Dilip" },
  { id: 90, from: "Reception 3", to: "Anita" },
];
const apply = process.argv.includes("--apply");

const client = await pool.connect();
try {
  await client.query("BEGIN");
  for (const { id, from, to } of RENAMES) {
    const { rows } = await client.query(
      `UPDATE doctors SET name = $3, short_name = $3
        WHERE id = $1 AND name = $2 AND role = 'reception'
        RETURNING id, name, short_name, role, is_active`,
      [id, from, to],
    );
    if (rows.length !== 1) throw new Error(`${from} (id ${id}) was not found; nothing changed`);
    await client.query(
      `INSERT INTO public.audit_log (action, entity_type, entity_id, details)
       VALUES ('staff_renamed', 'doctor', $1, $2)`,
      [id, JSON.stringify({ from, to })],
    );
    console.log(from, "->", rows[0]);
  }
  await client.query(apply ? "COMMIT" : "ROLLBACK");
  console.log(apply ? "Saved." : "Dry run only, rolled back.");
} catch (e) {
  await client.query("ROLLBACK");
  console.error(e.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
