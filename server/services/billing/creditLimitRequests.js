import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import {
  announceRequest,
  audit,
  finishCreate,
  insertRequest,
  readRequestIn,
} from "./billingRequests.js";
import { cleanReason } from "./bills.js";
import { cleanMoney, wholeNumber } from "./common.js";
import { creditOf } from "./payLaterCredit.js";
import { httpError, inTransaction } from "./transaction.js";

async function patientOf(db, value) {
  const id = wholeNumber(value, "Patient", { min: 1 });
  if (id === undefined) throw httpError(400, "Choose a patient");
  const { rows } = await db.query(`SELECT id, name, file_no FROM patients WHERE id = $1`, [id]);
  if (!rows.length) throw httpError(404, "That patient no longer exists");
  return rows[0];
}

async function latestRequest(db, patientId, status) {
  const { rows } = await db.query(
    `SELECT id FROM billing_requests
      WHERE patient_id = $1 AND kind = 'credit_limit' ${status ? "AND status = $2" : ""}
      ORDER BY requested_at DESC LIMIT 1`,
    status ? [patientId, status] : [patientId],
  );
  return rows.length ? readRequestIn(db, rows[0].id) : null;
}

export async function patientCredit(patientId, db = pool) {
  const patient = await patientOf(db, patientId);
  return {
    patient,
    ...(await creditOf(db, patient.id)),
    request: await latestRequest(db, patient.id),
  };
}

async function requestVisit(client, patientId, billId) {
  if (!billId) return { bill_id: null, visit_id: null };
  const { rows } = await client.query(`SELECT id, visit_id, patient_id FROM bills WHERE id = $1`, [
    billId,
  ]);
  if (!rows.length) throw httpError(404, "That bill no longer exists");
  if (rows[0].patient_id !== patientId) {
    throw httpError(409, "That bill belongs to another patient");
  }
  return { bill_id: rows[0].id, visit_id: rows[0].visit_id };
}

export async function askCreditLimit(patientId, input, ctx, db = pool) {
  if (!ctx?.actorId) throw httpError(401, "Sign in again to send a request");
  const amount = cleanMoney(input?.amount, "The limit asked for");
  const reason = cleanReason(input?.reason, "Say why this patient needs a higher limit");
  const request = await inTransaction(async (client) => {
    const patient = await patientOf(client, patientId);
    const credit = await creditOf(client, patient.id);
    if (credit.limit === null) {
      throw httpError(409, "There is no pay later limit, so nothing needs to be asked for");
    }
    if (paise(amount) <= credit.limit) {
      throw httpError(400, "Ask for more than the limit this patient has now");
    }
    if (await latestRequest(client, patient.id, "pending")) {
      throw httpError(409, "A higher limit for this patient is already waiting for an admin");
    }
    const id = await insertRequest(
      client,
      {
        kind: "credit_limit",
        patient_id: patient.id,
        ...(await requestVisit(client, patient.id, input?.bill_id)),
        amount,
        reason,
        requested_by: ctx.actorId,
      },
      ctx,
    );
    return finishCreate(client, id, ctx);
  }, db).catch((error) => {
    if (error.code !== "23505") throw error;
    throw httpError(409, "A higher limit for this patient is already waiting for an admin");
  });
  await announceRequest("created", request.id, db);
  return request;
}

export async function removeExtraLimit(patientId, input, ctx, db = pool) {
  const note = cleanReason(input?.note, "Say why the extra limit is being removed");
  const ids = await inTransaction(async (client) => {
    const patient = await patientOf(client, patientId);
    const { rows } = await client.query(
      `SELECT id FROM billing_requests
        WHERE patient_id = $1 AND kind = 'credit_limit' AND status = 'approved'
        ORDER BY id FOR UPDATE`,
      [patient.id],
    );
    if (!rows.length) throw httpError(409, "This patient has no extra limit to remove");
    for (const { id } of rows) {
      const before = await readRequestIn(client, id);
      await client.query(
        `UPDATE billing_requests
            SET status = 'withdrawn', decision_note = $2, decided_by = $3, decided_at = NOW(),
                updated_at = NOW(), updated_by = $3
          WHERE id = $1`,
        [id, note, ctx?.actorId ?? null],
      );
      await audit(client, {
        id,
        action: "cancel",
        before,
        after: await readRequestIn(client, id),
        ctx,
      });
    }
    return rows.map((row) => row.id);
  }, db);
  for (const id of ids) await announceRequest("withdrawn", id, db);
  return patientCredit(patientId, db);
}
