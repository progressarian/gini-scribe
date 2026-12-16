import "../loadEnv.js";
import pool from "../config/db.js";
import { logAppointmentEvent } from "../services/appointmentHistory.js";

const APPLY = process.argv.includes("--apply");
const REASON = "This slot is full. We no longer book over the limit. Choose another slot.";
const ACTOR = { id: null, name: "Over-limit requests closed" };

const PENDING_SQL = `
  SELECT ba.id, ba.appointment_id, ba.appointment_date::text AS date, ba.slot_label, d.name AS doctor,
         (a.appointment_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
           AND COALESCE(a.status, '') NOT IN
               ('completed', 'seen', 'in_visit', 'in-progress', 'checkedin', 'cancelled', 'no_show')) AS upcoming
    FROM booking_approvals ba
    JOIN appointments a ON a.id = ba.appointment_id
    LEFT JOIN doctors d ON d.id = ba.doctor_id
   WHERE ba.status = 'pending'
   ORDER BY ba.appointment_date, ba.id
   LIMIT 100`;

async function rejectOne(client, request) {
  const { rowCount } = await client.query(
    `UPDATE booking_approvals SET status = 'rejected', decided_at = NOW(), reason = $2
      WHERE id = $1 AND status = 'pending'`,
    [request.id, REASON],
  );
  if (!rowCount) return false;
  if (request.upcoming) {
    const before = await client.query(
      "SELECT time_slot FROM appointments WHERE id = $1 FOR UPDATE",
      [request.appointment_id],
    );
    await client.query(
      "UPDATE appointments SET time_slot = NULL, updated_at = NOW() WHERE id = $1",
      [request.appointment_id],
    );
    await logAppointmentEvent(client, {
      appointmentId: request.appointment_id,
      field: "time_slot",
      label: "Time Slot",
      oldValue: before.rows[0]?.time_slot,
      newValue: null,
      actor: ACTOR,
    });
  }
  await logAppointmentEvent(client, {
    appointmentId: request.appointment_id,
    field: "booking_approval",
    label: "Over-limit approval",
    oldValue: "Pending approval",
    newValue: `Rejected: ${REASON}`,
    actor: ACTOR,
  });
  return true;
}

const { rows } = await pool.query(PENDING_SQL);
console.table(rows);
const client = await pool.connect();
let rejected = 0;
try {
  for (const request of rows) {
    await client.query("BEGIN");
    const done = await rejectOne(client, request);
    await client.query(APPLY ? "COMMIT" : "ROLLBACK");
    if (done) rejected += 1;
  }
} catch (e) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`Stopped after ${rejected}:`, e.message);
  process.exitCode = 1;
} finally {
  client.release();
}
const cleared = rows.filter((r) => r.upcoming).length;
console.log(
  `${APPLY ? "Rejected" : "Dry run, would reject"} ${rejected} of ${rows.length}; time slot cleared on ${cleared} upcoming bookings.`,
);
await pool.end();
