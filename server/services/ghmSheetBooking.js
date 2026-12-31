import { patientAgeSql } from "./patientAgeSql.js";
import pool from "../config/db.js";
import { IST_TODAY, NOT_LAB_ONLY } from "./ghmDayWindow.js";
import { slotFullFor } from "./slots/capacityGuard.js";
import { logAppointmentEvent, logBookingCreated } from "./appointmentHistory.js";

export const REPORTING_MAP = {
  "9:30 AM to 10 AM": "11:30 AM to 12 PM",
  "10 AM to 10:30 AM": "12 PM to 12:30 PM",
  "10:30 AM to 11 AM": "12:30 PM to 1 PM",
  "11 AM to 11:30 AM": "1 PM to 1:30 PM",
  "11:30 AM to 12 PM": "1:30 PM to 2 PM",
  "12 PM to 12:30 PM": "2 PM to 2:30 PM",
  "12:30 PM to 1 PM": "2:30 PM to 3 PM",
  "1 PM to 1:30 PM": "3 PM to 3:30 PM",
  "1:30 PM to 2 PM": "3:30 PM to 4 PM",
  "2 PM to 2:30 PM": "4 PM to 4:30 PM",
  "2:30 PM to 3 PM": "4:30 PM to 5 PM",
  "3 PM to 3:30 PM": "4:30 PM to 5 PM",
  "3:30 PM to 4 PM": "5 PM to 5:30 PM",
  "10 AM to 11 AM": "12 PM to 1 PM",
  "11 AM to 12 PM": "1 PM to 2 PM",
  "12 PM to 1 PM": "2 PM to 3 PM",
  "1 PM to 2 PM": "3 PM to 4 PM",
};

export const reportingSlotFor = (slot) => REPORTING_MAP[slot] || slot;

export const SHEET_BOOKING_SOURCE = "ghm_preferred";

export const SHEET_BOOKING_FIELDS = [
  "preferred_date",
  "preferred_time_slot",
  "preferred_doctor",
  "booking_status",
  "call_status",
  "status",
];

const PLAN_SQL = `
  SELECT a.id, a.patient_id, a.file_no, a.patient_name, a.phone, a.alt_phone, COALESCE(${patientAgeSql("p")}, a.age) AS age, a.sex,
         a.appointment_type, a.home_collection,
         COALESCE(a.patient_category, p.scheme_code) AS patient_category,
         COALESCE(NULLIF(TRIM(a.preferred_doctor), ''), a.doctor_name) AS doctor_name,
         a.preferred_date::text AS date,
         NULLIF(TRIM(a.preferred_time_slot), '') AS slot,
         (COALESCE(a.appointment_date < ${IST_TODAY}, FALSE)
           OR COALESCE(a.status, '') IN ('completed', 'seen', 'in_visit', 'in-progress')) AS past,
         (COALESCE(a.booking_status, '') = 'booked'
           AND COALESCE(a.status, '') <> 'cancelled'
           AND COALESCE(a.call_status, '') <> 'cancelled'
           AND COALESCE(a.preferred_date >= ${IST_TODAY}, FALSE)
           AND NULLIF(TRIM(a.preferred_time_slot), '') IS NOT NULL) AS live
    FROM appointments a
    LEFT JOIN patients p ON p.id = a.patient_id
   WHERE a.id = $1`;

const MANAGED_SQL = `
  SELECT id, appointment_date::text AS date, time_slot, doctor_name, status
    FROM appointments
   WHERE patient_id = $1
     AND source = '${SHEET_BOOKING_SOURCE}'
     AND healthray_id IS NULL
     AND status IN ('scheduled', 'cancelled')
     AND checked_in_at IS NULL
     AND appointment_date >= ${IST_TODAY}
   ORDER BY (status = 'scheduled') DESC, id`;

const BOOKED_ON_DATE_SQL = `
  SELECT id FROM appointments
   WHERE patient_id = $1
     AND appointment_date = $2::date
     AND COALESCE(status, '') NOT IN ('cancelled', 'no_show')
     AND COALESCE(booking_status, '') <> 'cancelled'
     AND ${NOT_LAB_ONLY("appointments")}`;

const UNIQUE_VIOLATION = "23505";

async function cancelOne(db, id) {
  await db.query("SAVEPOINT sheet_cancel");
  try {
    await db.query(
      `UPDATE appointments SET status = 'cancelled', booking_status = 'cancelled', updated_at = NOW()
        WHERE id = $1`,
      [id],
    );
    await db.query("RELEASE SAVEPOINT sheet_cancel");
    return true;
  } catch (e) {
    await db.query("ROLLBACK TO SAVEPOINT sheet_cancel");
    if (e.code !== UNIQUE_VIOLATION) throw e;
    await db.query("DELETE FROM appointments WHERE id = $1", [id]);
    return false;
  }
}

async function cancelManaged(db, rows, actor) {
  for (const row of rows.filter((r) => r.status === "scheduled")) {
    if (!(await cancelOne(db, row.id))) continue;
    await logAppointmentEvent(db, {
      appointmentId: row.id,
      field: "booking_status",
      label: "Booking Status",
      oldValue: "booked",
      newValue: "cancelled",
      actor,
    });
  }
}

