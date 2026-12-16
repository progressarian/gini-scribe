import pool from "../../config/db.js";
import { latestPlan, latestPlanJoin, NOT_REPLACED_CANCEL } from "../ghmDayWindow.js";
import { logAppointmentEvent } from "../appointmentHistory.js";
import { BOOKING_HOME_SAMPLE_SQL, cleanCollectedAt } from "./homeCollection.js";
import { homeSamplesReady } from "./homeSampleRecords.js";

export const HOME_PLAN_MAX = 500;

export const HOME_PLAN_LOG_FIELDS = {
  home_collection_date: "Home collection date",
  home_collection_refused: "Home collection refused",
  home_collected: "Home sample collected",
  home_collection_note: "Home Collection Remark",
  address: "Address",
  home_collection: "Home Collection",
  preferred_date: "Preferred Date",
  appointment_date: "Appointment Date",
};

const fail = (status, message) => Object.assign(new Error(message), { status });

const istToday = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

const staffName = (alias, col) =>
  `(SELECT COALESCE(${alias}.short_name, ${alias}.name) FROM doctors ${alias} WHERE ${alias}.id = ${col})`;

const DAY_WINDOW = `(
  a.home_collection_date = $1::date
  OR a.appointment_date BETWEEN $1::date AND $1::date + 1
  OR a.preferred_date BETWEEN $1::date AND $1::date + 1
  OR a.own_follow_up_date BETWEEN $1::date AND $1::date + 1
)`;

const UPCOMING_WINDOW = `(
  a.home_collection_date >= $1::date
  OR a.appointment_date >= $1::date
  OR a.preferred_date >= $1::date
  OR a.own_follow_up_date >= $1::date
)`;

const DAY_ROWS = `(picked.home_collection_date = $1::date
  OR (picked.home_collection_date IS NULL AND picked.plan_date = $1::date + 1))`;

const SAME_DAY_ROWS = `(picked.home_collection_date IS NULL AND picked.plan_date = $1::date
  AND picked.sample IS NULL)`;

const UPCOMING_ROWS = `(picked.home_collection_date >= $1::date OR picked.plan_date >= $1::date)`;

const isoDay = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const dayBefore = (iso) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
};

const collectionDateOf = (row) => {
  const chosen = isoDay(row.home_collection_date);
  if (chosen) return chosen;
  const plan = isoDay(row.plan_date);
  return plan ? dayBefore(plan) : null;
};

export async function listHomePlan({ date, q, sameDay = false, allDates = false }, db = pool) {
  const sampleSql = BOOKING_HOME_SAMPLE_SQL("a", { reception: await homeSamplesReady(db) });
  const searching = allDates && Boolean(String(q || "").trim());
  const params = [searching ? istToday() : date];
  let search = "";
  for (const token of String(q || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)) {
    params.push(`%${token}%`);
    const i = params.length;
    search += ` AND (COALESCE(p.name, a.patient_name) ILIKE $${i} OR a.file_no ILIKE $${i}
                OR a.phone ILIKE $${i} OR p.phone ILIKE $${i})`;
  }
  params.push(HOME_PLAN_MAX);
  const { rows } = await db.query(
    `WITH picked AS (
       SELECT DISTINCT ON (a.patient_id)
              a.id, a.patient_id, COALESCE(p.name, a.patient_name) AS name,
              COALESCE(a.file_no, p.file_no) AS file_no, COALESCE(a.phone, p.phone) AS phone,
              p.address, a.appointment_date, a.time_slot,
              pd.plan_date,
              COALESCE(${latestPlan("doctor")}, a.doctor_name) AS doctor,
              a.home_collection_note,
              a.home_collection_date,
              ${staffName("hdb", "a.home_collection_date_by")} AS home_collection_date_by,
              a.home_collection_date_at,
              a.home_collection_refused_at,
              ${staffName("hrb", "a.home_collection_refused_by")} AS home_collection_refused_by,
              a.home_collection_refusal_reason,
              a.home_collected_at,
              COALESCE(
                ${sampleSql},
                CASE WHEN a.home_collected_at IS NOT NULL THEN json_build_object(
                  'site', 'home',
                  'by', ${staffName("hcb", "a.home_collected_by")},
                  'byId', a.home_collected_by,
                  'at', a.home_collected_at)
                END
              ) AS sample
         FROM appointments a
         LEFT JOIN patients p ON p.id = a.patient_id
         ${latestPlanJoin("a")}
         CROSS JOIN LATERAL (
           SELECT COALESCE(${latestPlan("date")}, a.appointment_date)::date AS plan_date
         ) pd
        WHERE a.home_collection IS TRUE
          AND a.patient_id IS NOT NULL
          AND COALESCE(a.status, '') <> 'cancelled'
          AND NOT COALESCE(p.is_blocked, FALSE)
          ${NOT_REPLACED_CANCEL("a")}
          AND ${searching ? UPCOMING_WINDOW : DAY_WINDOW}
          ${search}
        ORDER BY a.patient_id, a.appointment_date DESC NULLS LAST, a.id DESC
     )
     SELECT picked.*,
            (SELECT v.id FROM giniflow_visits v
              WHERE v.patient_id = picked.patient_id AND v.visit_date = $1::date
                AND v.current_status NOT IN ('no_show', 'cancelled')
              ORDER BY v.created_at LIMIT 1) AS visit_id
       FROM picked
      WHERE ${searching ? UPCOMING_ROWS : sameDay ? `(${DAY_ROWS} OR ${SAME_DAY_ROWS})` : DAY_ROWS}
      ORDER BY picked.plan_date, picked.time_slot ASC NULLS LAST, picked.name, picked.id
      LIMIT $${params.length}`,
    params,
  );
  return {
    date,
    searching,
    sameDay: !searching && sameDay,
    rows: rows.map((row) => ({ ...row, collection_date: collectionDateOf(row) })),
    truncated: rows.length === HOME_PLAN_MAX,
  };
}

