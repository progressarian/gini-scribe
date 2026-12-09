import "../loadEnv.js";
import pool from "../config/db.js";
import {
  IST_TODAY,
  preferredSetAt,
  preferredSetBy,
  preferredSuperseded,
} from "../services/ghmDayWindow.js";
import { syncSheetBooking } from "../services/ghmSheetBooking.js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const onlyDate = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) || null;
const BATCH = 25;

const { rows: activity } = await pool.query(
  `SELECT count(*)::int AS n FROM pg_stat_activity WHERE state = 'active' AND query_start < now() - interval '30 seconds'`,
);
if (activity[0].n > 5) {
  console.log(`Database busy (${activity[0].n} long-running queries). Try again later.`);
  process.exit(1);
}

const { rows } = await pool.query(
  `SELECT DISTINCT ON (a.patient_id)
          a.id, a.patient_id, a.file_no, a.patient_name, a.preferred_date::text AS date,
          a.preferred_time_slot AS slot, ${preferredSetBy("a")} AS set_by
     FROM appointments a
    WHERE a.patient_id IS NOT NULL
      AND COALESCE(a.booking_status, '') = 'booked'
      AND COALESCE(a.status, '') <> 'cancelled'
      AND COALESCE(a.call_status, '') <> 'cancelled'
      AND NULLIF(TRIM(a.preferred_time_slot), '') IS NOT NULL
      AND a.preferred_date >= ${IST_TODAY}
      AND ($1::date IS NULL OR a.preferred_date = $1::date)
      AND (a.appointment_date < ${IST_TODAY}
           OR COALESCE(a.status, '') IN ('completed', 'seen', 'in_visit', 'in-progress'))
      AND NOT ${preferredSuperseded("a")}
      AND NOT EXISTS (
        SELECT 1 FROM appointments b
         WHERE b.patient_id = a.patient_id
           AND b.appointment_date = a.preferred_date
           AND COALESCE(b.status, '') NOT IN ('cancelled', 'no_show')
           AND COALESCE(b.booking_status, '') <> 'cancelled')
    ORDER BY a.patient_id, ${preferredSetAt("a")} DESC`,
  [onlyDate],
);

console.log(
  `${rows.length} sheet booking(s) without an appointment row${onlyDate ? ` on ${onlyDate}` : " (today onward)"}:`,
);
for (const r of rows)
  console.log(
    `  ${r.date}  ${r.slot.padEnd(16)} ${r.file_no || "-"}  ${r.patient_name}  (set by ${r.set_by || "?"})`,
  );

if (!apply) {
  console.log("\nDry run — nothing written. Re-run with --apply to create the rows.");
  await pool.end();
  process.exit(0);
}

let created = 0;
for (let i = 0; i < rows.length; i += BATCH) {
  for (const r of rows.slice(i, i + BATCH)) {
    const id = await syncSheetBooking(r.id, {
      id: null,
      name: r.set_by || "Sheet booking backfill",
    });
    if (id) created++;
  }
  console.log(
    `batch ${i / BATCH + 1}: ${Math.min(i + BATCH, rows.length)}/${rows.length} processed, ${created} created`,
  );
  await new Promise((res) => setTimeout(res, 500));
}
await pool.end();
