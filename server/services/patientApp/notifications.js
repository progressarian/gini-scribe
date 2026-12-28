import pool from "../../config/db.js";
import { categoryOfKind } from "../../../shared/patientNotifications.js";
import { sendToPatient } from "../pushNotifier.js";
import { categoryEnabled, patientAllowsPush } from "./notificationRules.js";
import { signalPatients } from "./notificationSignal.js";

const LIST_LIMIT = 30;

export async function listNotifications(
  patientId,
  { category = null, before = null } = {},
  db = pool,
) {
  const [{ rows }, { rows: count }] = await Promise.all([
    db.query(
      `SELECT id::text AS id, kind AS alert_type, category, title, message, data, created_at,
              CASE WHEN read_at IS NULL THEN 'pending' ELSE 'read' END AS status
         FROM patient_notifications
        WHERE patient_id = $1
          AND ($2::text IS NULL OR category = $2)
          AND ($3::bigint IS NULL OR id < $3)
        ORDER BY id DESC
        LIMIT ${LIST_LIMIT + 1}`,
      [patientId, category, before],
    ),
    db.query(
      `SELECT COUNT(*)::int AS unread FROM patient_notifications
        WHERE patient_id = $1 AND read_at IS NULL`,
      [patientId],
    ),
  ]);
  const items = rows.slice(0, LIST_LIMIT);
  return {
    items,
    next: rows.length > LIST_LIMIT ? items.at(-1).id : null,
    unread: count[0].unread,
  };
}

export async function markAllNotificationsRead(patientId, db = pool) {
  const { rowCount } = await db.query(
    `UPDATE patient_notifications SET read_at = NOW() WHERE patient_id = $1 AND read_at IS NULL`,
    [patientId],
  );
  return { read: rowCount };
}

export async function markNotificationsRead(patientId, ids, db = pool) {
  const { rowCount } = await db.query(
    `UPDATE patient_notifications SET read_at = NOW()
      WHERE patient_id = $1 AND id = ANY($2::bigint[]) AND read_at IS NULL`,
    [patientId, ids],
  );
  return { read: rowCount };
}

export async function settleNotifications(kind, requestId, db = pool) {
  await db
    .query(
      `UPDATE patient_notifications SET read_at = NOW()
        WHERE patient_id = (SELECT patient_id FROM app_service_requests WHERE id = $2::int)
          AND kind = $1 AND data->>'requestId' = ($2::int)::text AND read_at IS NULL`,
      [kind, requestId],
    )
    .catch((e) => console.warn("[notifications] could not settle:", e.message));
}

// Null means this patient was already told (a unique index on the table, such
// as one prescription notice per day), so the caller must not alert the phone.
async function save(patientId, { kind, category, title, message, data }, db) {
  const { rows } = await db.query(
    `INSERT INTO patient_notifications (patient_id, kind, category, title, message, data)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT DO NOTHING RETURNING id::text AS id`,
    [patientId, kind, category, title, message, data],
  );
  return rows[0] ?? null;
}

const orAllowed = (check) =>
  check.catch((e) => {
    console.warn("[notifications] could not read the settings:", e.message);
    return true;
  });

export async function pushToPatient(patientId, category, payload, db = pool) {
  if (!(await orAllowed(patientAllowsPush(patientId, category, db))))
    return { sent: 0, skipped: true, reason: "not-allowed" };
  return sendToPatient(patientId, payload).catch((e) => {
    console.warn("[notifications] push failed:", e.message);
    return { sent: 0 };
  });
}

export async function notifyPatient(
  patientId,
  {
    kind,
    category = categoryOfKind(kind),
    title,
    message,
    pushText = message,
    data = {},
    pushData = {},
  },
  db = pool,
) {
  if (!(await orAllowed(categoryEnabled(category, db))))
    return { id: null, sent: 0, skipped: true, reason: "category-off" };
  const saved = await save(patientId, { kind, category, title, message, data }, db).catch((e) => {
    console.warn("[notifications] could not save:", e.message);
    return { id: null };
  });
  if (!saved) return { id: null, sent: 0, skipped: true, reason: "already-told" };
  const { id } = saved;
  if (id) void signalPatients([patientId]);
  const result = await pushToPatient(
    patientId,
    category,
    {
      title,
      body: pushText,
      data: { ...data, ...pushData, type: kind, category, patientId, notificationId: id },
    },
    db,
  );
  return { id, ...result };
}
