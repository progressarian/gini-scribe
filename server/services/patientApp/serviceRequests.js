// "Request booking" from the patient app for a doctor, scan or therapy. The
// patient asks for a day; staff accept it on /desk-requests, which books it on
// /ghm so the team calls and confirms before the day. After that the patient
// can still ask for another day, and the /ghm booking only moves once staff
// approve that change, the same way a visit date change works.
import pool from "../../config/db.js";
import { indiaToday } from "../billing/categoryResolver.js";
import { optionForRequest } from "./serviceOptions.js";
import { doctorLabel } from "../../../shared/labOnly.js";

export const STATUSES = ["pending", "accepted", "declined", "cancelled"];
export const TEAMS = ["desk", "lab"];
const MAX_DAYS_AHEAD = 90;
const LIST_LIMIT = 300;
const PATIENT_LIMIT = 50;
const READY_TTL_MS = 5 * 60 * 1000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// The services the app offers through this flow, keyed by the app's ids. The
// name is taken from here, never from the app, so what staff read is fixed.
// Blood tests and medicine refills have their own flows and are not listed.
// "doctor" is what the app sends now: the patient picks the department and the
// doctor as an option (see serviceOptions.js), so one id covers every specialty.
// The six specialty ids below it stay for app versions from before that.
export const SERVICES = {
  doctor: { name: "Doctor consultation", category: "doctor" },
  diabetes: { name: "Diabetes doctor", category: "doctor" },
  physician: { name: "Physician", category: "doctor" },
  cardiology: { name: "Heart doctor", category: "doctor" },
  ortho: { name: "Bone and joint doctor", category: "doctor" },
  chest: { name: "Chest doctor", category: "doctor" },
  gastro: { name: "Stomach and liver doctor", category: "doctor" },
  ultrasound: { name: "Ultrasound", category: "test" },
  xray: { name: "X-ray", category: "test" },
  mri: { name: "MRI scan", category: "test" },
  ct: { name: "CT scan", category: "test" },
  machine: { name: "Machine tests", category: "test" },
  physio: { name: "Physiotherapy", category: "therapy" },
  diet: { name: "Dietitian", category: "therapy" },
  homecare: { name: "Home care", category: "therapy" },
};

export const teamOf = (category) => (category === "test" ? "lab" : "desk");
const TEAM_SQL = "CASE WHEN r.category = 'test' THEN 'lab' ELSE 'desk' END";

export const PLANS = ["single", "package"];

// What the staff list can be ordered by; anything else falls back to the
// default "needs an answer first" order.
const SORTS = {
  patient: "lower(p.name)",
  service: "lower(r.service_name), lower(r.option_name)",
  requested_date: "r.requested_date",
  quoted_price: "r.quoted_price",
  created_at: "r.created_at",
  status: "r.status",
};
const DEFAULT_ORDER = `(r.status = 'pending' OR r.new_date IS NOT NULL) DESC,
            r.requested_date, r.created_at DESC`;

export const servicesFor = (team) =>
  Object.entries(SERVICES)
    .filter(([, s]) => teamOf(s.category) === team)
    .map(([id, s]) => ({ id, ...s }));

const fail = (status, message) => Object.assign(new Error(message), { status });

const addDays = (iso, days) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

const isDay = (value) =>
  DAY.test(value || "") && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

export function checkDateWindow(date, { allowToday = false } = {}) {
  if (!isDay(date)) throw fail(400, "Use a valid date.");
  const today = indiaToday();
  if (date < today || (date === today && !allowToday))
    throw fail(400, allowToday ? "This day has passed." : "Choose a day after today.");
  if (date > addDays(today, MAX_DAYS_AHEAD))
    throw fail(400, "Choose a day within the next 3 months.");
}

// Same window the app offers: from tomorrow, at most 90 days out, never a
// Sunday, when the hospital's OPD is closed.
export function checkServiceDate(date) {
  checkDateWindow(date);
  if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0)
    throw fail(400, "We are closed on Sundays. Choose another day.");
}

let ready = { at: 0, ok: false };

// /ghm reads these rows on every load, so it checks the table exists first and
// keeps working on a database where the migration has not run yet.
export async function serviceRequestsReady(db = pool) {
  if (Date.now() - ready.at < READY_TTL_MS) return ready.ok;
  const { rows } = await db.query(
    `SELECT to_regclass('public.app_service_requests') IS NOT NULL AS ok`,
  );
  ready = { at: Date.now(), ok: rows[0].ok };
  return ready.ok;
}

