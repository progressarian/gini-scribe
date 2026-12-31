import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { NEW_FOLLOW_UP_ACTOR, logAppointmentEvent } from "../appointmentHistory.js";
import { NOT_LAB_ONLY, preferredSetAt } from "../ghmDayWindow.js";
import { releaseMovedFloorVisit } from "../ghmBookingMove.js";
import { signalGhm } from "../ghmLive.js";
import { consultKey } from "./consultScope.js";
import { consultsOf } from "./visitConsults.js";

export const WALK_IN_SOURCE = "giniflow_walkin";

const UNIQUE_VIOLATION = "23505";

const doctorOf = (a, name = `${a}.doctor_name`) =>
  `COALESCE(resolve_doctor_id(${name}), ${a}.doctor_id)`;

const PREFERRED_DOCTOR = "COALESCE(NULLIF(TRIM(a.preferred_doctor), ''), a.doctor_name)";

const PLANNED_FIELDS = `('booking_created', 'appointment_date', 'time_slot', 'preferred_date',
  'preferred_time_slot', 'booking_status')`;

const plannedAt = (a) => `COALESCE(
  (SELECT MAX(pl.changed_at) FROM appointment_change_log pl
    WHERE pl.appointment_id = ${a}.id AND pl.field IN ${PLANNED_FIELDS}),
  ${a}.created_at
)`;

const VISIT_SQL = (key) => `
  SELECT v.patient_id, v.visit_date::text AS visit_date, v.appointment_id, v.assigned_doctor_id,
         cp.next_visit_date::text AS next_visit_date,
         COALESCE($2::int,
           (SELECT (e.meta->>'consultation_id')::int FROM giniflow_visit_events e
             WHERE e.visit_id = v.id AND e.meta ? 'consultation_id'
             ORDER BY e.occurred_at DESC LIMIT 1)) AS consultation_id
    FROM giniflow_visits v
    LEFT JOIN giniflow_care_plans cp ON cp.visit_id = v.id${key.only("cp")}
   WHERE v.id = $1`;

async function finalizedPlan(client, visitId, side) {
  const pair = await consultsOf(client, visitId);
  const key = await consultKey(client, visitId, side ?? undefined);
  if (key.shared) return null;
  const consult = pair?.[key.side] ?? null;
  if (consult && (consult.status !== "done" || !consult.consultation_id)) return null;
  const { rows } = await client.query(VISIT_SQL(key), [visitId, consult?.consultation_id ?? null]);
  const visit = rows[0];
  if (!visit?.consultation_id) return null;
  const { rows: signed } = await client.query(
    `SELECT con_doctor_id, created_at FROM consultations WHERE id = $1`,
    [visit.consultation_id],
  );
  if (!signed.length) return null;
  const doctorId = consult?.doctor_id ?? visit.assigned_doctor_id ?? signed[0].con_doctor_id;
  if (!doctorId) return null;
  return {
    patientId: visit.patient_id,
    visitDate: visit.visit_date,
    nextDate: visit.next_visit_date,
    linkedId: consult?.appointment_id ?? (consult ? null : visit.appointment_id),
    doctorId,
    finalizedAt: signed[0].created_at,
  };
}

async function visitAppointment(client, plan) {
  const { rows } = await client.query(
    `SELECT a.id FROM appointments a
      WHERE a.patient_id = $1
        AND a.appointment_date = $2::date
        AND COALESCE(a.status, '') NOT IN ('cancelled', 'no_show')
        AND ${NOT_LAB_ONLY("a")}
        AND (a.id = $3 OR ${doctorOf("a")} = $4)
      ORDER BY (a.id = $3) DESC NULLS LAST, a.id DESC
      LIMIT 1`,
    [plan.patientId, plan.visitDate, plan.linkedId, plan.doctorId],
  );
  return rows[0]?.id ?? null;
}

async function addWalkInAppointment(client, plan) {
  const { rows } = await client.query(
    `INSERT INTO appointments
       (patient_id, patient_name, file_no, phone, alt_phone, age, sex, patient_category,
        doctor_id, doctor_name, appointment_date, visit_type, is_walkin, status, source)
     SELECT p.id, p.name, p.file_no, p.phone, p.alt_phone, ${patientAgeSql("p")}, p.sex, p.scheme_code,
            d.id, d.name, $2::date, 'New', TRUE, 'completed', '${WALK_IN_SOURCE}'
       FROM patients p, doctors d
      WHERE p.id = $1 AND d.id = $3
     RETURNING id`,
    [plan.patientId, plan.visitDate, plan.doctorId],
  );
  return rows[0]?.id ?? null;
}

const nextOpenDate = async (client, plan) =>
  (
    await client.query(
      `SELECT doctor_skip_off_days($1::date, d.id, d.name)::text AS day FROM doctors d WHERE d.id = $2`,
      [plan.nextDate, plan.doctorId],
    )
  ).rows[0].day;

const logRetired = (client, appointmentId, field, label, oldValue, newValue = null) =>
  logAppointmentEvent(client, {
    appointmentId,
    field,
    label,
    oldValue,
    newValue,
    actor: NEW_FOLLOW_UP_ACTOR,
  });

async function cancelBooking(client, id) {
  await client.query("SAVEPOINT retire_booking");
  try {
    await client.query(
      `UPDATE appointments SET status = 'cancelled', booking_status = 'cancelled', updated_at = NOW()
        WHERE id = $1`,
      [id],
    );
  } catch (e) {
    await client.query("ROLLBACK TO SAVEPOINT retire_booking");
    if (e.code !== UNIQUE_VIOLATION) throw e;
    await client.query(
      `UPDATE appointments SET booking_status = 'cancelled', updated_at = NOW() WHERE id = $1`,
      [id],
    );
  }
  await client.query("RELEASE SAVEPOINT retire_booking");
}

