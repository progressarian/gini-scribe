import "../loadEnv.js";
import pool from "../config/db.js";
import { cancelTest } from "../services/giniflow/testCancel.js";
import { URGENT_AFTER_COLLECTION } from "../../shared/testCancelReasons.js";

const APPLY = process.argv.includes("--apply");
const [orderId, ...words] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const note = words.join(" ").trim();
if (!orderId || note.length < 3) {
  console.error(
    "Usage: node scripts/cancel-collected-order.mjs <lab_order_id> <why it is cancelled> [--apply]",
  );
  process.exit(1);
}

const ORDER_SQL = `SELECT o.payment_status, o.amount_paid, o.sample_status,
                          array_agg(t.test_name || ':' || t.status ORDER BY t.test_name) AS tests
                     FROM giniflow_lab_orders o
                     JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
                    WHERE o.id = $1 GROUP BY o.id`;

const client = await pool.connect();
try {
  await client.query("BEGIN");
  const { rows } = await client.query(ORDER_SQL, [orderId]);
  if (!rows.length) throw new Error("order not found");
  console.log("Before:", rows[0]);
  if (Number(rows[0].amount_paid) > 0) {
    throw new Error("money is held on this order — cancel it through the refund flow instead");
  }
  const result = await cancelTest(
    {
      target: { orderId },
      reason: URGENT_AFTER_COLLECTION,
      note,
      source: "station",
      stationLabel: "admin",
      actorId: null,
      actorRole: "admin",
      allowCollected: true,
      skipRefund: true,
    },
    client,
  );
  console.log("Cancelled:", { tests: result.tests, wholeOrder: result.wholeOrder });
  console.log("After:", (await client.query(ORDER_SQL, [orderId])).rows[0]);
  const { rows: requests } = await client.query(
    `SELECT r.status, si.name FROM billing_requests r
       JOIN service_items si ON si.id = r.service_item_id
      WHERE r.kind = 'repeat_item' AND r.visit_id = $1 ORDER BY si.name`,
    [result.visitId],
  );
  console.log(
    "Repeat requests:",
    requests.map((r) => `${r.name}: ${r.status}`),
  );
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
