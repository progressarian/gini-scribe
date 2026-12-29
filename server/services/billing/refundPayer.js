import pool from "../../config/db.js";
import { CAPABILITIES, REFUND_CAPABILITY, hasCapability } from "../../../shared/permissions.js";
import { writeAudit } from "./audit.js";
import { cleanUuid } from "./cashShifts.js";
import { auditFields, wholeNumber } from "./common.js";
import { refundPlan } from "./payments.js";
import { httpError, inTransaction } from "./transaction.js";
import { lockVisitsOfBills } from "../giniflow/visitGate.js";

const REASON_MIN = 5;
const REASON_MAX = 300;

const PAYOUT_SQL = `
  SELECT id, received_by FROM payments
   WHERE id = $1 AND bill_id = $2 AND direction = 'out' AND voided_at IS NULL
   FOR UPDATE`;

const paysRefunds = (role) =>
  hasCapability(role, CAPABILITIES.BILLING_DESK) && hasCapability(role, REFUND_CAPABILITY);

async function refundStaff(db) {
  const { rows } = await db.query(
    `SELECT id, COALESCE(short_name, name) AS name, role FROM doctors
      WHERE is_active IS NOT FALSE ORDER BY name, id`,
  );
  return rows.filter((person) => paysRefunds(person.role));
}

function cleanChange(input) {
  const version = wholeNumber(input?.version, "Version", { min: 0 });
  if (version === undefined) {
    throw httpError(400, "Send the credit note's version so nothing is lost");
  }
  const paymentId = cleanUuid(input?.payment_id, "payout");
  const paidBy = wholeNumber(input?.paid_by, "The person who paid back", { min: 1 });
  if (paidBy === undefined) throw httpError(400, "Choose who paid the money back");
  const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
  if (reason.length < REASON_MIN) {
    throw httpError(400, "Say why the person who paid back is changing");
  }
  if (reason.length > REASON_MAX) {
    throw httpError(400, `The reason is too long — keep it under ${REASON_MAX} letters`);
  }
  return { version, paymentId, paidBy, reason };
}

export async function refundPayers(creditNoteId, db = pool) {
  const { version } = await refundPlan(creditNoteId, db);
  const staff = await refundStaff(db);
  return { version, staff: staff.map(({ id, name }) => ({ id, name })) };
}

export async function changeRefundPayer(creditNoteId, input, ctx, db = pool) {
  const wanted = cleanChange(input);
  return inTransaction(async (client) => {
    const { credit_note_id: id, original_bill_id: billId } = await refundPlan(creditNoteId, client);
    await lockVisitsOfBills(client, [id, billId]);
    await client.query(`SELECT id FROM bills WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [
      [id, billId],
    ]);
    const plan = await refundPlan(id, client);
    if (plan.version !== wanted.version) {
      throw httpError(
        409,
        "This credit note changed while you were working on it — open it again",
        { version: plan.version },
      );
    }
    const person = (await refundStaff(client)).find((row) => row.id === wanted.paidBy);
    if (!person) {
      throw httpError(400, "Choose an active staff member who can pay refunds back");
    }
    const { rows: paid } = await client.query(PAYOUT_SQL, [wanted.paymentId, id]);
    const payment = paid[0];
    if (!payment) {
      throw httpError(404, "That payout is no longer on this credit note — open it again");
    }
    if (payment.received_by === person.id) {
      throw httpError(400, `${person.name} is already recorded as the person who paid this back`);
    }
    await client.query(
      `UPDATE payments SET received_by = $2, updated_at = NOW(), updated_by = $3 WHERE id = $1`,
      [payment.id, person.id, ctx?.actorId ?? null],
    );
    await writeAudit(client, {
      entity: "payments",
      entityId: payment.id,
      action: "update",
      before: { received_by: payment.received_by },
      after: { received_by: person.id, reason: wanted.reason },
      ...auditFields(ctx),
    });
    await client.query(
      `UPDATE bills SET version = version + 1, updated_at = NOW(), updated_by = $2 WHERE id = $1`,
      [id, ctx?.actorId ?? null],
    );
    return {
      ...(await refundPlan(id, client)),
      payment_id: payment.id,
      paid_by: { id: person.id, name: person.name },
    };
  }, db);
}
