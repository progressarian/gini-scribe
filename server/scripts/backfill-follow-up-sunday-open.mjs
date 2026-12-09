import "../loadEnv.js";
import pool from "../config/db.js";

const APPLY = process.argv.includes("--apply");
const BATCH = 100;
const PAUSE_MS = 300;

const RECOMPUTED = `appointment_own_follow_up(
  a.follow_up_date, a.biomarkers, a.healthray_follow_up, a.appointment_date,
  a.doctor_id, a.doctor_name)`;

const MONDAY_ROWS = `
  SELECT a.id FROM appointments a
   WHERE EXTRACT(ISODOW FROM a.own_follow_up_date) = 1
     AND a.id > $1
   ORDER BY a.id
   LIMIT ${BATCH}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const { rows: summary } = await pool.query(
  `SELECT COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE a.own_follow_up_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date)::int AS upcoming
     FROM appointments a
    WHERE EXTRACT(ISODOW FROM a.own_follow_up_date) = 1
      AND a.own_follow_up_date IS DISTINCT FROM ${RECOMPUTED}`,
);
console.log(
  `${summary[0].total} follow-up date(s) moved from Sunday to Monday that go back to Sunday, ${summary[0].upcoming} upcoming`,
);

if (!APPLY) {
  const { rows } = await pool.query(
    `SELECT a.file_no, a.doctor_name, a.own_follow_up_date::text AS monday, ${RECOMPUTED}::text AS sunday
       FROM appointments a
      WHERE EXTRACT(ISODOW FROM a.own_follow_up_date) = 1
        AND a.own_follow_up_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        AND a.own_follow_up_date IS DISTINCT FROM ${RECOMPUTED}
      ORDER BY a.own_follow_up_date, a.id
      LIMIT 10`,
  );
  console.table(rows);
  console.log("dry run — pass --apply to write");
  await pool.end();
  process.exit(0);
}

let lastId = 0;
let done = 0;
for (let batch = 1; ; batch++) {
  const { rows: ids } = await pool.query(MONDAY_ROWS, [lastId]);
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
  console.log(`batch ${batch}: checked ${ids.length}, moved back ${rowCount} (total ${done})`);
  await sleep(PAUSE_MS);
}
console.log(`done — ${done} follow-up date(s) moved back to Sunday`);
await pool.end();
