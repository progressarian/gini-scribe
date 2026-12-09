import pool from "../../../config/db.js";
import { inTransaction } from "../../billing/transaction.js";
import { writeLabAudit } from "../../labLabels/audit.js";
import { bumpConfigVersion } from "../config.js";
import { lockRow, refuseStale, uniqueViolation } from "./common.js";

const UNIQUE = { lab_analyzer_models_code_key: "Another model already uses this code" };

const shape = (row) => ({
  id: row.id,
  code: row.code,
  vendor: row.vendor,
  name: row.name,
  driver: row.driver,
  supportsHostQuery: row.supports_host_query,
  maxBarcodeLength: row.max_barcode_length,
  queryTimeoutS: row.query_timeout_s,
  noOrderReply: row.no_order_reply,
  isActive: row.is_active,
  analyzerCount: row.analyzer_count === undefined ? undefined : Number(row.analyzer_count),
  codeCount: row.code_count === undefined ? undefined : Number(row.code_count),
  updatedAt: row.updated_at,
});

const auditView = (row) => {
  const { analyzerCount, codeCount, updatedAt, ...rest } = shape(row);
  return rest;
};

export async function listModels(db = pool) {
  const { rows } = await db.query(
    `SELECT m.*,
            (SELECT count(*) FROM lab_analyzers a WHERE a.model_id = m.id AND a.is_active) AS analyzer_count,
            (SELECT count(*) FROM lab_analyzer_test_map t WHERE t.model_id = m.id AND t.is_active) AS code_count
       FROM lab_analyzer_models m
      ORDER BY m.is_active DESC, m.vendor, m.name`,
  );
  return rows.map(shape);
}

export async function knownDrivers(db = pool) {
  const { rows } = await db.query(
    `SELECT DISTINCT d FROM (
       SELECT unnest(supported_drivers) AS d FROM lab_bridges WHERE is_active
       UNION SELECT driver FROM lab_analyzer_models) x
     ORDER BY d`,
  );
  return rows.map((row) => row.d);
}

export function createModel(input, actorId, db = pool) {
  return inTransaction(async (client) => {
    try {
      const { rows } = await client.query(
        `INSERT INTO lab_analyzer_models
           (code, vendor, name, driver, supports_host_query, max_barcode_length, query_timeout_s,
            no_order_reply)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [
          input.code,
          input.vendor,
          input.name,
          input.driver,
          input.supportsHostQuery,
          input.maxBarcodeLength,
          input.queryTimeoutS,
          input.noOrderReply,
        ],
      );
      await writeLabAudit(client, {
        actorId,
        entity: "analyzer_model",
        entityId: rows[0].id,
        action: "create",
        after: auditView(rows[0]),
      });
      return shape(rows[0]);
    } catch (error) {
      throw uniqueViolation(error, UNIQUE);
    }
  }, db);
}

export function updateModel(id, input, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_analyzer_models", id, "Analyzer model");
    refuseStale(current, input.expectedUpdatedAt, "analyzer model");
    const { rows } = await client.query(
      `UPDATE lab_analyzer_models
          SET vendor = $2, name = $3, driver = $4, supports_host_query = $5,
              max_barcode_length = $6, query_timeout_s = $7, no_order_reply = $8, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [
        id,
        input.vendor,
        input.name,
        input.driver,
        input.supportsHostQuery,
        input.maxBarcodeLength,
        input.queryTimeoutS,
        input.noOrderReply,
      ],
    );
    if (!input.supportsHostQuery) {
      await client.query(
        `UPDATE lab_analyzers SET mode = 'results_only', updated_at = now()
          WHERE model_id = $1 AND mode = 'host_query'`,
        [id],
      );
    }
    await bumpConfigVersion(client, { modelId: id });
    await writeLabAudit(client, {
      actorId,
      entity: "analyzer_model",
      entityId: id,
      action: "update",
      before: auditView(current),
      after: auditView(rows[0]),
    });
    return shape(rows[0]);
  }, db);
}
