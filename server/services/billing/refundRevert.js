import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import { writeAudit } from "./audit.js";
import { refreshClosedDrawer, TAKE_MODES } from "./cashShifts.js";
import { auditFields, wholeNumber } from "./common.js";
import { lockVisitsOfBills } from "../giniflow/visitGate.js";
import { assertNotEditing } from "./editLock.js";
import { syncMemberships } from "./membershipCards.js";
import { refundPlan, settlePaidBill } from "./payments.js";
import { httpError, inTransaction } from "./transaction.js";

export const REVERT_REASON_MIN = 5;
export const REVERT_REASON_MAX = 300;

const ZEROED = [
  "actual_amount",
  "discount_amount",
  "tax_amount",
  "patient_payable",
  "claim_amount",
  "adjustment_amount",
  "round_off",
  "paid_amount",
];

const REVERTED_SQL = `
  SELECT n.id, n.bill_no, n.credit_kind, n.cancelled_at, n.cancel_reason, u.name AS reverted_by, a.before, a.after
    FROM bills n
    LEFT JOIN doctors u ON u.id = n.cancelled_by
    JOIN LATERAL (
      SELECT x.before, x.after FROM billing_audit x
       WHERE x.entity = 'bills' AND x.entity_id = n.id::text AND x.after ? 'refund_reverted'
       ORDER BY x.at DESC, x.id DESC LIMIT 1
    ) a ON TRUE
   WHERE n.original_bill_id = $1 AND n.bill_type = 'credit_note' AND n.status = 'cancelled'
   ORDER BY n.cancelled_at DESC, n.id`;

const isDiscount = (note) => note.credit_kind === "discount";
const kindOf = (note) => (isDiscount(note) ? "discount" : "refund");

export function revertRefusal({ creditKind, requestKind, paidModes }) {
  if (creditKind !== "discount" && (creditKind !== "refund" || requestKind !== "refund")) {
    return "Only a refund or a discount can be reverted, not a consultant change or test cancellation";
  }
  if (paidModes.some((mode) => !TAKE_MODES.includes(mode))) {
    return `This ${creditKind} went to the patient's deposit or through HealthRay, so it can't be reverted here`;
  }
  return null;
}

function cleanRevert(input) {
  const version = wholeNumber(input?.version, "Version", { min: 0 });
  if (version === undefined) {
    throw httpError(400, "Send the credit note's version so nothing is lost");
  }
  const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
  if (reason.length < REVERT_REASON_MIN) {
    throw httpError(400, "Say why this is being reverted");
  }
  if (reason.length > REVERT_REASON_MAX) {
    throw httpError(400, `The reason is too long — keep it under ${REVERT_REASON_MAX} letters`);
  }
  return { version, reason, moneyHeld: input?.money_held === true };
}

async function lockRequestOf(client, creditNoteId) {
  const { rows } = await client.query(
    `SELECT * FROM billing_requests WHERE credit_note_id = $1 FOR UPDATE`,
    [creditNoteId],
  );
  return rows[0] ?? null;
}

async function lockBills(client, creditNoteId, billId) {
  const { rows } = await client.query(
    `SELECT * FROM bills WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
    [[creditNoteId, billId]],
  );
  return {
    note: rows.find((row) => row.id === creditNoteId),
    bill: rows.find((row) => row.id === billId),
  };
}

function assertRevertable({ note, bill, request, payments, wanted }) {
  const kind = kindOf(note);
  if (note.status !== "final") {
    throw httpError(409, `Credit note ${note.bill_no} was already reverted`);
  }
  if (note.version !== wanted.version) {
    throw httpError(409, "This credit note changed while you were working on it — open it again", {
      version: note.version,
    });
  }
  const refusal = revertRefusal({
    creditKind: note.credit_kind,
    requestKind: request?.kind,
    paidModes: payments.map((payment) => payment.mode),
  });
  if (refusal) throw httpError(409, refusal);
  if (bill.status !== "final") {
    throw httpError(409, `Bill ${bill.bill_no} is not final, so its ${kind} can't be reverted`);
  }
  if (bill.replaced_by_bill_id) {
    throw httpError(
      409,
      `Bill ${bill.bill_no} was replaced by a corrected bill, so its ${kind} can't be reverted`,
    );
  }
  if (bill.claim_status === "cleared") {
    throw httpError(
      409,
      `The claim on bill ${bill.bill_no} has already been paid, so its ${kind} can't be reverted`,
    );
  }
  if (payments.length && !wanted.moneyHeld) {
    throw httpError(
      400,
      "Confirm the hospital has this money — if the patient still has it, collect it back first",
      { code: "money_not_confirmed" },
    );
  }
}

