import bcrypt from "bcrypt";
import pool from "../config/db.js";
import { httpError, inTransaction } from "./billing/transaction.js";
import { audit, cleanDoctorId, lockDoctor } from "./doctorRemoval.js";

const PIN_HASH_ROUNDS = 10;

const PIN_PATTERN = /^\d{4}$/;

async function signOutEverywhere(client, doctorId) {
  const sessions = await client.query(`DELETE FROM auth_sessions WHERE doctor_id = $1`, [doctorId]);
  const tokens = await client.query(
    `UPDATE refresh_tokens SET revoked_at = NOW()
      WHERE kind = 'doctor' AND doctor_id = $1 AND revoked_at IS NULL`,
    [doctorId],
  );
  return { sessions_revoked: sessions.rowCount, refresh_tokens_revoked: tokens.rowCount };
}

export async function resetDoctorPin(doctorId, input, ctx, db = pool) {
  const id = cleanDoctorId(doctorId);
  const pin = typeof input?.pin === "string" ? input.pin : "";
  if (!PIN_PATTERN.test(pin)) throw httpError(400, "Enter a 4-digit PIN, numbers only");
  const pinHash = await bcrypt.hash(pin, PIN_HASH_ROUNDS);
  return inTransaction(async (client) => {
    const doctor = await lockDoctor(client, id);
    if (doctor.is_active === false) {
      throw httpError(409, `${doctor.name} was deleted — restore them before resetting their PIN`);
    }
    await client.query(`UPDATE doctors SET pin = $2 WHERE id = $1`, [id, pinHash]);
    const self = id === ctx?.actorId;
    const revoked = self
      ? { sessions_revoked: 0, refresh_tokens_revoked: 0 }
      : await signOutEverywhere(client, id);
    await audit(client, ctx?.actorId ?? null, "reset_pin", id, { ip: ctx?.ip ?? null, ...revoked });
    return { doctor: { id: doctor.id, name: doctor.name }, signed_out: !self, ...revoked };
  }, db);
}
