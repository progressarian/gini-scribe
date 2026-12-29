import pool from "../../config/db.js";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import { HEALTHRAY_MODE } from "../../../shared/billingVocab.js";
import { paise } from "../../../shared/labPayment.js";
import { writeAudit, writeAuditMany } from "./audit.js";
import { billLabel, cleanReason, lockBill } from "./bills.js";
import {
  cleanUuid,
  drawerHolds,
  refreshClosedDrawer,
  shiftHoldingPayment,
  TAKE_MODES,
} from "./cashShifts.js";
import { auditFields, wholeNumber } from "./common.js";
import { assertNotEditing } from "./editLock.js";
import { httpError, inTransaction } from "./transaction.js";

const BILL_SQL = `
  SELECT b.id, b.bill_no, b.version, b.status, b.bill_type, b.edit_started_at, b.finalised_by,
         u.name AS finalised_by_name, p.name AS patient_name, p.file_no
    FROM bills b
    LEFT JOIN patients p ON p.id = b.patient_id
    LEFT JOIN doctors u ON u.id = b.finalised_by
   WHERE b.id = $1`;

const PAYMENTS_SQL = `
  SELECT m.id, m.mode, m.amount, m.upi_app, m.receipt_no, m.received_at, m.received_by, m.shift_id,
         u.name AS received_by_name
    FROM payments m
    LEFT JOIN doctors u ON u.id = m.received_by
   WHERE m.bill_id = $1 AND m.direction = 'in' AND m.voided_at IS NULL
   ORDER BY m.received_at, m.id`;

function assertAdmin(ctx) {
  if (!hasCapability(ctx?.role, CAPABILITIES.BILLING_REASSIGN)) {
    throw httpError(403, "Only an admin can move a bill to another staff account");
  }
}

function assertMovable(bill) {
  if (bill.bill_type !== "invoice") {
    throw httpError(409, "A credit note can't be moved to another staff account");
  }
  if (bill.status === "draft") {
    throw httpError(409, "This bill is still a draft — finalise it before moving it");
  }
  if (bill.status !== "final") {
    throw httpError(409, `${billLabel(bill)} was cancelled, so it can't be moved`);
  }
}

async function deskStaff(db) {
  const { rows } = await db.query(
    `SELECT id, name, role FROM doctors WHERE is_active IS NOT FALSE ORDER BY name, id`,
  );
  return rows.filter((person) => hasCapability(person.role, CAPABILITIES.BILLING_DESK));
}

export async function billAccount(billId, ctx, db = pool) {
  assertAdmin(ctx);
  const id = cleanUuid(billId, "bill");
  const { rows } = await db.query(BILL_SQL, [id]);
  if (!rows.length) throw httpError(404, "That bill no longer exists");
  const bill = rows[0];
  assertMovable(bill);
  const { rows: payments } = await db.query(PAYMENTS_SQL, [id]);
  return {
    version: bill.version,
    bill_no: bill.bill_no,
    patient: { name: bill.patient_name, file_no: bill.file_no },
    made_by: bill.finalised_by && { id: bill.finalised_by, name: bill.finalised_by_name },
    payments: payments.map(({ shift_id: _shiftId, ...payment }) => ({
      ...payment,
      amount: paise(payment.amount),
    })),
    staff: await deskStaff(db),
  };
}

function cleanMove(input) {
  const staffId = wholeNumber(input?.staff_id, "The staff account", { min: 1 });
  if (staffId === undefined) throw httpError(400, "Choose the staff account the bill belongs to");
  const version = wholeNumber(input?.version, "Version", { min: 0 });
  if (version === undefined) throw httpError(400, "Send the bill's version so nothing is lost");
  return {
    staffId,
    version,
    reason: cleanReason(input?.reason, "Say why this bill is being moved"),
    paymentIds: new Set(input?.payment_ids ?? []),
  };
}

const shiftAt = (client, payment, staffId) =>
  shiftHoldingPayment(client, { received_by: staffId, received_at: payment.received_at });

