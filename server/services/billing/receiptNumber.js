import { writeAuditMany } from "./audit.js";
import { auditFields } from "./common.js";

export const methodCode = (mode) =>
  String(mode ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

export const freeNumber = (base, taken) => {
  if (!taken.has(base)) return base;
  let count = 2;
  while (taken.has(`${base}-${count}`)) count += 1;
  return `${base}-${count}`;
};

async function takenOn(client, billId) {
  const { rows } = await client.query(
    `SELECT receipt_no FROM payments WHERE bill_id = $1 AND receipt_no IS NOT NULL`,
    [billId],
  );
  return new Set(rows.map((row) => row.receipt_no));
}

export async function billReceiptNumber(client, bill, mode) {
  if (!bill?.bill_no) return null;
  return freeNumber(`${bill.bill_no}-${methodCode(mode)}`, await takenOn(client, bill.id));
}

export const isBillReceipt = (receiptNo, billNo) =>
  Boolean(receiptNo && billNo && receiptNo.startsWith(`${billNo}-`));

export async function renumberReceipt(client, payment, billNo, mode) {
  if (!isBillReceipt(payment.receipt_no, billNo)) return payment.receipt_no;
  const taken = await takenOn(client, payment.bill_id);
  taken.delete(payment.receipt_no);
  const number = freeNumber(`${billNo}-${methodCode(mode)}`, taken);
  if (number === payment.receipt_no) return number;
  await client.query(`UPDATE payments SET receipt_no = $2 WHERE id = $1`, [payment.id, number]);
  return number;
}

export async function numberBillReceipts(client, bill, ctx) {
  if (!bill?.bill_no) return [];
  const { rows } = await client.query(
    `SELECT id, mode FROM payments
      WHERE bill_id = $1 AND direction = 'in' AND receipt_no IS NULL
      ORDER BY received_at, id`,
    [bill.id],
  );
  const numbered = [];
  for (const payment of rows) {
    const receiptNo = await billReceiptNumber(client, bill, payment.mode);
    await client.query(`UPDATE payments SET receipt_no = $2, updated_at = NOW() WHERE id = $1`, [
      payment.id,
      receiptNo,
    ]);
    numbered.push({ id: payment.id, receipt_no: receiptNo });
  }
  await writeAuditMany(
    client,
    numbered.map((payment) => ({
      entity: "payments",
      entityId: payment.id,
      action: "update",
      before: { receipt_no: null },
      after: { receipt_no: payment.receipt_no, bill_no: bill.bill_no },
    })),
    auditFields(ctx),
  );
  return numbered;
}