async function cancelOlderBookings(client, plan, keepDates) {
  const { rows } = await client.query(
    `SELECT a.id, a.appointment_date::text AS date, a.booking_status
       FROM appointments a
      WHERE a.patient_id = $1
        AND a.appointment_date > $2::date
        AND a.appointment_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        AND a.appointment_date <> ALL($3::date[])
        AND COALESCE(NULLIF(a.status, ''), 'scheduled') IN ('scheduled', 'pending')
        AND COALESCE(a.booking_status, '') <> 'cancelled'
        AND a.checked_in_at IS NULL
        AND LOWER(TRIM(COALESCE(a.appointment_type, ''))) <> 'online'
        AND ${NOT_LAB_ONLY("a")}
        AND ${doctorOf("a")} = $4
        AND ${plannedAt("a")} < $5
      FOR UPDATE OF a`,
    [plan.patientId, plan.visitDate, keepDates, plan.doctorId, plan.finalizedAt],
  );
  for (const row of rows) {
    await cancelBooking(client, row.id);
    await logRetired(
      client,
      row.id,
      "booking_status",
      "Booking Status",
      row.booking_status || "booked",
      "cancelled",
    );
  }
  return rows.map(({ id, date }) => ({ id, date }));
}

async function clearOlderPreferred(client, plan, keepDates) {
  const { rows } = await client.query(
    `SELECT a.id, a.booking_status, a.preferred_date::text AS preferred_date,
            a.preferred_time_slot, a.preferred_doctor
       FROM appointments a
      WHERE a.patient_id = $1
        AND a.preferred_date > $2::date
        AND a.preferred_date <> ALL($3::date[])
        AND ${NOT_LAB_ONLY("a")}
        AND LOWER(TRIM(COALESCE(a.appointment_type, ''))) <> 'online'
        AND ${doctorOf("a", PREFERRED_DOCTOR)} = $4
        AND ${preferredSetAt("a")} < $5
      FOR UPDATE OF a`,
    [plan.patientId, plan.visitDate, keepDates, plan.doctorId, plan.finalizedAt],
  );
  for (const row of rows) {
    await client.query(
      `UPDATE appointments
          SET booking_status = NULLIF(booking_status, 'booked'), preferred_date = NULL,
              preferred_time_slot = NULL, preferred_doctor = NULL, updated_at = NOW()
        WHERE id = $1`,
      [row.id],
    );
    if (row.booking_status === "booked")
      await logRetired(client, row.id, "booking_status", "Booking Status", "booked");
    await logRetired(client, row.id, "preferred_date", "Preferred Date", row.preferred_date);
    if (row.preferred_time_slot)
      await logRetired(
        client,
        row.id,
        "preferred_time_slot",
        "Preferred Time",
        row.preferred_time_slot,
      );
    if (row.preferred_doctor)
      await logRetired(
        client,
        row.id,
        "preferred_doctor",
        "Preferred Doctor",
        row.preferred_doctor,
      );
  }
  return rows.map((row) => row.id);
}

const saveFollowUpDate = async (client, appointmentId, date) =>
  (
    await client.query(
      `UPDATE appointments SET follow_up_date = $2::date, updated_at = NOW()
        WHERE id = $1 AND follow_up_date IS DISTINCT FROM $2::date`,
      [appointmentId, date],
    )
  ).rowCount > 0;

export async function followLatestPlan(client, visitId, side = null) {
  const plan = await finalizedPlan(client, visitId, side);
  if (!plan) return null;
  let appointmentId = await visitAppointment(client, plan);
  if (!plan.nextDate) {
    const dated = appointmentId ? await saveFollowUpDate(client, appointmentId, null) : false;
    return { ...plan, appointmentId, created: false, dated, cancelled: [], cleared: [] };
  }
  const keepDates = [plan.nextDate, await nextOpenDate(client, plan)];
  const cleared = await clearOlderPreferred(client, plan, keepDates);
  const cancelled = await cancelOlderBookings(client, plan, keepDates);
  const created = !appointmentId;
  if (created) appointmentId = await addWalkInAppointment(client, plan);
  const dated = await saveFollowUpDate(client, appointmentId, plan.nextDate);
  return { ...plan, appointmentId, created, dated, cancelled, cleared };
}

export async function followLatestPlanSafely(client, visitId, side = null) {
  await client.query("SAVEPOINT ghm_follow_up");
  try {
    const followed = await followLatestPlan(client, visitId, side);
    await client.query("RELEASE SAVEPOINT ghm_follow_up");
    return followed;
  } catch (e) {
    await client.query("ROLLBACK TO SAVEPOINT ghm_follow_up");
    console.error(`[ghm follow-up] visit ${visitId}: ${e.message}`);
    return null;
  }
}

export async function announceFollowUp(followed, db = pool) {
  if (!followed) return;
  const { appointmentId, patientId, nextDate, cancelled, cleared, created, dated } = followed;
  for (const { id, date } of cancelled) {
    try {
      await releaseMovedFloorVisit(id, date, nextDate, db);
    } catch (e) {
      console.error(`[ghm follow-up] floor visit release for appointment ${id}: ${e.message}`);
    }
  }
  const changed = [...new Set([...cancelled.map((c) => c.id), ...cleared])];
  if (created || dated) changed.push(appointmentId);
  for (const id of changed) await signalGhm({ kind: "booking", appointmentId: id, patientId });
}
