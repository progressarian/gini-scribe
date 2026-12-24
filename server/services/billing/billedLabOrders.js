import { LIVE_LAB_CASE_SQL } from "../giniflow/testsHold.js";
import {
  LAB_ONLY_DOCTOR,
  LAB_ONLY_JOURNEY_SQL,
  labOnlyPredicate,
} from "../giniflow/labOnlyVisits.js";
import { rupeesFromPaise } from "../../../shared/labPayment.js";
import { IST_TODAY } from "../giniflow/istDay.js";
import { reopenForTests } from "../giniflow/lateTests.js";
import { CHECKED_IN_SQL } from "../giniflow/stepSql.js";
import { CANCELLED_ON_FINAL_BILL } from "../giniflow/testRestore.js";
import { reopenResultsForNewOrder } from "../giniflow/statusEngine.js";
import { billsWithMachineTests } from "./billedMachineOrders.js";
import { linkLine } from "./orderLinks.js";
import { MONEY_COLUMNS, moneyFrom, settlePaidBill } from "./payments.js";
import { TEST_MATCHES_SQL } from "./testMatch.js";
import { inTransaction } from "./transaction.js";

export const BILLED_TESTS = { PAID: "paid", DUE: "due" };

const LAB_ONLY_SQL = `(${LAB_ONLY_JOURNEY_SQL("v")} OR ${labOnlyPredicate("v", "$2")})`;

const CONSULT_ON_FLOOR_SQL = `(
  b.status = 'final'
  AND v.visit_date = ${IST_TODAY}
  AND v.current_status NOT IN ('no_show', 'cancelled')
  AND ${CHECKED_IN_SQL("v")})`;

const WAITS_FOR_BILLED_TESTS_SQL = `
  SELECT v.id, b.scheme_code, ${LAB_ONLY_SQL} AS lab_only
    FROM bills b
    JOIN giniflow_visits v ON v.id = b.visit_id
    JOIN patients p ON p.id = v.patient_id
   WHERE b.id = $1 AND b.bill_type = 'invoice' AND b.status <> 'cancelled'
     AND (${LAB_ONLY_SQL} OR ${CONSULT_ON_FLOOR_SQL})
     AND NOT EXISTS (
       SELECT 1 FROM lab_cases lc
        WHERE lc.case_date = v.visit_date
          AND (lc.patient_id = v.patient_id
               OR (lc.patient_id IS NULL
                   AND lc.raw_list_json->'patient'->>'healthray_uid' = p.file_no))
          AND ${LIVE_LAB_CASE_SQL("lc")})`;

const BILLED_LAB_LINES_SQL = `
  WITH ordered AS (${TEST_MATCHES_SQL(`ARRAY(
    SELECT ot.test_name FROM giniflow_lab_orders o
      JOIN giniflow_lab_order_tests ot ON ot.lab_order_id = o.id
     WHERE o.visit_id = $2 AND o.kind = 'lab' AND o.sample_status <> 'cancelled'
       AND ot.status <> 'cancelled')`)})
  SELECT l.id, l.source, l.patient_payable + l.claim_amount AS amount, t.test_name,
         COALESCE(i.is_outsourced, FALSE) AS outside
    FROM bill_lines l
    JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'test'
    JOIN giniflow_test_catalog t ON t.id = i.test_catalog_id AND t.category <> 'machine'
   WHERE l.bill_id = $1 AND l.is_live AND l.lab_order_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id)
     AND NOT EXISTS (SELECT 1 FROM ordered od WHERE od.catalog_id = i.test_catalog_id)
     AND NOT EXISTS (
       SELECT 1 FROM billing_audit a
        WHERE a.entity = 'bill_lines' AND a.entity_id = l.id::text
          AND a.after->>'reason' = $3)
   ORDER BY l.line_no`;

