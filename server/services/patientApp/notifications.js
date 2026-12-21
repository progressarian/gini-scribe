import pool from "../../config/db.js";
import { sendToPatient } from "../pushNotifier.js";

const LIST_LIMIT = 30;

export async function listNotifications(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT id::text AS id, kind AS alert_type, title, message, data, created_at,
            CASE WHEN read_at IS NULL THEN 'pending' ELSE 'read' END AS status
       FROM patient_notifications
      WHERE patient_id = $1
      ORDER BY id DESC
      LIMIT ${LIST_LIMIT}`,
    [patientId],
  );
  return { items: rows };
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

async function save(patientId, { kind, title, message, data }, db) {
  const { rows } = await db.query(
    `INSERT INTO patient_notifications (patient_id, kind, title, message, data)
     VALUES ($1, $2, $3, $4, $5) RETURNING id::text AS id`,
    [patientId, kind, title, message, data],
  );
  return rows[0].id;
}

export async function notifyPatient(
  patientId,
  { kind, title, message, pushText = message, data = {} },
  db = pool,
) {
  const id = await save(patientId, { kind, title, message, data }, db).catch((e) => {
    console.warn("[notifications] could not save:", e.message);
    return null;
  });
  const push = await sendToPatient(patientId, {
    title,
    body: pushText,
    data: { ...data, type: kind, patientId, notificationId: id },
  }).catch((e) => {
    console.warn("[notifications] push failed:", e.message);
    return { sent: 0 };
  });
  return { id, ...push };
}
