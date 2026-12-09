import "../loadEnv.js";
import pool from "../config/db.js";
import { priceOrdersFromBill } from "../services/billing/orderLinks.js";

const APPLY = process.argv.includes("--apply");
const [billId] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (!billId) {
  console.error("Usage: node scripts/price-orders-from-bill.mjs <bill_id> [--apply]");
  process.exit(1);
}

const ORDERS_SQL = `
  SELECT o.id, o.payment_status, o.amount_total, o.amount_paid,
         string_agg(t.test_name || ' ₹' || t.price, ', ' ORDER BY t.test_name) AS tests
    FROM giniflow_lab_orders o
    JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id AND t.status <> 'cancelled'
   WHERE o.id IN (SELECT lab_order_id FROM bill_lines WHERE bill_id = $1 AND is_live)
   GROUP BY o.id`;

const client = await pool.connect();
try {
  await client.query("BEGIN");
  const { rows: bills } = await client.query(
    `SELECT bill_no, status, patient_payable FROM bills WHERE id = $1`,
    [billId],
  );
  if (!bills.length) throw new Error("bill not found");
  console.log("Bill:", bills[0]);
  console.log("Orders before:", (await client.query(ORDERS_SQL, [billId])).rows);
  const repriced = await priceOrdersFromBill(client, billId, { actorId: null });
  console.log("Repriced:", repriced);
  console.log("Orders after:", (await client.query(ORDERS_SQL, [billId])).rows);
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
