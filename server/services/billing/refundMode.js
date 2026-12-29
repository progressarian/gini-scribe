import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import { REFUND_MODES } from "../../../shared/billingVocab.js";
import { writeAudit } from "./audit.js";
import {
  cleanUuid,
  drawerHolds,
  DRAWER_MODE,
  NEW_TAKE_MODES,
  refreshClosedDrawer,
  TAKE_MODES,
} from "./cashShifts.js";
import { auditFields, wholeNumber } from "./common.js";
import { REFERENCE_MAX, refundPlan, restoreDepositLegs } from "./payments.js";
import { httpError, inTransaction } from "./transaction.js";
import { lockVisitsOfBills } from "../giniflow/visitGate.js";

const REASON_MIN = 5;
const REASON_MAX = 300;

const REQUEST_COLUMNS = `id, status, requested_mode, approved_mode, mode_reason, credit_note_id`;

export async function paidOutOn(db, creditNoteId) {
  const { rows } = await db.query(
    `SELECT id, mode, amount, reference, upi_app, shift_id FROM payments
      WHERE bill_id = $1 AND direction = 'out' ORDER BY received_at, id`,
    [creditNoteId],
  );
  return rows;
}

export function refundModeChoices(due, paidOut) {
  if (due > 0) return REFUND_MODES;
  const correctable =
    paidOut.length > 0 && paidOut.every((payment) => TAKE_MODES.includes(payment.mode));
  return correctable ? NEW_TAKE_MODES : [];
}

function cleanChange(input) {
  const version = wholeNumber(input?.version, "Version", { min: 0 });
  if (version === undefined) {
    throw httpError(400, "Send the credit note's version so nothing is lost");
  }
  const mode = typeof input?.mode === "string" ? input.mode.trim().toLowerCase() : "";
  const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
  if (reason.length < REASON_MIN) throw httpError(400, "Say why the refund method is changing");
  if (reason.length > REASON_MAX) {
    throw httpError(400, `The reason is too long — keep it under ${REASON_MAX} letters`);
  }
  const typed = typeof input?.reference === "string" ? input.reference.trim() : "";
  if (typed.length > REFERENCE_MAX) {
    throw httpError(400, `The reference is too long — keep it under ${REFERENCE_MAX} letters`);
  }
  const given = input?.payment_id;
  const paymentId =
    given === undefined || given === null || given === "" ? null : cleanUuid(given, "payout");
  return {
    version,
    mode,
    reason,
    paymentId,
    reference: mode === DRAWER_MODE ? null : typed || null,
  };
}

async function lockRefund(client, creditNoteId) {
  const { rows: requests } = await client.query(
    `SELECT ${REQUEST_COLUMNS} FROM billing_requests
      WHERE credit_note_id = $1 AND kind = 'refund' FOR UPDATE`,
    [creditNoteId],
  );
  const request = requests[0];
  if (!request?.approved_mode) {
    throw httpError(409, "This credit note has no approved refund, so its method can't be changed");
  }
  await client.query(
    `SELECT id FROM bills
      WHERE id = $1 OR id = (SELECT original_bill_id FROM bills WHERE id = $1)
      ORDER BY id FOR UPDATE`,
    [creditNoteId],
  );
  return request;
}

async function shiftAfter(client, payment, mode) {
  if (!payment.shift_id || mode !== DRAWER_MODE || payment.mode === DRAWER_MODE) {
    return payment.shift_id;
  }
  const holds = await drawerHolds(client, payment.shift_id, paise(payment.amount));
  return holds ? payment.shift_id : null;
}

async function correctPaidOut(client, payment, wanted, ctx) {
  const sameMode = payment.mode === wanted.mode;
  const reference = wanted.reference ?? (sameMode ? payment.reference : null);
  if (sameMode && reference === payment.reference) return false;
  const shiftId = await shiftAfter(client, payment, wanted.mode);
  const { rows } = await client.query(
    `UPDATE payments SET mode = $2, reference = $3, shift_id = $4,
                         upi_app = CASE WHEN $6 THEN upi_app END,
                         updated_at = NOW(), updated_by = $5
      WHERE id = $1 RETURNING mode, reference, upi_app, shift_id`,
    [payment.id, wanted.mode, reference, shiftId, ctx?.actorId ?? null, sameMode],
  );
  const { id, amount: _amount, ...before } = payment;
  await writeAudit(client, {
    entity: "payments",
    entityId: id,
    action: "update",
    before,
    after: { ...rows[0], reason: wanted.reason },
    ...auditFields(ctx),
  });
  return true;
}

