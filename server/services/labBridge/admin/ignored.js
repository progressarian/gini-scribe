import pool from "../../../config/db.js";
import { httpError, inTransaction } from "../../billing/transaction.js";
import { writeLabAudit } from "../../labLabels/audit.js";
import { lockRow } from "./common.js";

const IGNORED_REASON = "Code set to ignore in Settings";

const shape = (row) => ({
  id: row.id,
  modelId: row.model_id,
  hostCode: row.host_code,
  reason: row.reason,
  createdBy: row.created_by_name ?? null,
  createdAt: row.created_at,
});

export async function listIgnoredCodes(modelId, db = pool) {
  const { rows } = await db.query(
    `SELECT i.*, d.name AS created_by_name
       FROM lab_analyzer_ignored_codes i LEFT JOIN doctors d ON d.id = i.created_by
      WHERE i.model_id = $1 ORDER BY i.host_code`,
    [modelId],
  );
  return rows.map(shape);
}

export function ignoreCodes(modelId, { hostCodes, reason = null }, actorId, db = pool) {
  return inTransaction(async (client) => {
    await lockRow(client, "lab_analyzer_models", modelId, "Analyzer model");
    const codes = [...new Set(hostCodes)];
    const { rows: mapped } = await client.query(
      `SELECT DISTINCT m.host_code FROM lab_analyzer_test_map m
        WHERE m.model_id = $1 AND m.is_active AND m.host_code = ANY($2::text[])
        ORDER BY m.host_code`,
      [modelId, codes],
    );
    if (mapped.length) {
      throw httpError(
        409,
        `${mapped.map((r) => r.host_code).join(", ")} ${mapped.length === 1 ? "is" : "are"} mapped to a test. Retire the mapping first if the result should not be kept`,
      );
    }
    const { rows } = await client.query(
      `INSERT INTO lab_analyzer_ignored_codes (model_id, host_code, reason, created_by)
       SELECT $1, code, $3, $4 FROM unnest($2::text[]) AS code
       ON CONFLICT (model_id, host_code) DO NOTHING
       RETURNING *`,
      [modelId, codes, reason, actorId],
    );
    const { rowCount: closed } = await client.query(
      `UPDATE lab_analyzer_results r
          SET status = 'rejected', rejected_reason = $3, verified_by = $4, verified_at = now(),
              updated_at = now()
         FROM lab_analyzers a
        WHERE a.id = r.analyzer_id AND a.model_id = $1 AND r.status = 'unmatched'
          AND r.host_code = ANY($2::text[])`,
      [modelId, rows.map((r) => r.host_code), IGNORED_REASON, actorId],
    );
    for (const row of rows) {
      await writeLabAudit(client, {
        actorId,
        entity: "analyzer_map",
        entityId: `${modelId}:${row.host_code}`,
        action: "ignore",
        after: shape(row),
      });
    }
    return {
      added: rows.length,
      closedUnmatched: closed,
      codes: await listIgnoredCodes(modelId, client),
    };
  }, db);
}

export function unignoreCode(id, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_analyzer_ignored_codes", id, "Ignored code");
    await client.query(`DELETE FROM lab_analyzer_ignored_codes WHERE id = $1`, [id]);
    await writeLabAudit(client, {
      actorId,
      entity: "analyzer_map",
      entityId: `${current.model_id}:${current.host_code}`,
      action: "unignore",
      before: shape(current),
    });
    return listIgnoredCodes(current.model_id, client);
  }, db);
}
