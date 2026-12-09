import pool from "../../../config/db.js";
import { httpError, inTransaction } from "../../billing/transaction.js";
import { writeLabAudit } from "../../labLabels/audit.js";
import { generateBridgeKey } from "../keys.js";
import { lockRow, refuseStale, uniqueViolation } from "./common.js";

const STALE_AFTER_MS = 5 * 60000;

const UNIQUE = { lab_bridges_active_name: "Another active bridge already has this name" };

const shape = (row) => ({
  id: row.id,
  name: row.name,
  location: row.location,
  keyPrefix: row.api_key_prefix,
  keyIssuedAt: row.key_issued_at,
  keyRevokedAt: row.key_revoked_at,
  hasLiveKey: Boolean(row.api_key_hash) && !row.key_revoked_at,
  configVersion: row.config_version,
  lastHeartbeatAt: row.last_heartbeat_at,
  online:
    Boolean(row.last_heartbeat_at) &&
    Date.now() - new Date(row.last_heartbeat_at).getTime() < STALE_AFTER_MS,
  runningConfigVersion: row.heartbeat?.configVersion ?? null,
  outbox: row.heartbeat?.outbox ?? null,
  version: row.version,
  supportedDrivers: row.supported_drivers,
  isActive: row.is_active,
  analyzerCount: row.analyzer_count === undefined ? undefined : Number(row.analyzer_count),
  updatedAt: row.updated_at,
});

const auditView = (row) => ({
  name: row.name,
  location: row.location,
  keyPrefix: row.api_key_prefix,
  keyRevokedAt: row.key_revoked_at,
  isActive: row.is_active,
});

export async function listBridges(db = pool) {
  const { rows } = await db.query(
    `SELECT b.*, (SELECT count(*) FROM lab_analyzers a WHERE a.bridge_id = b.id AND a.is_active)
              AS analyzer_count
       FROM lab_bridges b
      ORDER BY b.is_active DESC, b.name`,
  );
  return rows.map(shape);
}

export function createBridge(input, actorId, db = pool) {
  return inTransaction(async (client) => {
    try {
      const { rows } = await client.query(
        `INSERT INTO lab_bridges (name, location, created_by) VALUES ($1, $2, $3) RETURNING *`,
        [input.name, input.location ?? null, actorId],
      );
      await writeLabAudit(client, {
        actorId,
        entity: "bridge",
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

export function updateBridge(id, input, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_bridges", id, "Bridge");
    refuseStale(current, input.expectedUpdatedAt, "bridge");
    try {
      const { rows } = await client.query(
        `UPDATE lab_bridges SET name = $2, location = $3, updated_at = now() WHERE id = $1 RETURNING *`,
        [id, input.name, input.location ?? null],
      );
      await writeLabAudit(client, {
        actorId,
        entity: "bridge",
        entityId: id,
        action: "update",
        before: auditView(current),
        after: auditView(rows[0]),
      });
      return shape(rows[0]);
    } catch (error) {
      throw uniqueViolation(error, UNIQUE);
    }
  }, db);
}

export function setBridgeActive(id, { isActive, expectedUpdatedAt }, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_bridges", id, "Bridge");
    refuseStale(current, expectedUpdatedAt, "bridge");
    if (!isActive) {
      const { rows } = await client.query(
        `SELECT count(*)::int AS n FROM lab_analyzers WHERE bridge_id = $1 AND is_active`,
        [id],
      );
      if (rows[0].n) {
        throw httpError(
          409,
          `${current.name} still has ${rows[0].n} active analyzer${rows[0].n === 1 ? "" : "s"}. Move or turn them off first`,
        );
      }
    }
    try {
      const { rows } = await client.query(
        `UPDATE lab_bridges
            SET is_active = $2, updated_at = now(),
                key_revoked_at = CASE WHEN $2 THEN key_revoked_at ELSE COALESCE(key_revoked_at, now()) END
          WHERE id = $1 RETURNING *`,
        [id, isActive],
      );
      await writeLabAudit(client, {
        actorId,
        entity: "bridge",
        entityId: id,
        action: isActive ? "activate" : "deactivate",
        before: auditView(current),
        after: auditView(rows[0]),
      });
      return shape(rows[0]);
    } catch (error) {
      throw uniqueViolation(error, UNIQUE);
    }
  }, db);
}

export function issueBridgeKey(id, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_bridges", id, "Bridge");
    if (!current.is_active) throw httpError(409, "Turn the bridge on before issuing a key");
    const key = generateBridgeKey();
    const { rows } = await client.query(
      `UPDATE lab_bridges
          SET api_key_prefix = $2, api_key_hash = $3, key_issued_at = now(), key_revoked_at = NULL,
              updated_at = now()
        WHERE id = $1 RETURNING *`,
      [id, key.prefix, key.hash],
    );
    await writeLabAudit(client, {
      actorId,
      entity: "bridge",
      entityId: id,
      action: current.api_key_hash ? "rotate_key" : "issue_key",
      before: auditView(current),
      after: auditView(rows[0]),
    });
    return { bridge: shape(rows[0]), key: key.key };
  }, db);
}

export function revokeBridgeKey(id, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_bridges", id, "Bridge");
    if (!current.api_key_hash || current.key_revoked_at) {
      throw httpError(409, "This bridge has no live key to revoke");
    }
    const { rows } = await client.query(
      `UPDATE lab_bridges SET key_revoked_at = now(), updated_at = now() WHERE id = $1 RETURNING *`,
      [id],
    );
    await writeLabAudit(client, {
      actorId,
      entity: "bridge",
      entityId: id,
      action: "revoke_key",
      before: auditView(current),
      after: auditView(rows[0]),
    });
    return shape(rows[0]);
  }, db);
}
