// Lab tests patients book in the app ("Book a lab test"), as the lab team sees
// them in the lab room's Requests view. Approving a home collection puts the
// patient on the lab's home plan, which reads /ghm bookings: see
// routes/labAppRequests.js for how the booking is made or reused.
import pool from "../../config/db.js";
import { indiaToday } from "../billing/categoryResolver.js";

export const LAB_STATUSES = ["pending", "approved", "rejected"];
const COLLECTIONS = ["home", "hospital"];
const MAX_DAYS_AHEAD = 90;
const LIST_LIMIT = 300;

const fail = (status, message) => Object.assign(new Error(message), { status });

const isDay = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

const addDays = (iso, days) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

// The day the patient picks in the app: from tomorrow, never a Sunday, at most
// 90 days out, and, when the order is for a booked visit, no later than that
// visit, since the point is to have the report ready before the doctor.
export function checkCollectionDate(date, { visitDate = null } = {}) {
  if (!isDay(date)) throw fail(400, "Use a valid date.");
  const today = indiaToday();
  if (date <= today) throw fail(400, "Choose a day after today.");
  if (date > addDays(today, MAX_DAYS_AHEAD))
    throw fail(400, "Choose a day within the next 3 months.");
  if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0)
    throw fail(400, "We are closed on Sundays. Choose another day.");
  if (visitDate && date > String(visitDate).slice(0, 10))
    throw fail(400, "Choose a day on or before your visit.");
}

// Staff may move the day when approving (the patient agreed on the call), so
// only past days are refused here.
export function checkApprovedDate(date) {
  if (!isDay(date)) throw fail(400, "Choose the collection date.");
  if (date < indiaToday()) throw fail(400, "Choose today or a later date.");
}

export const addressOf = (r) =>
  [r.address_house, r.address_street, r.address_landmark, r.address_pincode]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(", ") || null;

const ROW_SQL = `
  SELECT r.id, r.patient_id, r.test_names, r.items, r.collection_type, r.status,
         r.address_house, r.address_street, r.address_landmark, r.address_pincode,
         r.subtotal::float8 AS subtotal, r.discount_amount::float8 AS discount_amount,
         r.est_total::float8 AS est_total,
         r.preferred_collection_date::text AS preferred_day,
         r.review_note, r.reviewed_by, r.reviewed_at, r.created_at, r.appointment_id,
         p.name AS patient_name, p.file_no, p.phone,
         a.appointment_date::text AS visit_day, a.doctor_name AS visit_doctor,
         a.visit_type AS visit_type, COALESCE(a.status, '') AS visit_status,
         COALESCE(a.home_collection, FALSE) AS visit_home,
         a.home_collection_date::text AS home_day
    FROM lab_test_requests r
    JOIN patients p ON p.id = r.patient_id
    LEFT JOIN appointments a ON a.id = r.appointment_id`;

export async function listLabAppRequests(
  { status = null, collection = null, q = null },
  db = pool,
) {
  const search = typeof q === "string" && q.trim().length >= 2 ? q.trim().slice(0, 60) : null;
  const { rows } = await db.query(
    `${ROW_SQL}
      WHERE ($1::text IS NULL OR r.status = $1)
        AND ($2::text IS NULL
             OR ($2 = 'ghm' AND r.appointment_id IS NOT NULL)
             OR r.collection_type = $2)
        AND ($3::text IS NULL
             OR p.name ILIKE '%' || $3 || '%'
             OR p.file_no ILIKE '%' || $3 || '%'
             OR p.phone ILIKE '%' || $3 || '%')
      ORDER BY (r.status = 'pending') DESC,
               CASE WHEN r.status = 'pending' THEN r.preferred_collection_date END ASC NULLS LAST,
               r.created_at DESC
      LIMIT ${LIST_LIMIT}`,
    [
      LAB_STATUSES.includes(status) ? status : null,
      COLLECTIONS.includes(collection) || collection === "ghm" ? collection : null,
      search,
    ],
  );
  return rows;
}

export async function labAppRequest(id, db = pool) {
  const { rows } = await db.query(`${ROW_SQL} WHERE r.id = $1`, [id]);
  if (!rows.length) throw fail(404, "Request not found.");
  return rows[0];
}

// Claimed before any /ghm booking is made, so two people pressing Approve at
// once cannot book the home visit twice; released again if booking fails.
export async function claimApprove(id, actor, note, db = pool) {
  const { rows } = await db.query(
    `UPDATE lab_test_requests
        SET status = 'approved', reviewed_by = $2, reviewed_at = NOW(), review_note = $3
      WHERE id = $1 AND status = 'pending'
      RETURNING id`,
    [id, actor?.name || null, note || null],
  );
  if (!rows.length) throw fail(409, "This request has already been answered.");
}

export async function releaseApprove(id, db = pool) {
  await db.query(
    `UPDATE lab_test_requests
        SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL, review_note = NULL
      WHERE id = $1 AND status = 'approved'`,
    [id],
  );
}

// The booking the sample is collected against becomes the order's visit, so the
// app's next-visit card and the home-collection checks see the same booking.
export async function settleApproved(id, { appointmentId, date }, db = pool) {
  await db.query(
    `UPDATE lab_test_requests
        SET appointment_id = COALESCE($2, appointment_id),
            preferred_collection_date = $3::date
      WHERE id = $1`,
    [id, appointmentId || null, date],
  );
}

export async function rejectLabAppRequest(id, actor, note, db = pool) {
  const { rows } = await db.query(
    `UPDATE lab_test_requests
        SET status = 'rejected', reviewed_by = $2, reviewed_at = NOW(), review_note = $3
      WHERE id = $1 AND status = 'pending'
      RETURNING id`,
    [id, actor?.name || null, note],
  );
  if (!rows.length) throw fail(409, "This request has already been answered.");
}

export async function countPendingLab(db = pool) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM lab_test_requests WHERE status = 'pending'`,
  );
  return rows[0].n;
}
