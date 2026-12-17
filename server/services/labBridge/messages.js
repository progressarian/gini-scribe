import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { processIntake, recordFailure } from "./process.js";

const SHOW_DAYS = 14;
const MAX_MESSAGES = 50;
const MAX_TEXT = 4000;

export async function attentionMessages(db = pool) {
  const { rows } = await db.query(
    `SELECT i.id, i.status, i.error, i.received_at, i.attempts, i.listen_only,
            left(COALESCE(i.raw_text, i.payload::text), $3) AS raw_text,
            i.payload->'sample'->>'sampleId' AS barcode,
            jsonb_array_length(COALESCE(i.payload->'sample'->'results', '[]'::jsonb)) AS values,
            a.name AS analyzer
       FROM lab_bridge_intake i
       JOIN lab_analyzers a ON a.id = i.analyzer_id
      WHERE i.status IN ('failed', 'unreadable')
        AND i.received_at > now() - make_interval(days => $1)
      ORDER BY i.received_at DESC
      LIMIT $2`,
    [SHOW_DAYS, MAX_MESSAGES, MAX_TEXT],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    status: row.status,
    reason: row.error,
    receivedAt: row.received_at,
    attempts: row.attempts,
    listenOnly: row.listen_only,
    barcode: row.barcode,
    values: row.values,
    analyzer: row.analyzer,
    rawText: row.raw_text,
  }));
}

async function lockMessage(client, id) {
  const { rows } = await client.query(
    `SELECT id, status FROM lab_bridge_intake WHERE id = $1 FOR UPDATE`,
    [id],
  );
  if (!rows[0]) throw httpError(404, "This message is no longer there. Reload the page");
  if (!["failed", "unreadable"].includes(rows[0].status)) {
    throw httpError(409, "This message was already handled. Reload the page");
  }
  return rows[0];
}

export async function retryMessage(id, actorId, db = pool) {
  const message = await inTransaction(async (client) => {
    const row = await lockMessage(client, id);
    if (row.status !== "failed") {
      throw httpError(
        409,
        "Scribe could not read this message, so it cannot be retried. Enter the values by hand, then mark it handled",
      );
    }
    await client.query(
      `UPDATE lab_bridge_intake SET status = 'received', attempts = 0, error = NULL WHERE id = $1`,
      [id],
    );
    await client.query(
      `INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after, actor_id)
       VALUES ('bridge_intake', $1, 'retry', $2, NULL, $3)`,
      [String(id), { status: row.status }, actorId],
    );
    return row;
  }, db);
  try {
    const outcome = await processIntake(id, db);
    return { id, retried: true, status: message.status, ...outcome };
  } catch (error) {
    await recordFailure(id, error, db);
    throw httpError(
      409,
      "The message still could not be processed. Try again later or contact an administrator",
    );
  }
}

export async function resolveMessage(id, note, actorId, db = pool) {
  return inTransaction(async (client) => {
    const row = await lockMessage(client, id);
    await client.query(
      `UPDATE lab_bridge_intake
          SET status = 'resolved', resolved_note = $2, resolved_by = $3, resolved_at = now()
        WHERE id = $1`,
      [id, note, actorId],
    );
    await client.query(
      `INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after, actor_id)
       VALUES ('bridge_intake', $1, 'resolve', $2, $3, $4)`,
      [String(id), { status: row.status }, { note }, actorId],
    );
    return { id, resolved: true };
  }, db);
}
