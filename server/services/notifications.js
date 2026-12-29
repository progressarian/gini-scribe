import pool from "../config/db.js";
import { CAPABILITIES, hasCapability, normalizeRole } from "../../shared/permissions.js";

const COLUMNS = `n.id, n.kind, n.severity, n.title, n.body, n.link, n.entity_type, n.entity_id,
  n.created_at, n.updated_at`;

export function capabilitiesOf(doctor) {
  return Object.values(CAPABILITIES).filter((c) => hasCapability(doctor, c));
}

const INSERT_COLUMNS = [
  "kind",
  "severity",
  "capability",
  "doctor_id",
  "title",
  "body",
  "link",
  "entity_type",
  "entity_id",
  "dedupe_key",
  "role",
];

const UPSERT_OPEN_SQL = `ON CONFLICT (dedupe_key) WHERE resolved_at IS NULL AND dedupe_key IS NOT NULL
     DO UPDATE SET severity = EXCLUDED.severity, title = EXCLUDED.title, body = EXCLUDED.body,
                   link = EXCLUDED.link, updated_at = NOW()
       WHERE notifications.title IS DISTINCT FROM EXCLUDED.title
          OR notifications.body IS DISTINCT FROM EXCLUDED.body
          OR notifications.severity IS DISTINCT FROM EXCLUDED.severity
          OR notifications.link IS DISTINCT FROM EXCLUDED.link`;

const valuesOf = (input) => [
  input.kind,
  input.severity ?? "info",
  input.capability ?? null,
  input.doctorId ?? null,
  input.title,
  input.body ?? null,
  input.link ?? null,
  input.entityType ?? null,
  input.entityId === undefined || input.entityId === null ? null : String(input.entityId),
  input.dedupeKey ?? null,
  input.role ?? null,
];

export async function raiseNotification(db, input) {
  const params = valuesOf(input);
  if (!input.dedupeKey) {
    const { rows } = await db.query(
      `INSERT INTO notifications
         (${INSERT_COLUMNS.join(", ")})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      params,
    );
    return rows[0].id;
  }
  const { rows } = await db.query(
    `INSERT INTO notifications
       (${INSERT_COLUMNS.join(", ")})
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ${UPSERT_OPEN_SQL}
     RETURNING id`,
    params,
  );
  return rows[0]?.id ?? null;
}

export async function raiseNotifications(db, inputs) {
  const byKey = new Map();
  for (const input of inputs) {
    if (!input.dedupeKey) throw new Error("raiseNotifications needs a dedupeKey on every alert");
    byKey.set(input.dedupeKey, input);
  }
  if (!byKey.size) return 0;
  const records = [...byKey.values()].map((input) =>
    Object.fromEntries(valuesOf(input).map((value, i) => [INSERT_COLUMNS[i], value])),
  );
  const { rowCount } = await db.query(
    `INSERT INTO notifications
       (${INSERT_COLUMNS.join(", ")})
     SELECT ${INSERT_COLUMNS.join(", ")}
       FROM jsonb_to_recordset($1::jsonb) AS n(
              kind text, severity text, capability text, doctor_id integer, title text,
              body text, link text, entity_type text, entity_id text, dedupe_key text, role text)
     ${UPSERT_OPEN_SQL}`,
    [JSON.stringify(records)],
  );
  return rowCount;
}

export async function resolveNotifications(db, dedupeKeys) {
  const keys = Array.isArray(dedupeKeys) ? dedupeKeys : [dedupeKeys];
  if (!keys.length) return 0;
  const { rowCount } = await db.query(
    `UPDATE notifications SET resolved_at = NOW()
      WHERE dedupe_key = ANY($1::text[]) AND resolved_at IS NULL`,
    [keys],
  );
  return rowCount;
}

export async function resolveNotificationsLike(db, prefix, keep = []) {
  const { rowCount } = await db.query(
    `UPDATE notifications SET resolved_at = NOW()
      WHERE resolved_at IS NULL AND dedupe_key LIKE $1 AND NOT (dedupe_key = ANY($2::text[]))`,
    [`${prefix}%`, keep],
  );
  return rowCount;
}

const AUDIENCE = `n.resolved_at IS NULL
  AND (n.doctor_id = $1 OR n.capability = ANY($2::text[]) OR n.role = $3)`;

export async function listNotifications(doctor, { limit = 30, unread = false } = {}, db = pool) {
  const caps = capabilitiesOf(doctor);
  const [{ rows }, { rows: count }] = await Promise.all([
    db.query(
      `SELECT ${COLUMNS}, (r.read_at IS NOT NULL AND r.read_at >= n.updated_at) AS read
         FROM notifications n
         LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.doctor_id = $1
        WHERE ${AUDIENCE}
          ${unread ? "AND (r.read_at IS NULL OR r.read_at < n.updated_at)" : ""}
        ORDER BY (n.severity = 'critical') DESC, n.updated_at DESC
        LIMIT $4`,
      [doctor.doctor_id, caps, normalizeRole(doctor.role), limit],
    ),
    db.query(
      `SELECT count(*)::int AS unread
         FROM notifications n
         LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.doctor_id = $1
        WHERE ${AUDIENCE} AND (r.read_at IS NULL OR r.read_at < n.updated_at)`,
      [doctor.doctor_id, caps, normalizeRole(doctor.role)],
    ),
  ]);
  return { rows, unread: count[0].unread };
}

export async function markNotificationsRead(doctor, { ids, all = false }, db = pool) {
  const caps = capabilitiesOf(doctor);
  const { rowCount } = await db.query(
    `INSERT INTO notification_reads (notification_id, doctor_id, read_at)
     SELECT n.id, $1, NOW() FROM notifications n
      WHERE ${AUDIENCE} AND ($4::boolean OR n.id = ANY($5::bigint[]))
     ON CONFLICT (notification_id, doctor_id) DO UPDATE SET read_at = NOW()`,
    [doctor.doctor_id, caps, normalizeRole(doctor.role), all, ids ?? []],
  );
  return { marked: rowCount };
}
