import "../loadEnv.js";
import pool from "../config/db.js";
import { cancelTestIn } from "../services/giniflow/testCancel.js";

const APPLY = process.argv.includes("--apply");
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
const [orderId, ...testNames] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const reason = option("reason") || "billed_by_mistake";
const note = option("note") || null;
if (!orderId || !testNames.length) {
  console.error(
    'Usage: node scripts/cancel-order-tests.mjs <order_id> "<test name>"... [--reason=billed_by_mistake] [--note=...] [--apply]',
  );
  process.exit(1);
}

const ORDER_SQL = `SELECT o.payment_status, o.sample_status, o.amount_total, o.amount_paid,
                          string_agg(t.test_name || ' ₹' || t.price, ', ' ORDER BY t.test_name) AS tests
                     FROM giniflow_lab_orders o
                     LEFT JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id AND t.status <> 'cancelled'
                    WHERE o.id = $1 GROUP BY o.id`;

const client = await pool.connect();
try {
  await client.query("BEGIN");
  console.log("Order before:", (await client.query(ORDER_SQL, [orderId])).rows[0] ?? "gone");
  for (const name of testNames) {
    const { rows } = await client.query(
      `SELECT id FROM giniflow_lab_order_tests
        WHERE lab_order_id = $1 AND test_name = $2 AND status <> 'cancelled'`,
      [orderId, name],
    );
    if (!rows.length) {
      console.log(`${name}: not on the order any more — skipped`);
      continue;
    }
    await cancelTestIn(client, {
      target: { orderId, testId: rows[0].id },
      reason,
      note,
      source: "reception",
      stationLabel: "billing fix",
      actorId: null,
      actorRole: "admin",
    });
    console.log(`${name}: cancelled`);
  }
  console.log("Order after:", (await client.query(ORDER_SQL, [orderId])).rows[0] ?? "gone");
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
