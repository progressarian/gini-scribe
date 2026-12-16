import pool from "../../../config/db.js";
import { httpError, inTransaction } from "../../billing/transaction.js";
import { writeLabAudit } from "../../labLabels/audit.js";
import { bumpConfigVersion } from "../config.js";
import { lockRow, refuseStale, uniqueViolation } from "./common.js";
import { TRANSPORT } from "../../../../shared/labBridge.js";

const UNIQUE = {
  lab_analyzers_active_name: "Another active analyzer already has this name",
  lab_analyzers_active_port: "Another active analyzer on this bridge already uses this port",
};

const shape = (row) => ({
  id: row.id,
  bridgeId: row.bridge_id,
  bridgeName: row.bridge_name,
  modelId: row.model_id,
  modelName: row.model_name,
  modelCode: row.model_code,
  supportsHostQuery: row.supports_host_query,
  name: row.name,
  serialNo: row.serial_no,
  section: row.section,
  transport: row.transport,
  port: row.port,
  host: row.host,
  baud: row.baud,
  dataBits: row.data_bits,
  parity: row.parity,
  stopBits: row.stop_bits,
  mode: row.mode,
  isActive: row.is_active,
  linkState: row.link_state,
  lastSeenAt: row.last_seen_at,
  pendingResults: row.pending_results === undefined ? undefined : Number(row.pending_results),
  updatedAt: row.updated_at,
});

const auditView = (row) => ({
  bridgeId: row.bridge_id,
  modelId: row.model_id,
  name: row.name,
  serialNo: row.serial_no,
  section: row.section,
  transport: row.transport,
  port: row.port,
  host: row.host,
  baud: row.baud,
  dataBits: row.data_bits,
  parity: row.parity,
  stopBits: row.stop_bits,
  mode: row.mode,
  isActive: row.is_active,
});

const SELECT = `
  SELECT a.*, b.name AS bridge_name, m.name AS model_name, m.code AS model_code,
         m.supports_host_query,
         (SELECT count(*) FROM lab_analyzer_results r
           WHERE r.analyzer_id = a.id AND r.status IN ('pending', 'unmatched')) AS pending_results
    FROM lab_analyzers a
    JOIN lab_bridges b ON b.id = a.bridge_id
    JOIN lab_analyzer_models m ON m.id = a.model_id`;

export async function listAnalyzers(db = pool) {
  const { rows } = await db.query(`${SELECT} ORDER BY a.is_active DESC, a.name`);
  return rows.map(shape);
}

async function readAnalyzer(client, id) {
  const { rows } = await client.query(`${SELECT} WHERE a.id = $1`, [id]);
  return shape(rows[0]);
}

async function checkRefs(client, input) {
  const { rows } = await client.query(
    `SELECT (SELECT is_active FROM lab_bridges WHERE id = $1) AS bridge_active,
            (SELECT supports_host_query FROM lab_analyzer_models WHERE id = $2 AND is_active) AS host_query`,
    [input.bridgeId, input.modelId],
  );
  const { bridge_active: bridgeActive, host_query: hostQuery } = rows[0];
  if (!bridgeActive) throw httpError(400, "Pick an active bridge");
  if (hostQuery === null) throw httpError(400, "Pick an active analyzer model");
  if (input.mode === "host_query" && !hostQuery) {
    throw httpError(400, "This model cannot ask Scribe for orders. Use Results only");
  }
}

const lineValues = (input) => {
  const serial = input.transport === TRANSPORT.SERIAL;
  return [
    serial ? input.baud : null,
    serial ? input.dataBits : null,
    serial ? input.parity : null,
    serial ? input.stopBits : null,
    input.transport === TRANSPORT.TCP_CLIENT ? input.host : null,
  ];
};

export function createAnalyzer(input, actorId, db = pool) {
  return inTransaction(async (client) => {
    await checkRefs(client, input);
    try {
      const { rows } = await client.query(
        `INSERT INTO lab_analyzers
           (bridge_id, model_id, name, serial_no, section, transport, port,
            baud, data_bits, parity, stop_bits, host, mode, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
        [
          input.bridgeId,
          input.modelId,
          input.name,
          input.serialNo ?? null,
          input.section ?? null,
          input.transport,
          input.port,
          ...lineValues(input),
          input.mode,
          actorId,
        ],
      );
      await bumpConfigVersion(client, { bridgeIds: [input.bridgeId] });
      await writeLabAudit(client, {
        actorId,
        entity: "analyzer",
        entityId: rows[0].id,
        action: "create",
        after: auditView(rows[0]),
      });
      return readAnalyzer(client, rows[0].id);
    } catch (error) {
      throw uniqueViolation(error, UNIQUE);
    }
  }, db);
}

export function updateAnalyzer(id, input, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_analyzers", id, "Analyzer");
    refuseStale(current, input.expectedUpdatedAt, "analyzer");
    await checkRefs(client, input);
    try {
      const { rows } = await client.query(
        `UPDATE lab_analyzers
            SET bridge_id = $2, model_id = $3, name = $4, serial_no = $5, section = $6,
                transport = $7, port = $8, baud = $9, data_bits = $10, parity = $11,
                stop_bits = $12, host = $13, mode = $14, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [
          id,
          input.bridgeId,
          input.modelId,
          input.name,
          input.serialNo ?? null,
          input.section ?? null,
          input.transport,
          input.port,
          ...lineValues(input),
          input.mode,
        ],
      );
      await bumpConfigVersion(client, { bridgeIds: [current.bridge_id, input.bridgeId] });
      await writeLabAudit(client, {
        actorId,
        entity: "analyzer",
        entityId: id,
        action: "update",
        before: auditView(current),
        after: auditView(rows[0]),
      });
      return readAnalyzer(client, id);
    } catch (error) {
      throw uniqueViolation(error, UNIQUE);
    }
  }, db);
}

export function setAnalyzerActive(id, { isActive, expectedUpdatedAt }, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_analyzers", id, "Analyzer");
    refuseStale(current, expectedUpdatedAt, "analyzer");
    if (!isActive) {
      const { rows } = await client.query(
        `SELECT count(*)::int AS n FROM lab_analyzer_results
          WHERE analyzer_id = $1 AND status IN ('pending', 'unmatched')`,
        [id],
      );
      if (rows[0].n) {
        throw httpError(
          409,
          `${current.name} has ${rows[0].n} result${rows[0].n === 1 ? "" : "s"} waiting for review. Verify or reject them first`,
        );
      }
    } else {
      await checkRefs(client, {
        bridgeId: current.bridge_id,
        modelId: current.model_id,
        mode: current.mode,
      });
    }
    try {
      const { rows } = await client.query(
        `UPDATE lab_analyzers SET is_active = $2, updated_at = now() WHERE id = $1 RETURNING *`,
        [id, isActive],
      );
      await bumpConfigVersion(client, { bridgeIds: [current.bridge_id] });
      await writeLabAudit(client, {
        actorId,
        entity: "analyzer",
        entityId: id,
        action: isActive ? "activate" : "deactivate",
        before: auditView(current),
        after: auditView(rows[0]),
      });
      return readAnalyzer(client, id);
    } catch (error) {
      throw uniqueViolation(error, UNIQUE);
    }
  }, db);
}
