import { paise, rupeesFromPaise } from "../../../shared/labPayment.js";
import { DUE_BILLS, DUE_MONEY, DUE_OUTSTANDING } from "./dues.js";
import { httpError } from "./transaction.js";

export const PAY_LATER_LIMIT_CODE = "pay_later_limit";

export const PAY_LATER_DUES = `b.pay_later AND ${DUE_BILLS} AND ${DUE_OUTSTANDING} > 0`;

export const PAY_LATER_RECEIVED = `COALESCE(b.pay_later AND m.direction = 'in'
  AND m.received_at > b.finalised_at, FALSE)`;

export const optionalMoney = (row, column) => `(to_jsonb(${row}) ->> '${column}')::numeric`;

export const OWED_SQL = (patient) => `(
  SELECT COALESCE(SUM(GREATEST(${DUE_OUTSTANDING}, 0)), 0)
    FROM bills b ${DUE_MONEY}
   WHERE b.patient_id = ${patient} AND ${DUE_BILLS})`;

export const EXTRA_LIMIT_SQL = (patient) => `(
  SELECT ${optionalMoney("e", "approved_amount")} FROM billing_requests e
   WHERE e.patient_id = ${patient} AND e.kind = 'credit_limit' AND e.status = 'approved'
   ORDER BY e.decided_at DESC, e.id LIMIT 1)`;

const moneyOrNull = (value) => (value === null ? null : paise(value));

const rupeeText = (amount) => `₹${rupeesFromPaise(amount).toLocaleString("en-IN")}`;

export async function creditOf(db, patientId) {
  const { rows } = await db.query(
    `SELECT (SELECT ${optionalMoney("s", "pay_later_limit")} FROM billing_settings s) AS standard,
            ${EXTRA_LIMIT_SQL("$1::int")} AS extra,
            ${OWED_SQL("$1::int")} AS owed`,
    [patientId],
  );
  const standard = moneyOrNull(rows[0].standard);
  const extra = moneyOrNull(rows[0].extra);
  const owed = paise(rows[0].owed);
  const limit = standard === null ? null : Math.max(standard, extra ?? 0);
  return {
    standard,
    extra,
    limit,
    owed,
    room: limit === null ? null : Math.max(0, limit - owed),
  };
}

function limitText({ limit, owed, room }, wanted) {
  const owes = owed ? ` and this patient has already used ${rupeeText(owed)}` : "";
  const most = room ? `at most ${rupeeText(room)} more` : "nothing more";
  return `The pay later limit is ${rupeeText(limit)}${owes}, so ${most} can be left to pay later. This bill leaves ${rupeeText(wanted)}. Take a payment or ask an admin for a higher limit`;
}

const refuse = (credit, wanted) => {
  throw httpError(409, limitText(credit, wanted), {
    code: PAY_LATER_LIMIT_CODE,
    credit: { ...credit, wanted },
  });
};

const lockCredit = (client, patientId) =>
  client.query(`SELECT pg_advisory_xact_lock(hashtext('billing_pay_later_patient:' || $1))`, [
    String(patientId),
  ]);

export async function assertPayLaterRoom(client, patientId, wanted) {
  await lockCredit(client, patientId);
  const credit = await creditOf(client, patientId);
  if (credit.limit !== null && wanted > credit.room) refuse(credit, wanted);
}

export async function assertRaisedBillFits(client, patientId, billDue) {
  await lockCredit(client, patientId);
  const credit = await creditOf(client, patientId);
  if (credit.limit === null || credit.owed <= credit.limit) return;
  const owed = Math.max(0, credit.owed - billDue);
  refuse({ ...credit, owed, room: Math.max(0, credit.limit - owed) }, billDue);
}
