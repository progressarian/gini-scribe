import "../loadEnv.js";
import pool from "../config/db.js";
import { settleOrdersOnPaidBills } from "../services/billing/visitLines.js";
import { withdrawRequestIn } from "../services/billing/billingRequests.js";

const APPLY = process.argv.includes("--apply");
const [visitId] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (!visitId) {
  console.error("Usage: node scripts/settle-advance-paid-order.mjs <visit_id> [--apply]");
  process.exit(1);
}

const ORDERS_SQL = `SELECT o.id, o.payment_status, o.amount_total, o.amount_paid, o.sample_status
                      FROM giniflow_lab_orders o
                     WHERE o.visit_id = $1 AND o.urgency = 'today' ORDER BY o.created_at`;

const PAID_IN_ADVANCE_REPEATS_SQL = `
  SELECT r.id, si.name
    FROM billing_requests r
    JOIN service_items si ON si.id = r.service_item_id
   WHERE r.visit_id = $1 AND r.kind = 'repeat_item' AND r.status = 'pending'
     AND EXISTS (SELECT 1 FROM bill_lines l
                  WHERE l.bill_id = r.bill_id AND l.service_item_id = r.service_item_id
                    AND l.is_live AND l.lab_order_id IS NOT NULL)
   ORDER BY si.name`;

const ctx = { actorId: null, role: "admin" };
const client = await pool.connect();
try {
  await client.query("BEGIN");
  console.log("Orders before:", (await client.query(ORDERS_SQL, [visitId])).rows);
  const settled = await settleOrdersOnPaidBills(visitId, ctx, client);
  console.log(
    "Linked:",
    (settled?.linked || []).map((entry) => `${entry.test} → ${entry.bill_no}`),
  );
  const { rows: repeats } = await client.query(PAID_IN_ADVANCE_REPEATS_SQL, [visitId]);
  for (const request of repeats) {
    await withdrawRequestIn(
      client,
      request.id,
      "Paid before the order was placed — the order now uses that payment",
      ctx,
    );
  }
  console.log(
    "Withdrawn repeat requests:",
    repeats.map((request) => request.name),
  );
  console.log("Orders after:", (await client.query(ORDERS_SQL, [visitId])).rows);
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
