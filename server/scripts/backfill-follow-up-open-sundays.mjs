import "../loadEnv.js";
import pool from "../config/db.js";

const APPLY = process.argv.includes("--apply");
const BATCH = 100;
const PAUSE_MS = 300;

const TODAY = "(NOW() AT TIME ZONE 'Asia/Kolkata')::date";

const RECOMPUTED = `appointment_own_follow_up(
  a.follow_up_date, a.biomarkers, a.healthray_follow_up, a.appointment_date,
  a.doctor_id, a.doctor_name)`;

const SUNDAY_ROWS = `
  SELECT a.id FROM appointments a
   WHERE EXTRACT(DOW FROM a.own_follow_up_date) = 0
     AND a.own_follow_up_date >= ${TODAY}
     AND a.id > $1
   ORDER BY a.id
   LIMIT ${BATCH}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const { rows: preview } = await pool.query(
  `SELECT a.id, a.file_no, a.doctor_name, a.own_follow_up_date::text AS sunday,
          ${RECOMPUTED}::text AS moves_to
     FROM appointments a
    WHERE EXTRACT(DOW FROM a.own_follow_up_date) = 0
      AND a.own_follow_up_date >= ${TODAY}
      AND a.own_follow_up_date IS DISTINCT FROM ${RECOMPUTED}
    ORDER BY a.own_follow_up_date, a.id`,
);
console.log(`${preview.length} upcoming follow-up date(s) on a closed Sunday`);
console.table(preview.slice(0, 20));

if (!APPLY) {
  console.log("dry run — pass --apply to write");
  await pool.end();
  process.exit(0);
}

let lastId = 0;
let done = 0;
try {
  for (let batch = 1; ; batch++) {
    const { rows: ids } = await pool.query(SUNDAY_ROWS, [lastId]);
    if (!ids.length) break;
    lastId = ids[ids.length - 1].id;
    const { rowCount } = await pool.query(
      `UPDATE appointments a
          SET own_follow_up_date = ${RECOMPUTED}
        WHERE a.id = ANY($1::int[])
          AND a.own_follow_up_date IS DISTINCT FROM ${RECOMPUTED}`,
      [ids.map((r) => r.id)],
    );
    done += rowCount;
    console.log(`batch ${batch}: checked ${ids.length}, moved ${rowCount} (total ${done})`);
    await sleep(PAUSE_MS);
  }
  console.log(`done — ${done} follow-up date(s) moved off closed Sundays`);
} catch (e) {
  console.error(`stopped after ${done} row(s):`, e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
