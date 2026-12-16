// "Change date" from the patient app: the patient asks, staff decide, and an
// approval moves the date where the hospital already plans it — the preferred
// date on /ghm for a visit, the home-collection date on the lab's home plan, or
// the doctor's "Lab tests at Gini" date for a hospital draw.
//
// The date being moved is always read here, never taken from the app, so a
// stale screen cannot ask to move a date that has already changed.
import pool from "../../config/db.js";
import { isOffDay } from "../../../shared/followUp.js";
import { logAppointmentEvent } from "../appointmentHistory.js";
import { setCollectionDate } from "../giniflow/homeCollectionPlan.js";
import { offDaysFor } from "../slots/profileRules.js";
import { indiaToday } from "../billing/categoryResolver.js";
import { nextVisitFor } from "./nextVisit.js";
import { confirmationFor } from "./visitConfirmations.js";

export const KINDS = ["visit", "lab"];
export const STATUSES = ["pending", "approved", "rejected", "cancelled"];
const MAX_DAYS_AHEAD = 90;
const LIST_LIMIT = 300;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const fail = (status, message) => Object.assign(new Error(message), { status });

const addDays = (iso, days) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

const isDay = (value) =>
  DAY.test(value || "") && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

const longDay = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

// The marker staff see in the change log and on /ghm, so a date moved for the
// patient is never mistaken for one the desk chose on its own.
export const fromAppActor = (actor) => ({
  id: actor?.id ?? null,
  name: `${actor?.name || "Staff"} (app request)`,
});