async function homeBooking(db, appointmentId) {
  const id = Number(appointmentId);
  if (!Number.isInteger(id) || id <= 0) throw fail(404, "Home collection booking not found");
  const { rows } = await db.query(
    `SELECT id, patient_id, appointment_date, home_collection IS TRUE AS home,
            home_collection_date, home_collection_refused_at, home_collected_at
       FROM appointments WHERE id = $1`,
    [id],
  );
  if (!rows.length) throw fail(404, "Home collection booking not found");
  if (!rows[0].home) throw fail(400, "This patient did not opt for home collection");
  return rows[0];
}

export const assertHomeBooking = (appointmentId, db = pool) => homeBooking(db, appointmentId);

export async function setCollectionDate(appointmentId, date, actor, db = pool) {
  const booking = await homeBooking(db, appointmentId);
  if (date && date < istToday()) throw fail(400, "Pick today or a later date");
  const before = booking.home_collection_date;
  if ((before || null) === (date || null)) return { changed: false };
  await db.query(
    `UPDATE appointments
        SET home_collection_date = $2::date,
            home_collection_date_by = CASE WHEN $2::date IS NULL THEN NULL ELSE $3::int END,
            home_collection_date_at = CASE WHEN $2::date IS NULL THEN NULL ELSE NOW() END
      WHERE id = $1`,
    [booking.id, date || null, actor.id],
  );
  await logAppointmentEvent(db, {
    appointmentId: booking.id,
    field: "home_collection_date",
    label: HOME_PLAN_LOG_FIELDS.home_collection_date,
    oldValue: before,
    newValue: date || null,
    actor,
  });
  return { changed: true };
}

export async function setRefusal(appointmentId, { refused, reason }, actor, db = pool) {
  const booking = await homeBooking(db, appointmentId);
  if (refused && booking.home_collected_at) {
    throw fail(409, "The sample is already collected. Undo the collection first.");
  }
  if (Boolean(booking.home_collection_refused_at) === Boolean(refused)) return { changed: false };
  await db.query(
    `UPDATE appointments
        SET home_collection_refused_at = CASE WHEN $2 THEN NOW() END,
            home_collection_refused_by = CASE WHEN $2 THEN $3::int END,
            home_collection_refusal_reason = CASE WHEN $2 THEN $4 END
      WHERE id = $1`,
    [booking.id, Boolean(refused), actor.id, refused ? reason || null : null],
  );
  await logAppointmentEvent(db, {
    appointmentId: booking.id,
    field: "home_collection_refused",
    label: HOME_PLAN_LOG_FIELDS.home_collection_refused,
    oldValue: refused ? "No" : "Yes",
    newValue: refused ? `Yes${reason ? ` — ${reason}` : ""}` : "No",
    actor,
  });
  return { changed: true };
}

export async function markCollected(appointmentId, { collected, collectedAt }, actor, db = pool) {
  const booking = await homeBooking(db, appointmentId);
  if (collected && booking.home_collection_refused_at) {
    throw fail(409, "The patient refused home collection. Withdraw the refusal first.");
  }
  if (Boolean(booking.home_collected_at) === Boolean(collected)) return { changed: false };
  const at = collected ? cleanCollectedAt(collectedAt, null) : null;
  await db.query(
    `UPDATE appointments
        SET home_collected_at = $2::timestamptz,
            home_collected_by = CASE WHEN $2::timestamptz IS NULL THEN NULL ELSE $3::int END
      WHERE id = $1`,
    [booking.id, at, actor.id],
  );
  await logAppointmentEvent(db, {
    appointmentId: booking.id,
    field: "home_collected",
    label: HOME_PLAN_LOG_FIELDS.home_collected,
    oldValue: collected ? null : booking.home_collected_at?.toISOString?.() || "Yes",
    newValue: collected ? at.toISOString() : "Undone",
    actor,
  });
  return { changed: true };
}

export async function openHomeVisit(appointmentId, date, actor, db = pool) {
  const booking = await homeBooking(db, appointmentId);
  if (!booking.patient_id) throw fail(400, "This booking is not linked to a patient record");
  if (date > istToday()) throw fail(400, "A bill can be made on the collection day, not before");
  const { rows } = await db.query(
    `INSERT INTO giniflow_visits (patient_id, visit_date, current_status, lab_site, lab_site_by, lab_site_at)
     VALUES ($1, $2::date, 'booked', 'home', $3, NOW())
     ON CONFLICT (patient_id, visit_date) DO UPDATE SET updated_at = NOW()
     RETURNING id`,
    [booking.patient_id, date, actor.id],
  );
  return { visitId: rows[0].id };
}

export async function homePlanHistory(appointmentId, db = pool) {
  const booking = await homeBooking(db, appointmentId);
  const { rows } = await db.query(
    `SELECT id, field, field_label, old_value, new_value, changed_by, changed_at
       FROM appointment_change_log
      WHERE appointment_id IN (
              SELECT a.id FROM appointments a
               WHERE a.patient_id = $1 AND a.home_collection IS TRUE)
        AND field = ANY($2)
      ORDER BY changed_at DESC, id DESC
      LIMIT 200`,
    [booking.patient_id, Object.keys(HOME_PLAN_LOG_FIELDS)],
  );
  return { rows };
}
