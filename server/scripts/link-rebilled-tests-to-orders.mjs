import "../loadEnv.js";
import pool from "../config/db.js";
import { linkLine, lockVisitOrders, orderToLink } from "../services/billing/orderLinks.js";
import { settleTestOrders } from "../services/billing/payments.js";

const APPLY = process.argv.includes("--apply");
const billNos = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (!billNos.length) {
  console.error("Usage: node scripts/link-rebilled-tests-to-orders.mjs <bill_no>... [--apply]");
  process.exit(1);
}

const ORDER_STATE_SQL = `SELECT o.id, o.payment_status, o.amount_total, o.amount_paid
                           FROM giniflow_lab_orders o WHERE o.id = ANY($1::uuid[])`;

const client = await pool.connect();
try {
  await client.query("BEGIN");
  const ctx = { actorId: null };
  const touched = new Set();

  for (const billNo of billNos) {
    const { rows: bills } = await client.query(
      `SELECT * FROM bills WHERE bill_no = $1 AND bill_type = 'invoice' FOR UPDATE`,
      [billNo],
    );
    const bill = bills[0];
    if (!bill) throw new Error(`${billNo} not found`);
    if (bill.status !== "final" || Number(bill.paid_amount) < Number(bill.patient_payable)) {
      throw new Error(`${billNo} is not a fully paid final bill`);
    }
    await lockVisitOrders(client, bill.visit_id);
    const { rows: lines } = await client.query(
      `SELECT l.id, l.source, si.id AS item_id, si.name, si.kind, si.test_catalog_id
         FROM bill_lines l JOIN service_items si ON si.id = l.service_item_id
        WHERE l.bill_id = $1 AND l.is_live AND l.lab_order_id IS NULL AND si.kind = 'test'
        ORDER BY l.line_no`,
      [bill.id],
    );
    let linked = 0;
    for (const line of lines) {
      const item = { id: line.item_id, kind: line.kind, test_catalog_id: line.test_catalog_id };
      const orderId = await orderToLink(client, bill, item, { locked: true });
      if (!orderId) continue;
      if (await linkLine(client, bill, line, orderId, ctx)) {
        linked += 1;
        touched.add(orderId);
        console.log(`  ${billNo}  ${line.name} → order ${orderId.slice(0, 8)}`);
      }
    }
    for (const settled of await settleTestOrders(client, bill, ctx)) {
      touched.add(settled.lab_order_id);
    }
    if (!linked && !touched.size) console.log(`  ${billNo}  nothing to link or settle`);
  }

  const { rows: after } = await client.query(ORDER_STATE_SQL, [[...touched]]);
  console.log(`\n${APPLY ? "APPLY" : "DRY RUN"} — order state after linking`);
  console.table(after);

  await client.query(APPLY ? "COMMIT" : "ROLLBACK");
  console.log(APPLY ? "Saved." : "Rolled back. Re-run with --apply to save.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Stopped:", error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