async function hospitalLabVisit(appointmentId, db) {
  if (!appointmentId) return null;
  const { rows } = await db.query(
    `SELECT id FROM giniflow_visits WHERE appointment_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [appointmentId],
  );
  return rows[0]?.id ?? null;
}

// What the request would move, as the app shows it right now.
export async function currentTarget(patientId, kind, db = pool) {
  const next = await nextVisitFor(patientId, db);
  const appt = next.appointment;
  if (kind === "visit") {
    if (!appt?.date) throw fail(409, "There is no upcoming visit to move.");
    if (["checkedin", "in_visit"].includes(appt.status)) {
      throw fail(409, "You are already at the hospital for this visit.");
    }
    return {
      kind,
      appointmentId: appt.id,
      visitId: null,
      collection: null,
      fromDate: appt.date,
      doctorName: appt.doctor_name,
    };
  }
  const lab = next.lab_collection;
  if (!lab) throw fail(409, "There is no lab test date to move.");
  if (lab.collected_at) throw fail(409, "Your sample has already been collected.");
  if (lab.home) {
    return {
      kind,
      appointmentId: lab.appointment_id,
      visitId: null,
      collection: "home",
      fromDate: lab.date,
      doctorName: null,
    };
  }
  const visitId = await hospitalLabVisit(lab.plan_appointment_id, db);
  if (!visitId) throw fail(409, "Please call the care team to change this lab date.");
  return {
    kind,
    appointmentId: lab.plan_appointment_id,
    visitId,
    collection: "hospital",
    fromDate: lab.date,
    doctorName: null,
  };
}

export async function checkRequestedDate(target, date, db = pool) {
  if (!isDay(date)) throw fail(400, "Choose a valid date.");
  const today = indiaToday();
  const floor = target.fromDate && target.fromDate > today ? target.fromDate : today;
  if (date <= floor) throw fail(400, "Choose a date after your current date.");
  if (date > addDays(today, MAX_DAYS_AHEAD)) {
    throw fail(400, `Choose a date within the next ${MAX_DAYS_AHEAD} days.`);
  }
  if (target.kind === "visit" && target.doctorName) {
    const { offWeekdays, openDates } = await offDaysFor({ doctorName: target.doctorName }, db);
    if (isOffDay(date, offWeekdays, openDates)) {
      throw fail(400, `${target.doctorName} does not see patients on ${longDay(date)}.`);
    }
  }
}

const PATIENT_COLUMNS = `
  id, kind, collection, from_date::text AS from_date, requested_date::text AS requested_date,
  status, review_note, decided_at, created_at`;

export async function createDateRequest(patientId, { kind, date }, db = pool) {
  if (!KINDS.includes(kind)) throw fail(400, "Unknown request type.");
  const target = await currentTarget(patientId, kind, db);
  await checkRequestedDate(target, date, db);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE app_date_requests
          SET status = 'cancelled', decided_at = now(),
              review_note = 'Patient asked for another date'
        WHERE patient_id = $1 AND kind = $2 AND status = 'pending'`,
      [patientId, kind],
    );
    const { rows } = await client.query(
      `INSERT INTO app_date_requests
         (patient_id, kind, appointment_id, visit_id, collection, from_date, requested_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${PATIENT_COLUMNS}`,
      [
        patientId,
        kind,
        target.appointmentId,
        target.visitId,
        target.collection,
        target.fromDate,
        date,
      ],
    );
    await client.query("COMMIT");
    return rows[0];
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// The newest request of each kind, so the app can show "waiting", "approved"
// or "not approved" on the card it was made from.
// The app greys out the doctor's off days in its picker, so it gets the same
// rules checkRequestedDate applies; a lookup failure falls back to Sundays only
// and the server check still has the final say.
async function visitOffDays(next, db) {
  const { offWeekdays, openDates } = await offDaysFor(
    { doctorName: next?.appointment?.doctor_name || null },
    db,
  );
  return { weekdays: offWeekdays, open_dates: openDates };
}

// The app's "Confirm visit" state lives here too, so a patient who confirmed on
// one phone sees it on another. Missing before its migration has run, hence the
// catch: the rest of the answer must still reach the app.
const visitConfirmation = (patientId, next, db) =>
  confirmationFor(patientId, next?.appointment?.date, db).catch(() => null);

// Cancelled rows are kept in the pick so a withdrawn request clears the
// patient's card instead of resurfacing an older answer.
export async function latestForPatient(patientId, db = pool) {
  const next = await nextVisitFor(patientId, db).catch(() => null);
  const [{ rows }, offDays, confirmation] = await Promise.all([
    db.query(
      `SELECT DISTINCT ON (kind) ${PATIENT_COLUMNS}
         FROM app_date_requests
        WHERE patient_id = $1
        ORDER BY kind, created_at DESC, id DESC`,
      [patientId],
    ),
    visitOffDays(next, db).catch(() => ({ weekdays: [0], open_dates: [] })),
    visitConfirmation(patientId, next, db),
  ]);
  return {
    visit: rows.find((r) => r.kind === "visit") ?? null,
    lab: rows.find((r) => r.kind === "lab") ?? null,
    visit_off_days: offDays,
    visit_confirmation: confirmation,
  };
}

export async function cancelDateRequest(patientId, id, db = pool) {
  const { rows } = await db.query(
    `UPDATE app_date_requests
        SET status = 'cancelled', decided_at = now()
      WHERE id = $1 AND patient_id = $2 AND status = 'pending'
      RETURNING id`,
    [id, patientId],
  );
  if (!rows.length) throw fail(409, "This request has already been answered.");
  return { ok: true };
}

const STAFF_SQL = `
  SELECT r.id, r.patient_id, r.kind, r.collection, r.appointment_id, r.visit_id,
         r.from_date::text AS from_date, r.requested_date::text AS requested_date,
         r.status, r.review_note, r.decided_by, r.decided_at, r.applied_at, r.created_at,
         p.name AS patient_name, p.file_no, p.phone,
         a.doctor_name, a.appointment_date::text AS appointment_date
    FROM app_date_requests r
    JOIN patients p ON p.id = r.patient_id
    LEFT JOIN appointments a ON a.id = r.appointment_id
   WHERE r.kind = ANY($1::text[])
     AND ($2::text IS NULL OR r.status = $2)
     AND ($3::text IS NULL OR r.collection = $3)
     AND ($4::text IS NULL
          OR p.name ILIKE '%' || $4 || '%'
          OR p.file_no ILIKE '%' || $4 || '%'
          OR p.phone ILIKE '%' || $4 || '%')
   ORDER BY (r.status = 'pending') DESC, r.created_at DESC
   LIMIT ${LIST_LIMIT}`;

export async function listDateRequests(
  { kinds, status = null, collection = null, q = null },
  db = pool,
) {
  if (!kinds.length) return [];
  const search = typeof q === "string" && q.trim().length >= 2 ? q.trim().slice(0, 60) : null;
  const { rows } = await db.query(STAFF_SQL, [
    kinds,
    STATUSES.includes(status) ? status : null,
    ["home", "hospital"].includes(collection) ? collection : null,
    search,
  ]);
  return rows;
}

export async function countPending(kinds, db = pool) {
  if (!kinds.length) return 0;
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM app_date_requests
      WHERE status = 'pending' AND kind = ANY($1::text[])`,
    [kinds],
  );
  return rows[0].n;
}

export async function requestById(id, db = pool) {
  const { rows } = await db.query(`SELECT * FROM app_date_requests WHERE id = $1`, [id]);
  if (!rows.length) throw fail(404, "Request not found.");
  return rows[0];
}

// Claimed before the date moves, so two people pressing Approve at once cannot
// both apply it; released again if applying fails.
export async function claimForDecision(id, status, actor, note = null, db = pool) {
  const { rows } = await db.query(
    `UPDATE app_date_requests
        SET status = $2, decided_by = $3, decided_by_id = $4, decided_at = NOW(),
            review_note = $5
      WHERE id = $1 AND status = 'pending'
      RETURNING *, requested_date::text AS requested_day`,
    [id, status, actor?.name || null, actor?.id || null, note],
  );
  if (!rows.length) throw fail(409, "This request has already been answered.");
  return rows[0];
}

export async function releaseClaim(id, db = pool) {
  await db.query(
    `UPDATE app_date_requests
        SET status = 'pending', decided_by = NULL, decided_by_id = NULL, decided_at = NULL,
            review_note = NULL
      WHERE id = $1`,
    [id],
  );
}

export async function markApplied(id, db = pool) {
  await db.query(`UPDATE app_date_requests SET applied_at = NOW() WHERE id = $1`, [id]);
}

async function moveHospitalLabDate(request, actor, db) {
  const date = request.requested_day;
  const before = await db.query(
    `SELECT COALESCE(cp.lab_test_date::text, NULLIF(s.value->>'labTestDate', '')) AS date
       FROM giniflow_visits v
       LEFT JOIN giniflow_care_plans cp ON cp.visit_id = v.id
       LEFT JOIN LATERAL (
         SELECT ps.value FROM giniflow_plan_suggestions ps
          WHERE ps.visit_id = v.id AND ps.field = 'next_visit' AND ps.status = 'proposed'
          ORDER BY ps.updated_at DESC LIMIT 1
       ) s ON TRUE
      WHERE v.id = $1`,
    [request.visit_id],
  );
  const plan = await db.query(
    `UPDATE giniflow_care_plans SET lab_test_date = $2::date, updated_at = NOW()
      WHERE visit_id = $1 AND lab_at_gini IS TRUE`,
    [request.visit_id, date],
  );
  if (!plan.rowCount) {
    const suggestion = await db.query(
      `UPDATE giniflow_plan_suggestions
          SET value = jsonb_set(value, '{labTestDate}', to_jsonb($2::text)), updated_at = NOW()
        WHERE id = (SELECT id FROM giniflow_plan_suggestions
                     WHERE visit_id = $1 AND field = 'next_visit' AND status = 'proposed'
                     ORDER BY updated_at DESC LIMIT 1)
          AND (value->>'labAtGini')::boolean IS TRUE`,
      [request.visit_id, date],
    );
    if (!suggestion.rowCount) {
      throw fail(
        409,
        "The doctor's lab plan for this visit was removed. Call the patient instead.",
      );
    }
  }
  await logAppointmentEvent(db, {
    appointmentId: request.appointment_id,
    field: "lab_test_date",
    label: "Lab tests at Gini — date",
    oldValue: before.rows[0]?.date ?? null,
    newValue: date,
    actor: fromAppActor(actor),
  });
}

// Lab dates move here; the visit's preferred date goes through the /ghm PATCH
// in the route, so its off-day, online-room and lock checks all still apply.
export async function applyLabDate(request, actor, db = pool) {
  if (request.collection === "home") {
    await setCollectionDate(request.appointment_id, request.requested_day, fromAppActor(actor), db);
    return;
  }
  await moveHospitalLabDate(request, actor, db);
}