async function movePayment(client, payment, staffId, ctx) {
  const inDrawer = TAKE_MODES.includes(payment.mode);
  const newShift = await shiftAt(client, payment, staffId);
  const shiftId = inDrawer ? newShift : payment.shift_id;
  const oldShift =
    payment.mode === HEALTHRAY_MODE && payment.received_by
      ? await shiftAt(client, payment, payment.received_by)
      : payment.shift_id;
  await client.query(
    `UPDATE payments SET received_by = $2, shift_id = $3, updated_at = NOW(), updated_by = $4
      WHERE id = $1`,
    [payment.id, staffId, shiftId, ctx?.actorId ?? null],
  );
  return {
    shiftIds: inDrawer || payment.mode === HEALTHRAY_MODE ? [oldShift, newShift] : [],
    before: { received_by: payment.received_by, shift_id: payment.shift_id },
    after: { received_by: staffId, shift_id: shiftId },
  };
}

async function recountDrawers(client, shiftIds, ctx) {
  for (const shiftId of [...new Set(shiftIds.filter(Boolean))].sort()) {
    if (!(await drawerHolds(client, shiftId, 0))) {
      throw httpError(
        409,
        "This cash was already paid back from the shift that took it, so the payment can't be moved",
      );
    }
    await refreshClosedDrawer(client, shiftId, ctx);
  }
}

export async function moveBillAccount(billId, input, ctx, db = pool) {
  assertAdmin(ctx);
  const { staffId, version, reason, paymentIds } = cleanMove(input);
  return inTransaction(async (client) => {
    const locked = await lockBill(client, billId);
    assertMovable(locked);
    await assertNotEditing(client, locked.id, "moving it");
    if (locked.version !== version) {
      throw httpError(409, "This bill changed while you were working on it — open it again", {
        version: locked.version,
      });
    }
    const staff = (await deskStaff(client)).find((person) => person.id === staffId);
    if (!staff) throw httpError(400, "Choose an active staff account that can make bills");

    await client.query(`SELECT id FROM payments WHERE bill_id = $1 ORDER BY id FOR UPDATE`, [
      locked.id,
    ]);
    const { rows: payments } = await client.query(PAYMENTS_SQL, [locked.id]);
    const known = new Set(payments.map((payment) => payment.id));
    if ([...paymentIds].some((id) => !known.has(id))) {
      throw httpError(400, "One of those payments is not on this bill any more — open it again");
    }
    const moving = payments.filter(
      (payment) => paymentIds.has(payment.id) && payment.received_by !== staffId,
    );
    if (locked.finalised_by === staffId && !moving.length) {
      throw httpError(400, `This bill is already under ${staff.name}`);
    }

    const { rows: before } = await client.query(
      `SELECT created_by, finalised_by FROM bills WHERE id = $1`,
      [locked.id],
    );
    const { rows: after } = await client.query(
      `UPDATE bills
          SET created_by = CASE WHEN created_by IS NOT DISTINCT FROM finalised_by
                                THEN $2 ELSE created_by END,
              finalised_by = $2, version = version + 1, updated_at = NOW(), updated_by = $3
        WHERE id = $1
        RETURNING created_by, finalised_by`,
      [locked.id, staffId, ctx?.actorId ?? null],
    );
    await writeAudit(client, {
      entity: "bills",
      entityId: locked.id,
      action: "update",
      before: before[0],
      after: { ...after[0], reason },
      ...auditFields(ctx),
    });

    const moved = [];
    for (const payment of moving) {
      moved.push({ id: payment.id, ...(await movePayment(client, payment, staffId, ctx)) });
    }
    await writeAuditMany(
      client,
      moved.map((payment) => ({
        entity: "payments",
        entityId: payment.id,
        action: "update",
        before: payment.before,
        after: { ...payment.after, reason },
      })),
      auditFields(ctx),
    );
    await recountDrawers(
      client,
      moved.flatMap((payment) => payment.shiftIds),
      ctx,
    );
    return {
      bill_no: locked.bill_no,
      made_by: { id: staff.id, name: staff.name },
      payments_moved: moved.length,
    };
  }, db);
}
