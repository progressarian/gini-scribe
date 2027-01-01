import "../loadEnv.js";

const { default: pool } = await import("../config/db.js");
await import("../services/billing/bills.js");
const { inTransaction } = await import("../services/billing/transaction.js");
const { lockVisitOrders } = await import("../services/billing/orderLinks.js");
const { releaseTestOrders, settlePaidBill } = await import("../services/billing/payments.js");
const { writeAudit } = await import("../services/billing/audit.js");

const apply = process.argv.includes("--apply");
const billNo = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const ctx = { actorId: null, role: "system" };
const DRY_RUN = Symbol("dry run");

const snapshot = async (client, visitId) => ({
  orders: (
    await client.query(
      `SELECT o.id, o.urgency, o.payment_status, o.sample_status, o.amount_total, o.amount_paid,
              (SELECT string_agg(t.test_name, ', ' ORDER BY t.test_name)
                 FROM giniflow_lab_order_tests t WHERE t.lab_order_id = o.id) AS tests
         FROM giniflow_lab_orders o WHERE o.visit_id = $1 ORDER BY o.created_at`,
      [visitId],
    )
  ).rows,
  steps: (
    await client.query(
      `SELECT step_order, step_catalog_id, status FROM giniflow_visit_steps
        WHERE visit_id = $1 ORDER BY step_order`,
      [visitId],
    )
  ).rows,
  bills: (
    await client.query(
      `SELECT bill_no, status, patient_payable, paid_amount FROM bills
        WHERE visit_id = $1 ORDER BY created_at`,
      [visitId],
    )
  ).rows,
  visit: (await client.query(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [visitId]))
    .rows,
});

const show = (title, state) => {
  console.log(`\n${title}`);
  Object.values(state).forEach((rows) => console.table(rows));
};

async function moveToToday(client) {
  const { rows: bills } = await client.query(
    `SELECT b.* FROM bills b JOIN giniflow_visits v ON v.id = b.visit_id
      WHERE b.bill_no = $1 AND b.status = 'final' AND b.bill_type = 'invoice'
        AND v.visit_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
    [billNo],
  );
  if (bills.length !== 1) throw new Error(`No final bill ${billNo} on a visit of today`);
  const [bill] = bills;
  await lockVisitOrders(client, bill.visit_id);
  const { rows: lines } = await client.query(
    `SELECT l.id, l.source, l.lab_order_id FROM bill_lines l
       JOIN giniflow_lab_orders o ON o.id = l.lab_order_id
      WHERE l.bill_id = $1 AND l.is_live AND o.urgency <> 'today'
        AND o.sample_status IN ('ordered', 'payment_pending')
      FOR UPDATE OF l`,
    [bill.id],
  );
  if (!lines.length) throw new Error("No line of this bill is on an order for a later day");
  show("Before", await snapshot(client, bill.visit_id));
  await releaseTestOrders(client, bill, ctx, [...new Set(lines.map((line) => line.lab_order_id))]);
  for (const line of lines) {
    await client.query(
      `UPDATE bill_lines SET lab_order_id = NULL, source = 'added', updated_at = NOW() WHERE id = $1`,
      [line.id],
    );
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: line.id,
      action: "update",
      before: { source: line.source, lab_order_id: line.lab_order_id },
      after: {
        source: "added",
        lab_order_id: null,
        bill_no: bill.bill_no,
        note: "Billed today, so taken off the order for a later day",
      },
      actorId: null,
    });
  }
  await settlePaidBill(client, bill.id, ctx);
  show("After", await snapshot(client, bill.visit_id));
  if (!apply) throw DRY_RUN;
}

try {
  await inTransaction(moveToToday, pool);
  console.log("\nSaved");
} catch (error) {
  if (error !== DRY_RUN) {
    console.error(error);
    process.exitCode = 1;
  } else console.log("\nDry run: rolled back, nothing saved");
} finally {
  await pool.end();
}
