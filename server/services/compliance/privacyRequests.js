import pool from "../../config/db.js";
import {
  CLOSED_STATUSES,
  NEXT_STATUSES,
  REQUEST_DUE_DAYS,
} from "../../../shared/privacyRequests.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { likePattern } from "../billing/common.js";

const TODAY = "(NOW() AT TIME ZONE 'Asia/Kolkata')::date";

const SELECT_REQUEST = `
  SELECT r.id, r.patient_id, r.kind, r.details, r.status, r.due_on, r.created_at, r.updated_at,
         p.name AS patient_name, p.file_no, p.health_id, d.name AS created_by_name,
         (r.status <> ALL('{${CLOSED_STATUSES.join(",")}}') AND r.due_on < ${TODAY}) AS overdue
    FROM privacy_requests r
    LEFT JOIN patients p ON p.id = r.patient_id
    LEFT JOIN doctors d ON d.id = r.created_by`;

const addEvent = (client, requestId, status, note, doctorId) =>
  client.query(
    `INSERT INTO privacy_request_events (request_id, status, note, doctor_id)
     VALUES ($1, $2, $3, $4)`,
    [requestId, status, note, doctorId],
  );

export async function listPrivacyRequests({ q, status, page, limit }, db = pool) {
  const where = [];
  const params = [];
  if (status === "pending") where.push(`r.status <> ALL('{${CLOSED_STATUSES.join(",")}}')`);
  else if (status) where.push(`r.status = $${params.push(status)}`);
  if (q) {
    const at = params.push(likePattern(q));
    where.push(`(p.name ILIKE $${at} OR p.file_no ILIKE $${at} OR p.phone LIKE $${at})`);
  }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [{ rows }, count] = await Promise.all([
    db.query(
      `${SELECT_REQUEST} ${filter}
        ORDER BY (r.status = ANY('{${CLOSED_STATUSES.join(",")}}')), r.due_on, r.id
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit],
    ),
    db.query(
      `SELECT COUNT(*)::int AS n FROM privacy_requests r
         LEFT JOIN patients p ON p.id = r.patient_id ${filter}`,
      params,
    ),
  ]);
  return { data: rows, total: count.rows[0].n, page };
}

export async function getPrivacyRequest(id, db = pool) {
  const { rows } = await db.query(`${SELECT_REQUEST} WHERE r.id = $1`, [id]);
  if (!rows[0]) throw httpError(404, "Request not found");
  const events = await db.query(
    `SELECT e.id, e.status, e.note, e.at, d.name AS doctor_name
       FROM privacy_request_events e LEFT JOIN doctors d ON d.id = e.doctor_id
      WHERE e.request_id = $1 ORDER BY e.id`,
    [id],
  );
  return { ...rows[0], events: events.rows };
}

export async function createPrivacyRequest({ patient_id, kind, details }, doctorId, db = pool) {
  return inTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO privacy_requests (patient_id, kind, details, due_on, created_by)
       SELECT p.id, $2, $3, ${TODAY} + $4::int, $5 FROM patients p WHERE p.id = $1
       RETURNING id`,
      [patient_id, kind, details, REQUEST_DUE_DAYS, doctorId],
    );
    if (!rows[0]) throw httpError(404, "Patient not found");
    await addEvent(client, rows[0].id, "open", "Request received", doctorId);
    return getPrivacyRequest(rows[0].id, client);
  }, db);
}

export async function updatePrivacyRequest(id, { status, note }, doctorId, db = pool) {
  return inTransaction(async (client) => {
    const { rows } = await client.query(
      "SELECT status FROM privacy_requests WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!rows[0]) throw httpError(404, "Request not found");
    if (!NEXT_STATUSES[rows[0].status].includes(status)) {
      throw httpError(409, "This request has already moved on. Refresh and check its status.");
    }
    await client.query(
      "UPDATE privacy_requests SET status = $2, updated_at = NOW() WHERE id = $1",
      [id, status],
    );
    await addEvent(client, id, status, note, doctorId);
    return getPrivacyRequest(id, client);
  }, db);
}