const IST_DAY = "(NOW() AT TIME ZONE 'Asia/Kolkata')::date";
const OFFER_STATUS = `CASE WHEN o.status = 'waiting' AND o.offer_date <= ${IST_DAY}
                           THEN 'expired' ELSE o.status END`;
const OFFER_FIELDS = `'id', o.id, 'date', o.offer_date::text, 'doctor_name', o.doctor_name,
                      'time_slot', o.time_slot, 'status', ${OFFER_STATUS},
                      'offered_at', o.offered_at`;
const LATEST_OFFER = `LEFT JOIN LATERAL (
      SELECT * FROM app_service_offers x WHERE x.request_id = r.id ORDER BY x.id DESC LIMIT 1
    ) o ON r.status = 'pending'`;
const OFFER_OPEN = `(r.status = 'pending' AND EXISTS (
      SELECT 1 FROM app_service_offers w
       WHERE w.request_id = r.id AND w.status = 'waiting' AND w.offer_date > ${IST_DAY}))`;
const CLOSE_OFFERS = `UPDATE app_service_offers SET status = 'replaced', answered_at = NOW()
       WHERE request_id IN (SELECT id FROM changed) AND status = 'waiting'`;

const PATIENT_SQL = `
  SELECT r.id, r.service_id, r.service_name, r.category, r.status,
         r.requested_date::text AS requested_date, r.new_date::text AS new_date,
         r.review_note, r.change_note, r.decided_at, r.change_asked_at, r.created_at,
         r.appointment_id, COALESCE(a.doctor_name, r.doctor_name) AS doctor_name,
         COALESCE(a.time_slot, r.time_slot) AS time_slot,
         a.appointment_date::text AS booked_date, a.status AS booking_status,
         r.option_id, r.option_name, r.plan, r.end_date::text AS end_date,
         r.quoted_price::float8 AS quoted_price,
         CASE WHEN o.id IS NULL THEN NULL ELSE json_build_object(${OFFER_FIELDS}) END AS offer
    FROM app_service_requests r
    LEFT JOIN appointments a ON a.id = r.appointment_id
    ${LATEST_OFFER}
   WHERE r.patient_id = $1`;

const shownToPatient = (row) => ({ ...row, doctor_name: doctorLabel(row.doctor_name) });

export async function listForPatient(patientId, db = pool) {
  const { rows } = await db.query(
    `${PATIENT_SQL} ORDER BY r.created_at DESC, r.id DESC LIMIT ${PATIENT_LIMIT}`,
    [patientId],
  );
  return { items: rows.map(shownToPatient) };
}

export async function patientRequest(patientId, id, db) {
  const { rows } = await db.query(`${PATIENT_SQL} AND r.id = $2`, [patientId, id]);
  if (!rows.length) throw fail(404, "Request not found.");
  return shownToPatient(rows[0]);
}

// A package runs from the asked-for day to an end day inside the same window;
// a single day never carries one.
function checkEndDate(plan, date, endDate) {
  if (plan !== "package") {
    if (endDate) throw fail(400, "Only a package has an end date.");
    return null;
  }
  if (!endDate) throw fail(400, "Choose when the package ends.");
  checkServiceDate(endDate);
  if (endDate < date) throw fail(400, "The end date must be on or after the start date.");
  return endDate;
}

