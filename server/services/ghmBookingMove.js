import pool from "../config/db.js";
import { IST_TODAY } from "./ghmDayWindow.js";
import { advanceStatus } from "./giniflow/statusEngine.js";

const NOT_MOVABLE_STATUSES = [
  "completed",
  "seen",
  "in_visit",
  "in-progress",
  "checkedin",
  "cancelled",
  "no_show",
];

const FLOOR_NOT_STARTED = ["booked", "confirmed", "cancelled", "no_show"];

export const UPCOMING_BOOKING_SQL = (a = "a") => `(
  ${a}.appointment_date IS NOT NULL
  AND ${a}.appointment_date >= ${IST_TODAY}
  AND COALESCE(${a}.status, '') NOT IN (${NOT_MOVABLE_STATUSES.map((s) => `'${s}'`).join(", ")})
  AND COALESCE(${a}.booking_status, '') <> 'cancelled'
  AND NOT EXISTS (
    SELECT 1 FROM giniflow_visits gv
     WHERE gv.patient_id = ${a}.patient_id
       AND gv.visit_date = ${a}.appointment_date
       AND gv.current_status NOT IN (${FLOOR_NOT_STARTED.map((s) => `'${s}'`).join(", ")})))`;

const MOVABLE_SQL = `
  SELECT ${UPCOMING_BOOKING_SQL("a")} AS movable
    FROM appointments a
   WHERE a.id = $1`;

export async function bookingMoveFor(appointmentId, body, db = pool) {
  if (!("preferred_date" in body) || "appointment_date" in body) return null;
  const date = String(body.preferred_date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  if (date < today) return null;
  const { rows } = await db.query(MOVABLE_SQL, [appointmentId]);
  if (!rows[0]?.movable) return null;
  const move = { appointment_date: date };
  const slot = String(body.preferred_time_slot || "").trim();
  if (slot && !("time_slot" in body)) move.time_slot = slot;
  const doctor = String(body.preferred_doctor || "").trim();
  if (doctor && !("doctor_name" in body)) move.doctor_name = doctor;
  return move;
}

const STRANDED_VISIT_SQL = `
  SELECT v.id
    FROM giniflow_visits v
   WHERE v.appointment_id = $1
     AND v.visit_date = $2::date
     AND v.current_status IN ('booked', 'confirmed')
     AND NOT EXISTS (
       SELECT 1 FROM appointments o
        WHERE o.patient_id = v.patient_id
          AND o.appointment_date = v.visit_date
          AND o.id <> $1
          AND COALESCE(o.status, '') NOT IN ('cancelled', 'no_show')
          AND COALESCE(o.booking_status, '') <> 'cancelled')`;

export async function releaseMovedFloorVisit(appointmentId, fromDate, toDate, db = pool) {
  const from = String(fromDate || "").slice(0, 10);
  if (!from || from === String(toDate || "").slice(0, 10)) return 0;
  const { rows } = await db.query(STRANDED_VISIT_SQL, [appointmentId, from]);
  let released = 0;
  for (const { id } of rows) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await advanceStatus(client, {
        visitId: id,
        toStatus: "cancelled",
        actorRole: "system",
        meta: {
          source: "ghm",
          reason: "appointment_moved",
          appointment_id: appointmentId,
          to: toDate,
        },
      });
      await client.query(
        "UPDATE giniflow_visits SET appointment_id = NULL, updated_at = NOW() WHERE id = $1",
        [id],
      );
      await client.query("COMMIT");
      released += 1;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
  return released;
}