async function correctAllPaidOut(client, paidOut, wanted, ctx) {
  let changed = false;
  for (const payment of paidOut) {
    changed = (await correctPaidOut(client, payment, wanted, ctx)) || changed;
  }
  const shiftIds = new Set(paidOut.map((payment) => payment.shift_id).filter(Boolean));
  if (changed) {
    for (const shiftId of [...shiftIds].sort()) await refreshClosedDrawer(client, shiftId, ctx);
  }
  return changed;
}

async function saveApprovedMode(client, request, wanted, ctx) {
  const { rows } = await client.query(
    `UPDATE billing_requests
        SET approved_mode = $2, mode_reason = $3, updated_at = NOW(), updated_by = $4
      WHERE id = $1 RETURNING ${REQUEST_COLUMNS}`,
    [request.id, wanted.mode, wanted.reason, ctx?.actorId ?? null],
  );
  await writeAudit(client, {
    entity: "billing_requests",
    entityId: request.id,
    action: "update",
    before: request,
    after: rows[0],
    ...auditFields(ctx),
  });
}

export const payoutModeChoices = (mode) => (TAKE_MODES.includes(mode) ? NEW_TAKE_MODES : []);

async function correctOnePaidOut(client, id, request, paidOut, wanted, due, ctx) {
  const payment = paidOut.find((row) => row.id === wanted.paymentId);
  if (!payment) {
    throw httpError(404, "That payout is no longer on this credit note — open it again");
  }
  const choices = payoutModeChoices(payment.mode);
  if (!choices.length) throw httpError(409, "This payout's method can't be changed any more");
  if (!choices.includes(wanted.mode)) {
    throw httpError(400, `The refund method must be one of: ${choices.join(", ")}`);
  }
  if (!(await correctPaidOut(client, payment, wanted, ctx))) {
    throw httpError(400, "That is already this payout's method");
  }
  if (payment.shift_id) await refreshClosedDrawer(client, payment.shift_id, ctx);
  const after = await paidOutOn(client, id);
  const oneMode = after.every((row) => row.mode === wanted.mode);
  if (!due && oneMode && request.approved_mode !== wanted.mode) {
    await saveApprovedMode(client, request, wanted, ctx);
  }
}

export async function changeRefundMode(creditNoteId, input, ctx, db = pool) {
  const wanted = cleanChange(input);
  return inTransaction(async (client) => {
    const { credit_note_id: id, original_bill_id: billId } = await refundPlan(creditNoteId, client);
    await lockVisitsOfBills(client, [id, billId]);
    const request = await lockRefund(client, id);
    const plan = await refundPlan(id, client);
    if (plan.version !== wanted.version) {
      throw httpError(
        409,
        "This credit note changed while you were working on it — open it again",
        { version: plan.version },
      );
    }
    const paidOut = await paidOutOn(client, id);
    if (wanted.paymentId) {
      await correctOnePaidOut(client, id, request, paidOut, wanted, plan.due, ctx);
      await client.query(
        `UPDATE bills SET version = version + 1, updated_at = NOW(), updated_by = $2 WHERE id = $1`,
        [id, ctx?.actorId ?? null],
      );
      return { ...(await refundPlan(id, client)), kept_as_deposit: 0 };
    }
    const choices = refundModeChoices(plan.due, paidOut);
    if (!choices.length) {
      throw httpError(409, "This refund's method can't be changed any more");
    }
    if (!choices.includes(wanted.mode)) {
      throw httpError(400, `The refund method must be one of: ${choices.join(", ")}`);
    }
    const settled = plan.due === 0;
    const corrected = settled && (await correctAllPaidOut(client, paidOut, wanted, ctx));
    if (!corrected && request.approved_mode === wanted.mode) {
      throw httpError(400, "That is already the refund's method");
    }
    await saveApprovedMode(client, request, wanted, ctx);
    await client.query(
      `UPDATE bills SET version = version + 1, updated_at = NOW(), updated_by = $2 WHERE id = $1`,
      [id, ctx?.actorId ?? null],
    );
    const kept = settled ? 0 : await restoreDepositLegs(client, id, ctx);
    return { ...(await refundPlan(id, client)), kept_as_deposit: kept };
  }, db);
}