async function removePayOuts(client, payments, wanted, ctx) {
  if (!payments.length) return;
  await client.query(`DELETE FROM payments WHERE id = ANY($1::uuid[])`, [
    payments.map((payment) => payment.id),
  ]);
  for (const payment of payments) {
    await writeAudit(client, {
      entity: "payments",
      entityId: payment.id,
      action: "delete",
      before: payment,
      after: { reason: wanted.reason },
      ...auditFields(ctx),
    });
  }
  const shiftIds = new Set(payments.map((payment) => payment.shift_id).filter(Boolean));
  for (const shiftId of [...shiftIds].sort()) await refreshClosedDrawer(client, shiftId, ctx);
}

async function refuseLaterCredits(client, note, noteLines) {
  const { rows } = await client.query(
    `SELECT n.bill_no FROM bill_lines x JOIN bills n ON n.id = x.bill_id
      WHERE x.credited_line_id = ANY($1::uuid[]) AND n.id <> $2 AND n.status = 'final'
        AND n.credit_kind <> 'discount' AND n.created_at >= $3
      ORDER BY n.created_at DESC, n.id LIMIT 1`,
    [noteLines.map((line) => line.credited_line_id), note.id, note.created_at],
  );
  if (!rows.length) return;
  throw httpError(
    409,
    `Credit note ${rows[0].bill_no} was made on the same items after this discount, so the discount can't be reverted while it stands`,
    { code: "credited_later" },
  );
}

async function restoreLines(client, note, noteLines, ctx) {
  const credited = noteLines.map((line) => line.credited_line_id);
  await client.query(`DELETE FROM bill_lines WHERE id = ANY($1::uuid[])`, [
    noteLines.map((line) => line.id),
  ]);
  if (isDiscount(note)) return [];
  await client.query("SAVEPOINT refund_revert_lines");
  try {
    const { rows } = await client.query(
      `UPDATE bill_lines l SET is_live = TRUE, updated_at = NOW(), updated_by = $2
        WHERE l.id = ANY($1::uuid[]) AND NOT l.is_live
          AND l.quantity > COALESCE((SELECT SUM(x.quantity) FROM bill_lines x
                                      WHERE x.credited_line_id = l.id), 0)
        RETURNING l.id, l.bill_name`,
      [credited, ctx?.actorId ?? null],
    );
    await client.query("RELEASE SAVEPOINT refund_revert_lines");
    return rows;
  } catch (error) {
    if (error.code !== "23505") throw error;
    await client.query("ROLLBACK TO SAVEPOINT refund_revert_lines");
    throw httpError(
      409,
      "A refunded item was already billed again on this visit, so this refund can't be reverted",
      { code: "billed_again" },
    );
  }
}

