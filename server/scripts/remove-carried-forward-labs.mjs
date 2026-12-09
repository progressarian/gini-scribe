import "../loadEnv.js";
import pool from "../config/db.js";
import { syncBiomarkersFromLatestLabs } from "../services/healthray/db.js";

const APPLY = process.argv.includes("--apply");
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
const since = option("since");
const until = option("until") || "9999-12-31";
const [fileNo, date] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GROUPS_PER_BATCH = 15;
const COPIED_BLOCK_MIN = 2;

if (!(since && DAY.test(since)) && !(fileNo && DAY.test(date || ""))) {
  console.error(
    "Usage: node scripts/remove-carried-forward-labs.mjs <file_no> <YYYY-MM-DD> [--apply]\n" +
      "       node scripts/remove-carried-forward-labs.mjs --since=YYYY-MM-DD [--until=YYYY-MM-DD] [--apply]",
  );
  process.exit(1);
}

const COPIED_SQL = (scope) => `
  WITH today AS (
    SELECT l.id, l.patient_id, l.test_date, l.canonical_name, l.test_name, l.result
      FROM lab_results l
      JOIN appointments a ON a.id = l.appointment_id AND a.appointment_date = l.test_date
     WHERE ${scope}
       AND l.source = 'healthray'
       AND l.lab_case_no IS NULL AND l.document_id IS NULL AND l.lab_order_id IS NULL
  ),
  matched AS (
    SELECT DISTINCT t.id, t.patient_id, t.test_date, t.canonical_name, r.test_date AS source_date
      FROM today t JOIN lab_results r
        ON r.patient_id = t.patient_id AND r.canonical_name = t.canonical_name
       AND r.test_date < t.test_date AND r.result = t.result
  ),
  copied_from AS (
    SELECT patient_id, test_date, source_date FROM matched
     GROUP BY 1, 2, 3 HAVING count(DISTINCT canonical_name) >= ${COPIED_BLOCK_MIN}
  )
  SELECT DISTINCT t.id, t.patient_id, t.test_date::text AS test_date, t.test_name, t.result
    FROM today t
    JOIN matched m ON m.id = t.id
    JOIN copied_from c ON c.patient_id = m.patient_id AND c.test_date = m.test_date
                      AND c.source_date = m.source_date`;

const GROUPS_SQL = `
  SELECT c.patient_id, p.file_no, c.test_date, count(*)::int AS n
    FROM (${COPIED_SQL("l.test_date BETWEEN $1::date AND $2::date")}) c
    JOIN patients p ON p.id = c.patient_id
   GROUP BY 1, 2, 3
   ORDER BY 3, 1`;

const CARRIED_SQL = `
  SELECT id, test_name, result FROM (${COPIED_SQL("l.patient_id = $1 AND l.test_date = $2::date")}) c
   ORDER BY test_name`;

const STALE_APPOINTMENTS_SQL = `
  SELECT a.id,
         ARRAY(SELECT key FROM jsonb_each_text(a.biomarkers -> '_lab_dates') WHERE value = $2) AS keys
    FROM appointments a
   WHERE a.patient_id = $1 AND a.biomarkers -> '_lab_dates' IS NOT NULL
     AND EXISTS (SELECT 1 FROM jsonb_each_text(a.biomarkers -> '_lab_dates') WHERE value = $2)`;

async function cleanGroup(client, patientId, day) {
  const { rows: carried } = await client.query(CARRIED_SQL, [patientId, day]);
  if (!carried.length) return { carried: [], appointments: [] };
  await client.query(`DELETE FROM lab_results WHERE id = ANY($1::int[])`, [
    carried.map((row) => row.id),
  ]);
  const { rows: stale } = await client.query(STALE_APPOINTMENTS_SQL, [patientId, day]);
  for (const appt of stale) {
    await client.query(
      `UPDATE appointments
          SET biomarkers = (biomarkers - $2::text[])
                           || jsonb_build_object('_lab_dates', (biomarkers -> '_lab_dates') - $2::text[])
        WHERE id = $1`,
      [appt.id, appt.keys],
    );
  }
  return { carried, appointments: stale.map((appt) => appt.id) };
}

async function runBatch(groups) {
  const client = await pool.connect();
  const resync = [];
  let deleted = 0;
  try {
    await client.query("BEGIN");
    for (const group of groups) {
      const done = await cleanGroup(client, group.patient_id, group.test_date);
      deleted += done.carried.length;
      for (const apptId of done.appointments) resync.push([group.patient_id, apptId]);
    }
    await client.query(APPLY ? "COMMIT" : "ROLLBACK");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (APPLY) {
    for (const [patientId, apptId] of resync) await syncBiomarkersFromLatestLabs(patientId, apptId);
  }
  return { deleted, appointments: resync.length };
}

async function onePatient() {
  const { rows } = await pool.query(`SELECT id, name FROM patients WHERE file_no = $1`, [fileNo]);
  if (rows.length !== 1) throw new Error(`expected one patient for ${fileNo}`);
  const { rows: carried } = await pool.query(CARRIED_SQL, [rows[0].id, date]);
  console.log(`${fileNo} ${rows[0].name}: ${carried.length} carried-forward results on ${date}`);
  console.table(carried.map(({ test_name, result }) => ({ test_name, result })));
  const result = await runBatch([{ patient_id: rows[0].id, test_date: date }]);
  console.log(result);
}

async function everyPatient() {
  const { rows: groups } = await pool.query(GROUPS_SQL, [since, until]);
  const rowsTotal = groups.reduce((sum, group) => sum + group.n, 0);
  console.log(
    `${groups.length} visits, ${rowsTotal} carried-forward results, ` +
      `${new Set(groups.map((group) => group.patient_id)).size} patients (${since} → ${until})`,
  );
  let deleted = 0;
  let appointments = 0;
  for (let start = 0; start < groups.length; start += GROUPS_PER_BATCH) {
    const batch = groups.slice(start, start + GROUPS_PER_BATCH);
    const result = await runBatch(batch);
    deleted += result.deleted;
    appointments += result.appointments;
    console.log(
      `batch ${start / GROUPS_PER_BATCH + 1}: ${batch.map((g) => `${g.file_no}@${g.test_date}`).join(", ")} ` +
        `→ ${result.deleted} results, ${result.appointments} appointments`,
    );
  }
  console.log({ deleted, appointments });
}

try {
  if (since) await everyPatient();
  else await onePatient();
  console.log(APPLY ? "Saved." : "Dry run — nothing saved. Add --apply to save.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
