import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { processIntake, recordFailure } from "./process.js";

const SHOW_DAYS = 14;
const MAX_MESSAGES = 50;
const MAX_TEXT = 4000;
const AUTO_ATTEMPTS = 12;
const AUTO_BATCH = 20;
const NEWER_RESULTS = /^Newer results/;
const PLAIN_REASONS = [
  [/date\/time|timestamp/i, "The analyzer sent a date or time that does not exist."],
  [/no sample results/i, "The message had no results in it."],
  [/numeric|number/i, "The analyzer sent a value that is not a valid number."],
];

const plainReason = (row) => {
  if (row.status !== "failed" || NEWER_RESULTS.test(row.error ?? "")) return row.error;
  const known = PLAIN_REASONS.find(([pattern]) => pattern.test(row.error ?? ""));
  return known ? known[1] : "Scribe could not save these results.";
};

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
    reason: plainReason(row),
    receivedAt: row.received_at,
    attempts: row.attempts,
    listenOnly: row.listen_only,
    barcode: row.barcode,
    values: row.values,
    analyzer: row.analyzer,
    rawText: row.raw_text,
  }));
}

export async function lockMessage(client, id) {
  const { rows } = await client.query(
    `SELECT id, status, payload FROM lab_bridge_intake WHERE id = $1 FOR UPDATE`,
    [id],
  );
  if (!rows[0]) throw httpError(404, "This message is no longer there. Reload the page");
  if (!["failed", "unreadable"].includes(rows[0].status)) {
    throw httpError(409, "This message was already handled. Reload the page");
  }
  return rows[0];
}

export async function refuseWhenNewer(client, id, sample) {
  const codes = (sample?.results ?? []).map((result) => result.code);
  const { rows } = await client.query(
    `SELECT 1 FROM lab_analyzer_results r JOIN lab_bridge_intake i ON i.id = $1
      WHERE r.accession_no = $2 AND r.host_code = ANY($3::text[]) AND r.intake_id <> i.id
        AND r.analyzer_id = i.analyzer_id AND r.status IN ('pending', 'verified')
        AND r.created_at > i.received_at
      LIMIT 1`,
    [id, sample?.sampleId ?? null, codes],
  );
  if (rows[0]) {
    throw httpError(
      409,
      `Newer results for the same tests already came in for tube ${sample.sampleId}. Use those, and mark this message handled`,
    );
  }
}

const reopen = (client, id) =>
  client.query(
    `UPDATE lab_bridge_intake SET status = 'received', attempts = 0, error = NULL WHERE id = $1`,
    [id],
  );

const recordRetry = (client, id, action, status, actorId) =>
  client.query(
    `INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after, actor_id)
     VALUES ('bridge_intake', $1, $2, $3, NULL, $4)`,
    [String(id), action, { status }, actorId],
  );

export async function autoRetryFailed(db = pool) {
  const { rows } = await db.query(
    `SELECT id FROM lab_bridge_intake
      WHERE status = 'failed' AND attempts < $1
        AND received_at > now() - make_interval(days => $2)
        AND jsonb_array_length(COALESCE(payload->'sample'->'results', '[]'::jsonb)) > 0
      ORDER BY received_at LIMIT $3`,
    [AUTO_ATTEMPTS, SHOW_DAYS, AUTO_BATCH],
  );
  let fixed = 0;
  for (const { id } of rows) {
    try {
      await inTransaction(async (client) => {
        const row = await lockMessage(client, id);
        await refuseWhenNewer(client, id, row.payload?.sample);
        await reopen(client, id);
        await recordRetry(client, id, "auto_retry", row.status, null);
        await processIntake(id, client);
      }, db);
      fixed += 1;
    } catch (error) {
      await recordFailure(id, error, db);
    }
  }
  return { failed: rows.length, fixed };
}

export async function retryMessage(id, actorId, db = pool) {
  const message = await inTransaction(async (client) => {
    const row = await lockMessage(client, id);
    if (row.status !== "failed") {
      throw httpError(
        409,
        "Scribe could not read this message, so it cannot be retried. Press Fix values and type them from the analyzer",
      );
    }
    await refuseWhenNewer(client, id, row.payload?.sample);
    await reopen(client, id);
    await recordRetry(client, id, "retry", row.status, actorId);
    return row;
  }, db);
  try {
    const outcome = await processIntake(id, db);
    return { id, retried: true, status: message.status, ...outcome };
  } catch (error) {
    await recordFailure(id, error, db);
    throw httpError(409, "The message still could not be saved. Press Fix values to correct it");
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
