import { patientAgeSql } from "../patientAgeSql.js";
import { slotStartTime } from "../../../shared/slotHour.js";
import { LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { NOT_A_MARKER_SQL } from "../../../shared/giniflowStatus.js";
import pool from "../../config/db.js";
import { bookingSlot, confirmedOnDay, dayWindowWhere } from "../ghmDayWindow.js";
import { PATIENT_SEARCH_SQL, RECENT_CONSULT_SQL, patientSearchParams } from "./stepSql.js";
import { advanceStatus, IST_TODAY } from "./statusEngine.js";
import { syncConsultsSafely } from "./visitConsults.js";

export const EXPECTED_STATUSES = ["booked", "confirmed"];

const ARRIVED_APPOINTMENT_STATUSES = ["checkedin", "in_visit", "completed", "seen"];

const EXPECTED_SQL = EXPECTED_STATUSES.map((s) => `'${s}'`).join(", ");

const CONFIRMED_ROWS = `appointments a ${dayWindowWhere("a")}
  AND a.patient_id IS NOT NULL
  AND ${confirmedOnDay("a", "$1")}`;

export const CONFIRMED_PATIENT_SQL = (v) =>
  `${v}.patient_id IN (SELECT a.patient_id FROM ${CONFIRMED_ROWS})`;

const WORKED_ON_SQL = (v) => `(
  (${v}.appointment_id IS NULL AND ${v}.lab_site = 'home' AND ${v}.lab_site_at IS NOT NULL)
  OR EXISTS (SELECT 1 FROM giniflow_visit_events we
              WHERE we.visit_id = ${v}.id AND ${NOT_A_MARKER_SQL("we.status")}
                AND (we.actor_role <> 'system' OR we.meta->>'source' = 'giniflow'))
  OR EXISTS (SELECT 1 FROM bills wb WHERE wb.visit_id = ${v}.id AND wb.status <> 'cancelled')
  OR EXISTS (SELECT 1 FROM giniflow_lab_orders wo
              WHERE wo.visit_id = ${v}.id AND wo.sample_status <> 'cancelled'))`;

export const LISTED_AT_RECEPTION_SQL = (v) => `(
  ${v}.current_status NOT IN (${EXPECTED_SQL}, 'cancelled')
  OR (${v}.current_status IN (${EXPECTED_SQL}) AND ${CONFIRMED_PATIENT_SQL(v)})
  OR ${WORKED_ON_SQL(v)})`;

const CONFIRMED_WITH_VISIT_SQL = `
  SELECT DISTINCT ON (c.patient_id)
         c.id, c.patient_id, c.status, c.on_day, c.slot, doc.id AS doctor_id,
         v.id AS visit_id, v.current_status, v.appointment_id,
         to_char(v.appointment_time, 'HH24:MI') AS visit_time,
         (SELECT e.actor_role FROM giniflow_visit_events e
           WHERE e.visit_id = v.id AND ${NOT_A_MARKER_SQL("e.status")}
           ORDER BY e.seq DESC LIMIT 1) AS last_actor
    FROM (SELECT a.id, a.patient_id, a.status,
                 (a.appointment_date IS NOT DISTINCT FROM $1) AS on_day,
                 CASE WHEN a.appointment_date = $1 THEN ${bookingSlot("a")}
                      ELSE a.preferred_time_slot END AS slot,
                 CASE WHEN a.appointment_date = $1 THEN a.doctor_name
                      ELSE COALESCE(NULLIF(TRIM(a.preferred_doctor), ''), a.doctor_name)
                 END AS doctor_name
            FROM ${CONFIRMED_ROWS}) c
    JOIN patients p ON p.id = c.patient_id AND NOT COALESCE(p.is_blocked, FALSE)
    LEFT JOIN giniflow_visits v ON v.patient_id = c.patient_id AND v.visit_date = $1
    LEFT JOIN doctors doc
           ON lower(btrim(doc.name)) = lower(btrim(c.doctor_name))
          AND doc.role = 'consultant'
          AND COALESCE(doc.is_active, TRUE)
          AND lower(btrim(doc.name)) <> lower($2)
   ORDER BY c.patient_id, (c.id = v.appointment_id) DESC NULLS LAST, c.on_day DESC, c.id DESC`;

const cancelledBySystem = (row) =>
  row.current_status === "cancelled" &&
  row.last_actor === "system" &&
  row.on_day &&
  row.status === "scheduled";

async function matchBooking(client, row) {
  const time = slotStartTime(row.slot);
  const linked = row.appointment_id === row.id;
  const unlinked = row.appointment_id === null;
  if (!linked && !unlinked) return 0;
  const timeMoved = time && time.slice(0, 5) !== row.visit_time;
  if (!timeMoved && !(unlinked && row.on_day)) return 0;
  const { rowCount } = await client.query(
    `UPDATE giniflow_visits v
        SET appointment_time = COALESCE($2::time, v.appointment_time),
            appointment_id = CASE
              WHEN v.appointment_id IS NULL AND $4::boolean
                   AND NOT EXISTS (SELECT 1 FROM giniflow_visits held WHERE held.appointment_id = $3)
                THEN $3 ELSE v.appointment_id END,
            assigned_doctor_id = COALESCE(v.assigned_doctor_id, $5),
            updated_at = NOW()
      WHERE v.id = $1 AND v.current_status = ANY($6::text[])`,
    [row.visit_id, time, row.id, row.on_day, row.doctor_id, EXPECTED_STATUSES],
  );
  return rowCount;
}

async function bringBack(client, row) {
  await client.query("BEGIN");
  try {
    await advanceStatus(client, {
      visitId: row.visit_id,
      toStatus: "booked",
      actorRole: "system",
      meta: { source: "ghm", reason: "booking_confirmed_again", appointment_id: row.id },
    });
    await matchBooking(client, row);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

export async function followConfirmedBookings(client, day) {
  const { rows } = await client.query(CONFIRMED_WITH_VISIT_SQL, [day, LAB_ONLY_DOCTOR]);
  let updated = 0;
  for (const row of rows) {
    try {
      if (cancelledBySystem(row)) {
        await bringBack(client, row);
        updated += 1;
      } else if (EXPECTED_STATUSES.includes(row.current_status)) {
        updated += await matchBooking(client, row);
      }
    } catch (e) {
      console.error(`giniflow confirmed bookings: appointment ${row.id}: ${e.message}`);
    }
  }
  return updated;
}

export const notArrivedYet = (appt) =>
  !appt.visit_id && !ARRIVED_APPOINTMENT_STATUSES.includes(appt.status);

const AWAITED_SQL = `
  SELECT DISTINCT ON (c.patient_id)
         c.id AS appointment_id, c.patient_id, c.on_day, c.slot, c.doctor_name, c.visit_type,
         c.patient_category, c.home_collection, doc.id AS doctor_id,
         COALESCE(doc.short_name, doc.name) AS consultant_name,
         p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex, p.phone, p.id_pending,
         ${RECENT_CONSULT_SQL("c")} AS recent_consult
    FROM (SELECT a.id, a.id AS appointment_id, a.patient_id, a.visit_type, a.patient_category,
                 a.home_collection, a.status, $1::date AS visit_date,
                 (a.appointment_date IS NOT DISTINCT FROM $1) AS on_day,
                 CASE WHEN a.appointment_date = $1 THEN ${bookingSlot("a")}
                      ELSE a.preferred_time_slot END AS slot,
                 CASE WHEN a.appointment_date = $1 THEN a.doctor_name
                      ELSE COALESCE(NULLIF(TRIM(a.preferred_doctor), ''), a.doctor_name)
                 END AS doctor_name
            FROM ${CONFIRMED_ROWS}) c
    JOIN patients p ON p.id = c.patient_id AND NOT COALESCE(p.is_blocked, FALSE)
    LEFT JOIN doctors doc
           ON lower(btrim(doc.name)) = lower(btrim(c.doctor_name))
          AND doc.role = 'consultant'
          AND COALESCE(doc.is_active, TRUE)
          AND lower(btrim(doc.name)) <> lower($2)
   WHERE $1::date >= ${IST_TODAY}
     AND NOT EXISTS (SELECT 1 FROM giniflow_visits v
                      WHERE v.patient_id = c.patient_id AND v.visit_date = $1)
     AND NOT EXISTS (SELECT 1 FROM appointments seen
                      WHERE seen.patient_id = c.patient_id AND seen.appointment_date = $1
                        AND seen.status = ANY($3::text[]))
     AND NOT (c.on_day AND COALESCE(c.status, '') = 'no_show')
     AND ${PATIENT_SEARCH_SQL("p", "$4", "$5")}
   ORDER BY c.patient_id, c.on_day DESC, c.id DESC`;

export async function awaitedPatients(day, { q = "", db = pool } = {}) {
  const { term, digits } = patientSearchParams(q);
  const { rows } = await db.query(AWAITED_SQL, [
    day,
    LAB_ONLY_DOCTOR,
    ARRIVED_APPOINTMENT_STATUSES,
    term,
    digits,
  ]);
  return rows.map((row) => ({ ...row, time: slotStartTime(row.slot) }));
}

async function createVisit(client, day, row) {
  const appointmentId = row.on_day ? row.appointment_id : null;
  await client.query(
    `UPDATE giniflow_visits SET appointment_id = NULL
      WHERE appointment_id = $1 AND visit_date <> $2::date
        AND current_status IN ('no_show', 'cancelled')`,
    [appointmentId, day],
  );
  const { rows } = await client.query(
    `INSERT INTO giniflow_visits
       (patient_id, visit_date, appointment_id, appointment_time, current_status,
        assigned_doctor_id)
     VALUES ($1, $2::date,
             CASE WHEN EXISTS (SELECT 1 FROM giniflow_visits held WHERE held.appointment_id = $3)
                  THEN NULL ELSE $3::int END,
             $4::time, 'booked', $5)
     ON CONFLICT (patient_id, visit_date) DO UPDATE SET updated_at = NOW()
     RETURNING id`,
    [row.patient_id, day, appointmentId, row.time, row.doctor_id],
  );
  await syncConsultsSafely({ visitId: rows[0].id }, client);
  return rows[0].id;
}

export async function openAwaitedVisit(day, appointmentId, db = pool) {
  const row = (await awaitedPatients(day, { db })).find((r) => r.appointment_id === appointmentId);
  if (row) return createVisit(db, day, row);
  const { rows } = await db.query(
    `SELECT v.id FROM giniflow_visits v
       JOIN appointments a ON a.id = $1 AND a.patient_id = v.patient_id
      WHERE v.visit_date = $2::date AND v.merged_into_visit_id IS NULL
        AND ${CONFIRMED_PATIENT_SQL("v").replaceAll("$1", "$2")}`,
    [appointmentId, day],
  );
  if (rows.length) return rows[0].id;
  throw Object.assign(
    new Error("This booking was cancelled or moved to another day. Refresh the list."),
    { status: 409 },
  );
}

export async function prepareVisits(day, { doctorIds = null, db = pool } = {}) {
  const rows = (await awaitedPatients(day, { db })).filter(
    (row) => !doctorIds || doctorIds.includes(row.doctor_id),
  );
  for (const row of rows) await createVisit(db, day, row);
  return rows.length;
}