async function insertOrder(client, bill, visit, lines, outside, ctx) {
  const { rows } = await client.query(
    `INSERT INTO giniflow_lab_orders
       (visit_id, ordered_by, urgency, payment_status, amount_total, sample_status,
        scheme_code, kind, is_outsourced)
     SELECT $1, $2, 'today', 'pending', sum(amount), 'payment_pending', $3, 'lab', $4
       FROM unnest($5::numeric[]) AS amount
     RETURNING id`,
    [visit.id, ctx?.actorId ?? null, visit.scheme_code, outside, lines.map((line) => line.amount)],
  );
  const orderId = rows[0].id;
  await reopenResultsForNewOrder(client, visit.id);
  await client.query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
     SELECT $1, * FROM unnest($2::text[], $3::numeric[])`,
    [orderId, lines.map((line) => line.test_name), lines.map((line) => line.amount)],
  );
  await client.query(
    `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, actor_id, meta)
     VALUES ($1, 'payment', 'pending', $2, $3, $4)`,
    [
      orderId,
      ctx?.role || "reception",
      ctx?.actorId ?? null,
      JSON.stringify({ reason: "ordered_from_bill", from_bill_id: bill.id }),
    ],
  );
  for (const line of lines) await linkLine(client, bill, line, orderId, ctx);
  return orderId;
}

export async function orderBilledLabTests(client, bill, ctx) {
  await client.query(
    `SELECT v.id FROM giniflow_visits v JOIN bills b ON b.visit_id = v.id
      WHERE b.id = $1 FOR NO KEY UPDATE OF v`,
    [bill.id],
  );
  const { rows: visits } = await client.query(WAITS_FOR_BILLED_TESTS_SQL, [
    bill.id,
    LAB_ONLY_DOCTOR,
  ]);
  if (!visits.length) return [];
  const [visit] = visits;
  const { addPaidTestSteps, insertLabStepsForOrder, sampleTakenBeforeVisit } =
    await import("../giniflow/journey.js");
  if (!visit.lab_only && (await sampleTakenBeforeVisit(client, visit.id))) return [];
  const { rows: lines } = await client.query(BILLED_LAB_LINES_SQL, [
    bill.id,
    visit.id,
    CANCELLED_ON_FINAL_BILL,
  ]);
  const orders = [];
  for (const outside of [false, true]) {
    const group = lines.filter((line) => line.outside === outside);
    if (group.length) orders.push(await insertOrder(client, bill, visit, group, outside, ctx));
  }
  if (!orders.length) return orders;
  if (!visit.lab_only) await addPaidTestSteps(client, visit.id, ["lab_billing", "blood_sample"]);
  await insertLabStepsForOrder(client, visit.id);
  if (!visit.lab_only)
    await reopenForTests(client, visit.id, {
      trigger: "reception",
      tests: lines.map((line) => line.test_name),
      orderIds: orders,
      actorRole: ctx?.role || "reception",
      actorId: ctx?.actorId ?? null,
    });
  return orders;
}

async function billsWithLabTests(db, visitIds) {
  const { rows } = await db.query(
    `SELECT b.id, b.visit_id, ${MONEY_COLUMNS}
       FROM bills b
      WHERE b.visit_id = ANY($1::uuid[]) AND b.bill_type = 'invoice' AND b.status <> 'cancelled'
        AND EXISTS (
          SELECT 1 FROM bill_lines l
            JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'test'
            JOIN giniflow_test_catalog t ON t.id = i.test_catalog_id AND t.category <> 'machine'
           WHERE l.bill_id = b.id AND l.is_live AND l.lab_order_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id))
      ORDER BY b.created_at`,
    [visitIds],
  );
  return rows.map((row) => ({
    id: row.id,
    visitId: row.visit_id,
    state: moneyFrom(row).balance ? BILLED_TESTS.DUE : BILLED_TESTS.PAID,
    due: rupeesFromPaise(moneyFrom(row).balance),
  }));
}

export async function billedLabTestStates(db, visitIds) {
  if (!visitIds.length) return new Map();
  return new Map((await billsWithLabTests(db, visitIds)).map((bill) => [bill.visitId, bill]));
}

export async function orderPaidLabTests(visitId, ctx, db) {
  return inTransaction(async (client) => {
    const paid = (await billsWithLabTests(client, [visitId])).filter(
      (bill) => bill.state === BILLED_TESTS.PAID,
    );
    const billIds = new Set([
      ...paid.map((bill) => bill.id),
      ...(await billsWithMachineTests(client, visitId)),
    ]);
    for (const billId of billIds) await settlePaidBill(client, billId, ctx);
    return paid.length;
  }, db);
}