async function withdrawRequest(client, request, wanted, ctx) {
  if (!request) return;
  const { rows } = await client.query(
    `UPDATE billing_requests
        SET status = 'withdrawn', credit_note_id = NULL, approved_mode = NULL, mode_reason = NULL,
            decision_note = $2, decided_by = $3, decided_at = NOW(),
            updated_at = NOW(), updated_by = $3
      WHERE id = $1 RETURNING *`,
    [request.id, `Refund reverted — ${wanted.reason}`, ctx?.actorId ?? null],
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

async function cancelNote(client, { note, noteLines, payments, wanted }, ctx) {
  const { rows } = await client.query(
    `UPDATE bills
        SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $2, cancel_reason = $3,
            ${ZEROED.map((column) => `${column} = 0`).join(", ")},
            version = version + 1, updated_at = NOW(), updated_by = $2
      WHERE id = $1 RETURNING *`,
    [note.id, ctx?.actorId ?? null, wanted.reason],
  );
  await writeAudit(client, {
    entity: "bills",
    entityId: note.id,
    action: "cancel",
    before: { ...note, lines: noteLines, payments },
    after: {
      ...rows[0],
      refund_reverted: {
        credited: paise(note.patient_payable),
        paid_back: paise(note.paid_amount),
        items: noteLines.map((line) => line.bill_name),
      },
    },
    ...auditFields(ctx),
  });
}

async function reopenBill(client, { bill, note, restored, wanted }, ctx) {
  const claimBack = bill.claim_status === "none" && Number(note.claim_amount) > 0;
  const { rows } = await client.query(
    `UPDATE bills
        SET claim_status = CASE WHEN $2 THEN 'pending' ELSE claim_status END,
            version = version + 1, updated_at = NOW(), updated_by = $3
      WHERE id = $1 RETURNING *`,
    [bill.id, claimBack, ctx?.actorId ?? null],
  );
  await writeAudit(client, {
    entity: "bills",
    entityId: bill.id,
    action: "update",
    before: bill,
    after: {
      ...rows[0],
      reverted_credit_note_id: note.id,
      reverted_credit_note_no: note.bill_no,
      restored_lines: restored.map((line) => line.id),
      reason: wanted.reason,
    },
    ...auditFields(ctx),
  });
}

export async function revertCredit(creditNoteId, input, ctx, db = pool) {
  const wanted = cleanRevert(input);
  if (!ctx?.actorId) throw httpError(401, "Sign in again to revert this credit note");
  return inTransaction(async (client) => {
    const { credit_note_id: id, original_bill_id: billId } = await refundPlan(creditNoteId, client);
    await lockVisitsOfBills(client, [id, billId]);
    const request = await lockRequestOf(client, id);
    const { note, bill } = await lockBills(client, id, billId);
    const { rows: payments } = await client.query(
      `SELECT * FROM payments WHERE bill_id = $1 ORDER BY id FOR UPDATE`,
      [id],
    );
    assertRevertable({ note, bill, request, payments, wanted });
    await assertNotEditing(client, bill.id, `reverting its ${kindOf(note)}`);
    const { rows: noteLines } = await client.query(
      `SELECT * FROM bill_lines WHERE bill_id = $1 ORDER BY line_no, id`,
      [id],
    );
    if (isDiscount(note)) await refuseLaterCredits(client, note, noteLines);
    await removePayOuts(client, payments, wanted, ctx);
    const restored = await restoreLines(client, note, noteLines, ctx);
    await withdrawRequest(client, request, wanted, ctx);
    await cancelNote(client, { note, noteLines, payments, wanted }, ctx);
    await reopenBill(client, { bill, note, restored, wanted }, ctx);
    await syncMemberships(client, bill.id, ctx);
    await settlePaidBill(client, bill.id, ctx);
    return {
      credit_note_id: note.id,
      credit_note_no: note.bill_no,
      bill_id: bill.id,
      bill_no: bill.bill_no,
      credited: paise(note.patient_payable),
      paid_back: paise(note.paid_amount),
      restored: restored.map((line) => line.bill_name),
    };
  }, db);
}

export async function listReverted(billId, db = pool) {
  const { rows } = await db.query(REVERTED_SQL, [billId]);
  return rows.map((row) => ({
    id: row.id,
    bill_no: row.bill_no,
    credit_kind: row.credit_kind,
    reason: row.cancel_reason,
    reverted_at: row.cancelled_at,
    reverted_by: row.reverted_by ?? null,
    paid: (row.before?.payments ?? []).map((payment) => ({
      mode: payment.mode,
      amount: paise(payment.amount),
    })),
    ...row.after.refund_reverted,
  }));
}