async function moveManaged(db, row, plan, actor) {
  await db.query(
    `UPDATE appointments
        SET appointment_date = $2::date, time_slot = $3, reporting_time_slot = $4,
            doctor_name = $5, status = 'scheduled', booking_status = 'booked', updated_at = NOW()
      WHERE id = $1`,
    [row.id, plan.date, plan.slot, reportingSlotFor(plan.slot), plan.doctor_name],
  );
  const changes = [
    [
      "booking_status",
      "Booking Status",
      row.status === "cancelled" ? "cancelled" : "booked",
      "booked",
    ],
    ["appointment_date", "Appointment Date", row.date, plan.date],
    ["time_slot", "Time Slot", row.time_slot, plan.slot],
    ["doctor_name", "Doctor", row.doctor_name, plan.doctor_name],
  ].filter(([, , before, after]) => (before || "") !== (after || ""));
  for (const [field, label, oldValue, newValue] of changes) {
    await logAppointmentEvent(db, {
      appointmentId: row.id,
      field,
      label,
      oldValue,
      newValue,
      actor,
    });
  }
  return changes.length ? row.id : null;
}

async function insertBooking(db, plan, actor) {
  const { rows } = await db.query(
    `INSERT INTO appointments (
       patient_id, patient_name, file_no, phone, alt_phone, age, sex, doctor_name,
       appointment_date, time_slot, reporting_time_slot, visit_type, appointment_type,
       booking_source, booked_by_name, booking_date, home_collection, patient_category,
       is_walkin, status, booking_status, source
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, $11, 'Follow-Up', $12,
       'OBT', $13, ${IST_TODAY}, COALESCE($14, FALSE), $15,
       FALSE, 'scheduled', 'booked', '${SHEET_BOOKING_SOURCE}'
     ) RETURNING *`,
    [
      plan.patient_id,
      plan.patient_name,
      plan.file_no,
      plan.phone,
      plan.alt_phone,
      plan.age,
      plan.sex,
      plan.doctor_name,
      plan.date,
      plan.slot,
      reportingSlotFor(plan.slot),
      plan.appointment_type,
      actor.name || null,
      plan.home_collection,
      plan.patient_category,
    ],
  );
  await logBookingCreated(db, rows[0], actor);
  return rows[0].id;
}

async function reconcile(db, plan, actor, wasLive) {
  if (!plan.live && !wasLive) return null;
  const managed = (await db.query(MANAGED_SQL, [plan.patient_id])).rows;
  if (!plan.live) {
    await cancelManaged(db, managed, actor);
    return null;
  }
  const booked = (await db.query(BOOKED_ON_DATE_SQL, [plan.patient_id, plan.date])).rows;
  const managedIds = new Set(managed.map((row) => row.id));
  if (booked.some((b) => !managedIds.has(b.id))) {
    await cancelManaged(db, managed, actor);
    return null;
  }
  const target = managed.find((row) => booked.some((b) => b.id === row.id)) || managed[0];
  await cancelManaged(
    db,
    managed.filter((row) => row !== target),
    actor,
  );
  if (target) return moveManaged(db, target, plan, actor);
  return insertBooking(db, plan, actor);
}

export async function sheetBookingLive(appointmentId, db = pool) {
  const plan = (await db.query(PLAN_SQL, [appointmentId])).rows[0];
  return Boolean(plan?.past && plan.live);
}

const trimmed = (value) => String(value ?? "").trim();

const SHEET_PLAN_ROW_SQL = `
  SELECT patient_id, file_no, doctor_name, preferred_doctor, preferred_time_slot,
         preferred_date::text AS preferred_date, booking_status, call_status, status,
         own_follow_up_date::text AS follow_up_date
    FROM appointments WHERE id = $1`;

const bookedPlan = (row) => ({
  doctorName: trimmed(row.preferred_doctor) || row.doctor_name,
  date: trimmed(row.preferred_date).slice(0, 10),
  slot: trimmed(row.preferred_time_slot),
  live:
    row.booking_status === "booked" &&
    row.status !== "cancelled" &&
    row.call_status !== "cancelled" &&
    !!trimmed(row.preferred_date) &&
    !!trimmed(row.preferred_time_slot),
});

export async function sheetBookingFull(appointmentId, changes, db = pool) {
  if (!SHEET_BOOKING_FIELDS.some((k) => k in changes)) return null;
  const current = (await db.query(PLAN_SQL, [appointmentId])).rows[0];
  if (!current?.past || !current.patient_id) return null;
  const row = (await db.query(SHEET_PLAN_ROW_SQL, [appointmentId])).rows[0];
  const before = bookedPlan(row);
  const next = { ...row, ...changes };
  const slotPickedForFollowUp =
    trimmed(changes.preferred_time_slot) && !trimmed(next.preferred_date) && row.follow_up_date;
  const after = bookedPlan(
    slotPickedForFollowUp ? { ...next, preferred_date: row.follow_up_date } : next,
  );
  const unchanged =
    before.live && ["doctorName", "date", "slot"].every((k) => before[k] === after[k]);
  if (!after.live || unchanged) return null;
  const managed = (await db.query(MANAGED_SQL, [current.patient_id])).rows;
  const booked = (await db.query(BOOKED_ON_DATE_SQL, [current.patient_id, after.date])).rows;
  if (booked.some((b) => !managed.some((m) => m.id === b.id))) return null;
  const own = managed.find((m) => booked.some((b) => b.id === m.id));
  return slotFullFor(
    { ...after, patientId: current.patient_id, fileNo: row.file_no, appointmentId: own?.id },
    { client: db },
  );
}

export async function syncSheetBooking(
  appointmentId,
  actor = {},
  { wasLive = false, db = pool } = {},
) {
  const plan = (await db.query(PLAN_SQL, [appointmentId])).rows[0];
  if (!plan?.past || !plan.patient_id) return null;
  if (!plan.live && !wasLive) return null;
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('ghm_sheet_booking'), $1)", [
      plan.patient_id,
    ]);
    const fresh = (await client.query(PLAN_SQL, [appointmentId])).rows[0];
    const changedId = await reconcile(client, fresh, actor, wasLive);
    await client.query("COMMIT");
    return changedId;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
