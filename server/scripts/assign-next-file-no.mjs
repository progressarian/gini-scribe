import "../loadEnv.js";
import pool from "../config/db.js";
import { nextPatientFileNo } from "../services/patientFileNo.js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const allowVisited = args.includes("--allow-visited");
const oldNumbers = args.filter((arg) => /^GNI-\d+$/.test(arg));

if (!oldNumbers.length) {
  console.error(
    "Usage: node server/scripts/assign-next-file-no.mjs <GNI-number...> [--allow-visited] [--apply]",
  );
  process.exit(1);
}

const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout = '5s'");
  for (const oldNo of oldNumbers) {
    const { rows } = await client.query(
      `SELECT p.id, trim(p.name) AS name,
              EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id = p.id)
              OR EXISTS (SELECT 1 FROM lab_results l WHERE l.patient_id = p.id)
              OR EXISTS (SELECT 1 FROM giniflow_visits v WHERE v.patient_id = p.id
                            AND v.current_status NOT IN ('no_show', 'abandoned')) AS visited
         FROM patients p WHERE p.file_no = $1 FOR UPDATE OF p`,
      [oldNo],
    );
    if (!rows.length) throw new Error(`${oldNo} was not found`);
    if (rows[0].visited && !allowVisited) throw new Error(`${oldNo} has a visit`);
    const newNo = await nextPatientFileNo(client);
    await client.query(
      `UPDATE patients SET file_no = $2, file_no_auto = TRUE, updated_at = NOW() WHERE id = $1`,
      [rows[0].id, newNo],
    );
    const { rowCount } = await client.query(
      `WITH old AS (
         SELECT id, file_no FROM appointments WHERE patient_id = $1 AND file_no = $2
       ), moved AS (
         UPDATE appointments a SET file_no = $3, updated_at = NOW()
           FROM old WHERE a.id = old.id
         RETURNING a.id
       )
       INSERT INTO appointment_change_log
         (appointment_id, field, field_label, old_value, new_value, changed_by)
       SELECT id, 'file_no', 'UHID', $2, $3, 'New file number' FROM moved`,
      [rows[0].id, oldNo, newNo],
    );
    console.log(`${oldNo} -> ${newNo} ${rows[0].name}, ${rowCount} booking(s)`);
  }
  const { rows: series } = await client.query(`SELECT prefix, next_no FROM patient_file_series`);
  console.log(`next patient gets ${series[0].prefix}${series[0].next_no}`);
  await client.query(apply ? "COMMIT" : "ROLLBACK");
  console.log(apply ? "SAVED" : "DRY RUN, rolled back");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`STOPPED, nothing saved: ${error.message}`);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
