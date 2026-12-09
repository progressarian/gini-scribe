import "../loadEnv.js";
import pool from "../config/db.js";
import { indiaToday } from "../services/billing/categoryResolver.js";
import { orderTestPricesFor, withHomeDiscount } from "../services/pricing.js";

const APPLY = process.argv.includes("--apply");
const DAYS = Number(process.argv[process.argv.indexOf("--days") + 1]) || 30;
const BATCH = 100;

const LEGACY_PRICES_SQL = `
  SELECT c.test_name, COALESCE(i.base_price, c.price) AS price
    FROM giniflow_test_catalog c
    LEFT JOIN service_items i ON i.test_catalog_id = c.id AND i.is_active
   WHERE c.test_name = ANY($1::text[])`;

const OPEN_ORDERS_SQL = `
  SELECT o.id, o.visit_id, o.scheme_code, p.file_no, v.visit_date::text AS visit_date,
         json_agg(json_build_object('id', t.id, 'name', t.test_name, 'price', t.price)) AS tests
    FROM giniflow_lab_orders o
    JOIN giniflow_visits v ON v.id = o.visit_id
    JOIN patients p ON p.id = v.patient_id
    JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id AND t.status <> 'cancelled'
   WHERE o.kind = 'lab' AND o.payment_status = 'pending'
     AND COALESCE(o.amount_paid, 0) = 0
     AND COALESCE(o.claim_state, 'none') = 'none'
     AND o.sample_status <> 'cancelled'
     AND v.visit_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - $1::int
   GROUP BY o.id, p.file_no, v.visit_date
   ORDER BY v.visit_date, o.created_at`;

const plan = async (db, order) => {
  const names = order.tests.map((t) => t.name);
  const legacy = Object.fromEntries(
    (await db.query(LEGACY_PRICES_SQL, [names])).rows.map((r) => [r.test_name, Number(r.price)]),
  );
  if (order.scheme_code) return [];
  const legacyWithHome = await withHomeDiscount(order.visit_id, legacy, db);
  const billed = await withHomeDiscount(
    order.visit_id,
    await orderTestPricesFor(names, null, db, indiaToday()),
    db,
  );
  return order.tests
    .filter((t) => billed[t.name] !== undefined && legacyWithHome[t.name] !== undefined)
    .filter((t) => Number(t.price) === Number(legacyWithHome[t.name]))
    .filter((t) => Number(t.price) !== Number(billed[t.name]))
    .map((t) => ({ id: t.id, name: t.name, from: Number(t.price), to: Number(billed[t.name]) }));
};

const applyOrder = async (orderId, changes) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT 1 FROM giniflow_lab_orders
        WHERE id = $1 AND payment_status = 'pending' AND COALESCE(amount_paid, 0) = 0
        FOR UPDATE`,
      [orderId],
    );
    const { rowCount } = await client.query(
      `UPDATE giniflow_lab_order_tests AS t SET price = c.price
         FROM UNNEST($1::uuid[], $2::numeric[], $3::numeric[]) AS c(id, price, was)
        WHERE t.id = c.id AND t.price = c.was`,
      [changes.map((c) => c.id), changes.map((c) => c.to), changes.map((c) => c.from)],
    );
    await client.query(
      `UPDATE giniflow_lab_orders
          SET amount_total = (SELECT COALESCE(sum(price), 0) FROM giniflow_lab_order_tests
                               WHERE lab_order_id = $1 AND status <> 'cancelled'),
              version = version + 1,
              updated_at = NOW()
        WHERE id = $1 AND payment_status = 'pending' AND COALESCE(amount_paid, 0) = 0`,
      [orderId],
    );
    await client.query("COMMIT");
    return rowCount;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

try {
  const { rows: orders } = await pool.query(OPEN_ORDERS_SQL, [DAYS]);
  const work = [];
  for (const order of orders) {
    const changes = await plan(pool, order);
    if (changes.length) work.push({ order, changes });
  }
  for (const { order, changes } of work) {
    console.log(
      `${order.file_no} ${order.visit_date} ${order.id}: ${changes
        .map((c) => `${c.name} ${c.from}→${c.to}`)
        .join("; ")}`,
    );
  }
  console.log(
    `\n${orders.length} open unpaid lab orders in the last ${DAYS} days, ${work.length} to reprice, ${work.reduce((n, w) => n + w.changes.length, 0)} test rows.`,
  );
  if (!APPLY) {
    console.log("Dry run only. Rerun with --apply to write.");
  } else {
    let done = 0;
    for (let i = 0; i < work.length; i += BATCH) {
      for (const { order, changes } of work.slice(i, i + BATCH)) {
        done += await applyOrder(order.id, changes);
      }
      console.log(
        `Applied ${Math.min(i + BATCH, work.length)}/${work.length} orders, ${done} rows`,
      );
    }
  }
} catch (error) {
  console.error("Stopped:", error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
