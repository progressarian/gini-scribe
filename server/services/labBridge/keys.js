import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import pool from "../../config/db.js";

const KEY_PATTERN = /^glb_([a-f0-9]{12})_([A-Za-z0-9_-]{43})$/;

const hashOf = (key) => createHash("sha256").update(key, "utf8").digest("hex");

export function generateBridgeKey() {
  const prefix = randomBytes(6).toString("hex");
  const key = `glb_${prefix}_${randomBytes(32).toString("base64url")}`;
  return { key, prefix, hash: hashOf(key) };
}

export async function bridgeForKey(key, db = pool) {
  const match = KEY_PATTERN.exec(key || "");
  if (!match) return null;
  const { rows } = await db.query(
    `SELECT id, name, api_key_hash, config_version
       FROM lab_bridges
      WHERE api_key_prefix = $1 AND is_active AND key_revoked_at IS NULL`,
    [match[1]],
  );
  const bridge = rows[0];
  if (!bridge) return null;
  const sent = Buffer.from(hashOf(key), "hex");
  const stored = Buffer.from(bridge.api_key_hash, "hex");
  if (sent.length !== stored.length || !timingSafeEqual(sent, stored)) return null;
  return { id: bridge.id, name: bridge.name, configVersion: bridge.config_version };
}
