import "../loadEnv.js";
import pool from "../config/db.js";
import { writeAudit } from "../services/billing/audit.js";
import { lockVisitOrders } from "../services/billing/orderLinks.js";
import { releaseTestOrders } from "../services/billing/payments.js";
import { settleOrdersOnPaidBills } from "../services/billing/visitLines.js";

const APPLY = process.argv.includes("--apply");
const [billNo, orderId] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (!billNo || !orderId) {
  console.error(
    "Usage: node scripts/unlink-morning-tests-from-reorder.mjs <bill_no> <lab_order_id> [--apply]",
  );
  process.exit(1);
}

const client = await pool.connect();
try {
  await client.query("BEGIN");
  const ctx = { actorId: null, role: "admin" };

  const { rows: bills } = await client.query(
    `SELECT * FROM bills WHERE bill_no = $1 AND bill_type = 'invoice' FOR UPDATE`,
    [billNo],
  );
  const bill = bills[0];
  if (!bill) throw new Error(`${billNo} not found`);
  const { rows: orders } = await client.query(
    `SELECT id, visit_id, created_at, payment_status, amount_paid
       FROM giniflow_lab_orders WHERE id = $1`,
    [orderId],
  );
  const order = orders[0];
  if (!order || order.visit_id !== bill.visit_id) throw new Error("order is not on this visit");
  if (!(bill.finalised_at < order.created_at)) {
    throw new Error(`${billNo} was finalised after the order — it really paid for it`);
  }
  await lockVisitOrders(client, bill.visit_id);
  console.log(
    `Order before: ${order.payment_status} ₹${order.amount_paid} (ordered ${order.created_at.toISOString()}, ${billNo} finalised ${bill.finalised_at.toISOString()})`,
  );

  const released = await releaseTestOrders(client, bill, ctx, [orderId]);
  console.log(
    "Released:",
    released.map((r) => `${r.payment_status} ₹${r.amount_paid}`),
  );

  const { rows: lines } = await client.query(
    `UPDATE bill_lines l SET lab_order_id = NULL, source = 'lab_case', updated_at = NOW()
       FROM service_items si
      WHERE si.id = l.service_item_id AND l.bill_id = $1 AND l.lab_order_id = $2
      RETURNING l.id, si.name`,
    [bill.id, orderId],
  );
  for (const line of lines) {
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: line.id,
      action: "update",
      before: { source: "lab_order", lab_order_id: orderId },
      after: {
        source: "lab_case",
        lab_order_id: null,
        bill_no: billNo,
        reason: "billed before the order",
      },
      actorId: null,
    });
  }
  console.log(
    "Unlinked:",
    lines.map((line) => line.name),
  );

  const opened = await settleOrdersOnPaidBills(bill.visit_id, ctx, client);
  console.log("Counter open re-check:", opened);
  const { rows: requests } = await client.query(
    `SELECT si.name, r.status, r.reason FROM billing_requests r
       JOIN service_items si ON si.id = r.service_item_id
      WHERE r.visit_id = $1 AND r.kind = 'repeat_item' ORDER BY si.name`,
    [bill.visit_id],
  );
  console.table(requests);
  const { rows: after } = await client.query(
    `SELECT payment_status, amount_paid, sample_status FROM giniflow_lab_orders WHERE id = $1`,
    [orderId],
  );
  console.log("Order after:", after[0]);

  if (APPLY) {
    await client.query("COMMIT");
    console.log("Saved.");
  } else {
    await client.query("ROLLBACK");
    console.log("Dry run — nothing saved. Add --apply to save.");
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