export async function createServiceRequest(
  patientId,
  { serviceId, date, optionId = null, endDate = null },
  db = pool,
) {
  const service = SERVICES[serviceId];
  if (!service) throw fail(400, "This service can't be requested in the app.");
  checkServiceDate(date);
  const option = await optionForRequest(serviceId, optionId, patientId, db);
  const end = checkEndDate(option?.plan, date, endDate);
  try {
    const { rows } = await db.query(
      `INSERT INTO app_service_requests (patient_id, service_id, service_name, category,
                                         requested_date, option_id, option_name, plan,
                                         end_date, quoted_price)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        patientId,
        serviceId,
        service.name,
        service.category,
        date,
        option?.id ?? null,
        option?.name ?? null,
        option?.plan ?? null,
        end,
        option?.price ?? null,
      ],
    );
    return patientRequest(patientId, rows[0].id, db);
  } catch (e) {
    if (e.code === "23505")
      throw fail(409, "You already asked for this. Change the date on that request instead.");
    throw e;
  }
}

// Before staff accept, the date simply changes. After, it waits in new_date
// for approval, so the booking on /ghm never moves without the team knowing.
// A package keeps its length: its end day moves by as many days as its start.
export async function changeServiceDate(patientId, id, date, db = pool) {
  checkServiceDate(date);
  const { rows } = await db.query(
    `WITH changed AS (UPDATE app_service_requests
        SET end_date = CASE WHEN status = 'pending' AND end_date IS NOT NULL
                            THEN end_date + ($3::date - requested_date) ELSE end_date END,
            requested_date = CASE WHEN status = 'pending' THEN $3::date ELSE requested_date END,
            new_date = CASE
              WHEN status = 'pending' OR $3::date = requested_date THEN NULL
              ELSE $3::date END,
            change_asked_at = CASE WHEN status = 'accepted' THEN NOW() ELSE change_asked_at END,
            change_note = NULL,
            updated_at = NOW()
      WHERE id = $1 AND patient_id = $2 AND status IN ('pending', 'accepted')
      RETURNING id), closed AS (${CLOSE_OFFERS})
     SELECT id FROM changed`,
    [id, patientId, date],
  );
  if (!rows.length) throw fail(409, "This request is closed. Ask for the service again.");
  return patientRequest(patientId, id, db);
}

// Withdraws a request still waiting, or the date change on an accepted one. A
// confirmed booking itself is cancelled by calling the team, as for any visit.
export async function cancelServiceRequest(patientId, id, db = pool) {
  const { rows } = await db.query(
    `WITH changed AS (UPDATE app_service_requests
        SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END,
            new_date = NULL,
            updated_at = NOW()
      WHERE id = $1 AND patient_id = $2
        AND (status = 'pending' OR (status = 'accepted' AND new_date IS NOT NULL))
      RETURNING id), closed AS (${CLOSE_OFFERS})
     SELECT id FROM changed`,
    [id, patientId],
  );
  if (!rows.length) throw fail(409, "This request can no longer be withdrawn.");
  return patientRequest(patientId, id, db);
}

const STAFF_SQL = `
  SELECT r.id, r.patient_id, r.service_id, r.service_name, r.category, r.status,
         r.requested_date::text AS requested_date, r.new_date::text AS new_date,
         r.review_note, r.change_note, r.decided_by, r.decided_at, r.change_asked_at,
         r.created_at, r.appointment_id,
         COALESCE(a.doctor_name, r.doctor_name) AS doctor_name,
         COALESCE(a.time_slot, r.time_slot) AS time_slot,
         a.appointment_date::text AS booked_date, a.status AS booking_status,
         r.option_id, r.option_name, r.plan, r.end_date::text AS end_date,
         r.quoted_price::float8 AS quoted_price,
         p.name AS patient_name, p.file_no, p.phone,
         CASE WHEN o.id IS NULL THEN NULL
              ELSE json_build_object(${OFFER_FIELDS}, 'visit_type', o.visit_type, 'note', o.note,
                                     'offered_by', o.offered_by, 'fail_reason', o.fail_reason)
          END AS offer
    FROM app_service_requests r
    JOIN patients p ON p.id = r.patient_id
    LEFT JOIN appointments a ON a.id = r.appointment_id
    ${LATEST_OFFER}
   WHERE ($1::text IS NULL
          OR ($1 = 'change' AND r.status = 'accepted' AND r.new_date IS NOT NULL)
          OR ($1 = 'offered' AND ${OFFER_OPEN})
          OR (r.status = $1 AND NOT ($1 = 'pending' AND ${OFFER_OPEN})))
     AND ($2::text IS NULL OR r.service_id = $2)
     AND ${TEAM_SQL} = $4
     AND ($3::text IS NULL
          OR p.name ILIKE '%' || $3 || '%'
          OR p.file_no ILIKE '%' || $3 || '%'
          OR p.phone ILIKE '%' || $3 || '%'
          OR r.option_name ILIKE '%' || $3 || '%')
     AND ($5::text IS NULL OR r.category = $5)
     AND ($6::text IS NULL OR r.plan = $6)
     AND ($7::date IS NULL OR r.requested_date >= $7::date)
     AND ($8::date IS NULL OR r.requested_date <= $8::date)`;

export async function listServiceRequests(
  {
    status = null,
    service = null,
    q = null,
    team = "desk",
    category = null,
    plan = null,
    from = null,
    to = null,
    sort = null,
    dir = "asc",
  },
  db = pool,
) {
  const search = typeof q === "string" && q.trim().length >= 2 ? q.trim().slice(0, 60) : null;
  const direction = dir === "desc" ? "DESC" : "ASC";
  const order = SORTS[sort]
    ? `${SORTS[sort]
        .split(", ")
        .map((c) => `${c} ${direction} NULLS LAST`)
        .join(", ")}, r.id DESC`
    : DEFAULT_ORDER;
  const { rows } = await db.query(`${STAFF_SQL} ORDER BY ${order} LIMIT ${LIST_LIMIT}`, [
    [...STATUSES, "change", "offered"].includes(status) ? status : null,
    SERVICES[service] ? service : null,
    search,
    TEAMS.includes(team) ? team : "desk",
    ["doctor", "test", "therapy"].includes(category) ? category : null,
    PLANS.includes(plan) ? plan : null,
    isDay(from) ? from : null,
    isDay(to) ? to : null,
  ]);
  return rows;
}

export async function countWaiting(teams = ["desk"], db = pool) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM app_service_requests r
      WHERE ((r.status = 'pending' AND NOT ${OFFER_OPEN})
             OR (r.status = 'accepted' AND r.new_date IS NOT NULL))
        AND ${TEAM_SQL} = ANY($1)`,
    [teams],
  );
  return rows[0].n;
}

export async function staffRequest(id, db = pool) {
  const { rows } = await db.query(
    `SELECT r.*, r.requested_date::text AS requested_day, r.new_date::text AS new_day,
            p.name AS patient_name, p.file_no, p.phone
       FROM app_service_requests r JOIN patients p ON p.id = r.patient_id
      WHERE r.id = $1`,
    [id],
  );
  if (!rows.length) throw fail(404, "Request not found.");
  return rows[0];
}

// Claimed before the /ghm booking is made, so two people pressing Accept at
// once cannot book it twice; released again if booking fails.
export async function claimAccept(id, actor, db = pool) {
  const { rows } = await db.query(
    `UPDATE app_service_requests
        SET status = 'accepted', decided_by = $2, decided_by_id = $3, decided_at = NOW(),
            updated_at = NOW()
      WHERE id = $1 AND status = 'pending'
      RETURNING id`,
    [id, actor?.name || null, actor?.id || null],
  );
  if (!rows.length) throw fail(409, "This request has already been answered.");
  return staffRequest(id, db);
}

export async function releaseAccept(id, db = pool) {
  await db.query(
    `UPDATE app_service_requests
        SET status = 'pending', decided_by = NULL, decided_by_id = NULL, decided_at = NULL
      WHERE id = $1 AND status = 'accepted' AND appointment_id IS NULL`,
    [id],
  );
}

export async function linkBooking(id, booking, note, date = null, db = pool) {
  await db.query(
    `WITH changed AS (UPDATE app_service_requests
        SET appointment_id = $2, doctor_name = $3, time_slot = $4, review_note = $5,
            end_date = end_date + (COALESCE($6::date, requested_date) - requested_date),
            requested_date = COALESCE($6::date, requested_date),
            updated_at = NOW()
      WHERE id = $1
      RETURNING id), closed AS (${CLOSE_OFFERS})
     SELECT id FROM changed`,
    [id, booking.id, booking.doctor_name || null, booking.time_slot || null, note || null, date],
  );
}

export async function declineRequest(id, actor, note, db = pool) {
  const { rows } = await db.query(
    `WITH changed AS (UPDATE app_service_requests
        SET status = 'declined', decided_by = $2, decided_by_id = $3, decided_at = NOW(),
            review_note = $4, updated_at = NOW()
      WHERE id = $1 AND status = 'pending'
      RETURNING id), closed AS (${CLOSE_OFFERS})
     SELECT id FROM changed`,
    [id, actor?.name || null, actor?.id || null, note],
  );
  if (!rows.length) throw fail(409, "This request has already been answered.");
}

// Settles a date change only if the patient has not asked for yet another day
// since staff opened it, so an approval never applies a date nobody saw.
export async function settleChange(id, newDate, { approved, note = null }, db = pool) {
  const { rows } = await db.query(
    `UPDATE app_service_requests
        SET end_date = CASE WHEN $3 AND end_date IS NOT NULL
                            THEN end_date + (new_date - requested_date) ELSE end_date END,
            requested_date = CASE WHEN $3 THEN new_date ELSE requested_date END,
            new_date = NULL,
            change_note = $4,
            updated_at = NOW()
      WHERE id = $1 AND status = 'accepted' AND new_date = $2::date
      RETURNING id`,
    [id, newDate, approved, note],
  );
  if (!rows.length) throw fail(409, "The patient changed this request again. Reload the list.");
}

// Puts a change back to waiting when /ghm refuses to move the booking.
export async function restoreChange(id, oldDate, newDate, db = pool) {
  await db.query(
    `UPDATE app_service_requests
        SET requested_date = $2::date, new_date = $3::date, change_note = NULL, updated_at = NOW()
      WHERE id = $1 AND status = 'accepted' AND new_date IS NULL`,
    [id, oldDate, newDate],
  );
}
