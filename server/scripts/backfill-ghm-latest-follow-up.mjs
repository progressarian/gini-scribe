import "../loadEnv.js";
import pool from "../config/db.js";
import { announceFollowUp, followLatestPlan } from "../services/giniflow/ghmFollowUp.js";

const apply = process.argv.includes("--apply");
const BATCH = 100;
const PAUSE_MS = 500;

const PENDING_SQL = `
  SELECT latest.visit_id, latest.side
    FROM (
      SELECT DISTINCT ON (v.patient_id, COALESCE(c.doctor_id, v.assigned_doctor_id))
             v.id AS visit_id, c.side, v.visit_date, cp.next_visit_date
        FROM giniflow_care_plans cp
        JOIN giniflow_visits v ON v.id = cp.visit_id
        LEFT JOIN giniflow_visit_consults c ON c.id = cp.consult_id
       WHERE v.current_status NOT IN ('cancelled', 'no_show')
         AND NOT COALESCE(v.is_demo, FALSE)
         AND (c.consultation_id IS NOT NULL
              OR EXISTS (SELECT 1 FROM giniflow_visit_events e
                          WHERE e.visit_id = v.id AND e.meta ? 'consultation_id'))
       ORDER BY v.patient_id, COALESCE(c.doctor_id, v.assigned_doctor_id), v.visit_date DESC
    ) latest
   WHERE latest.next_visit_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
   ORDER BY latest.visit_date, latest.visit_id, latest.side`;

const { rows: busy } = await pool.query(
  `SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE state = 'active' AND query_start < now() - interval '30 seconds'`,
);
if (busy[0].n > 5) {
  console.log(`Database busy (${busy[0].n} long-running queries). Try again later.`);
  await pool.end();
  process.exit(1);
}

const { rows: visits } = await pool.query(PENDING_SQL);
console.log(`${apply ? "APPLY" : "DRY RUN"}: ${visits.length} finalized visit(s) to check`);

const totals = { created: 0, dated: 0, cancelled: 0, cleared: 0 };

async function followOne(client, { visit_id: visitId, side }) {
  await client.query("BEGIN");
  const followed = await followLatestPlan(client, visitId, side);
  await client.query(apply ? "COMMIT" : "ROLLBACK");
  if (!followed) return;
  totals.created += Number(followed.created);
  totals.dated += Number(followed.dated);
  totals.cancelled += followed.cancelled.length;
  totals.cleared += followed.cleared.length;
  for (const { id, date } of followed.cancelled)
    console.log(`  booking #${id} on ${date} replaced by ${followed.nextDate}`);
  if (apply) await announceFollowUp(followed);
}

const client = await pool.connect();
try {
  for (let i = 0; i < visits.length; i += BATCH) {
    for (const visit of visits.slice(i, i + BATCH)) await followOne(client, visit);
    console.log(`  checked ${Math.min(i + BATCH, visits.length)}/${visits.length}`);
    if (i + BATCH < visits.length) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  console.log(
    `${apply ? "Done" : "Rolled back, nothing written"}: ${totals.created} walk-in row(s) added, ${totals.dated} follow-up date(s) saved, ${totals.cancelled} older booking(s) cancelled, ${totals.cleared} older preferred date(s) cleared.`,
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
