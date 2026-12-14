import "../loadEnv.js";
import pool from "../config/db.js";
import { IST_TODAY } from "../services/ghmDayWindow.js";
import { UPCOMING_BOOKING_SQL, releaseMovedFloorVisit } from "../services/ghmBookingMove.js";
import { logAppointmentEvent } from "../services/appointmentHistory.js";
import { REPORTING_MAP } from "../services/ghmSheetBooking.js";
import { buildWhatsappMessage } from "../routes/ghm-appointments.js";

const apply = process.argv.includes("--apply");
const ACTOR = { id: null, name: "Preferred date sync" };

const MISMATCH_SQL = `
  a.preferred_date IS NOT NULL
  AND a.preferred_date >= ${IST_TODAY}
  AND a.preferred_date <> a.appointment_date
  AND ${UPCOMING_BOOKING_SQL("a")}`;

const PENDING_SQL = `
  SELECT a.id, a.file_no, a.patient_name, a.visit_type,
         a.appointment_date::text AS from_date, a.preferred_date::text AS to_date,
         a.time_slot, a.doctor_name,
         COALESCE(NULLIF(TRIM(a.preferred_time_slot), ''), a.time_slot) AS to_slot,
         COALESCE(NULLIF(TRIM(a.preferred_doctor), ''), a.doctor_name) AS to_doctor
    FROM appointments a
   WHERE ${MISMATCH_SQL}
   ORDER BY a.appointment_date, a.id`;

async function moveOne(client, row) {
  const msg = buildWhatsappMessage({
    patient_name: row.patient_name,
    doctor_name: row.to_doctor,
    appointment_date: row.to_date,
    time_slot: row.to_slot,
    visit_type: row.visit_type,
  });
  const { rowCount } = await client.query(
    `UPDATE appointments a
        SET appointment_date = a.preferred_date, time_slot = $2, doctor_name = $3,
            reporting_time_slot = $4, whatsapp_message = $5, additional_whatsapp_msg = $6,
            updated_at = NOW()
      WHERE a.id = $1 AND ${MISMATCH_SQL}`,
    [
      row.id,
      row.to_slot,
      row.to_doctor,
      REPORTING_MAP[row.to_slot] || row.to_slot,
      msg.whatsapp_message,
      msg.additional_whatsapp_msg,
    ],
  );
  if (!rowCount) return false;
  const changes = [
    ["appointment_date", "Appointment Date", row.from_date, row.to_date],
    ["time_slot", "Time Slot", row.time_slot, row.to_slot],
    ["doctor_name", "Assigned Doctor", row.doctor_name, row.to_doctor],
  ].filter(([, , before, after]) => (before || "") !== (after || ""));
  for (const [field, label, oldValue, newValue] of changes) {
    await logAppointmentEvent(client, {
      appointmentId: row.id,
      field,
      label,
      oldValue,
      newValue,
      actor: ACTOR,
    });
  }
  return true;
}

const { rows: busy } = await pool.query(
  `SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE state = 'active' AND query_start < now() - interval '30 seconds'`,
);
if (busy[0].n > 5) {
  console.log(`Database busy (${busy[0].n} long-running queries). Try again later.`);
  await pool.end();
  process.exit(1);
}

const { rows } = await pool.query(PENDING_SQL);
console.log(
  `${apply ? "APPLY" : "DRY RUN"} — ${rows.length} upcoming booking(s) whose preferred date differs:`,
);
for (const r of rows)
  console.log(
    `  #${r.id} ${r.file_no || "-"} ${r.from_date} → ${r.to_date}  ${r.to_slot || "(no slot)"}  ${r.to_doctor}`,
  );

const client = await pool.connect();
let moved = 0;
let released = 0;
try {
  for (const row of rows) {
    await client.query("BEGIN");
    const done = await moveOne(client, row);
    if (!apply) {
      await client.query("ROLLBACK");
      if (done) moved++;
      continue;
    }
    await client.query("COMMIT");
    if (!done) continue;
    moved++;
    released += await releaseMovedFloorVisit(row.id, row.from_date, row.to_date);
    console.log(`  moved #${row.id} (${moved}/${rows.length}), floor visits released: ${released}`);
    await new Promise((res) => setTimeout(res, 200));
  }
  console.log(
    apply
      ? `${moved} booking(s) moved, ${released} stale floor visit(s) cancelled.`
      : `Dry run rolled back — ${moved} would move. Re-run with --apply to write.`,
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
