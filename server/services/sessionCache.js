import pool from "../config/db.js";

const CONFIRMED_FOR_MS = 30 * 1000;
const MAX_REMEMBERED = 5000;
const confirmedUntil = new Map();

function dropExpired(now) {
  for (const [jti, until] of confirmedUntil) if (until <= now) confirmedUntil.delete(jti);
}

export async function sessionIsLive(jti, db = pool) {
  const now = Date.now();
  if (confirmedUntil.get(jti) > now) return true;
  const { rows } = await db.query(
    "SELECT expires_at FROM auth_sessions WHERE token=$1 AND expires_at > NOW()",
    [jti],
  );
  if (rows.length === 0) {
    confirmedUntil.delete(jti);
    return false;
  }
  if (confirmedUntil.size >= MAX_REMEMBERED) dropExpired(now);
  confirmedUntil.set(jti, Math.min(now + CONFIRMED_FOR_MS, new Date(rows[0].expires_at).getTime()));
  return true;
}

export function forgetSessions() {
  confirmedUntil.clear();
}
