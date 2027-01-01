import { LIVE_LAB_CASE_SQL } from "../giniflow/testsHold.js";
import {
  LAB_ONLY_DOCTOR,
  LAB_ONLY_JOURNEY_SQL,
  labOnlyPredicate,
} from "../giniflow/labOnlyVisits.js";
import { PAYMENT_STATUS, rupeesFromPaise } from "../../../shared/labPayment.js";
import { IST_TODAY } from "../giniflow/istDay.js";
import { reopenForTests } from "../giniflow/lateTests.js";
import { CHECKED_IN_SQL } from "../giniflow/stepSql.js";
import { CANCELLED_ON_FINAL_BILL } from "../giniflow/testRestore.js";
import { reopenResultsForNewOrder } from "../giniflow/statusEngine.js";
import { billsWithMachineTests } from "./billedMachineOrders.js";
import { writeAudit } from "./audit.js";
import { auditFields } from "./common.js";
import { linkLine } from "./orderLinks.js";
import { EXTRA_REFUNDED, EXTRA_TEST } from "./extraOrders.js";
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
     WHERE o.visit_id = $2 AND o.kind = 'lab' AND o.urgency = 'today'
       AND o.sample_status <> 'cancelled'
       AND ot.status <> 'cancelled')`)})
  SELECT l.id, l.source, l.quantity, l.patient_payable + l.claim_amount AS amount, t.test_name,
         COALESCE(i.is_outsourced, FALSE) AS outside,
         CASE WHEN b.status = 'final' THEN GREATEST(l.quantity - 1, 0) ELSE 0 END::int AS missing
    FROM bill_lines l
    JOIN bills b ON b.id = l.bill_id
    JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'test'
    JOIN giniflow_test_catalog t ON t.id = i.test_catalog_id AND t.category <> 'machine'
   WHERE l.bill_id = $1 AND l.is_live AND l.lab_order_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id)
     AND (l.repeat_request_id IS NOT NULL
          OR NOT EXISTS (SELECT 1 FROM ordered od WHERE od.catalog_id = i.test_catalog_id))
     AND NOT EXISTS (
       SELECT 1 FROM billing_audit a
        WHERE a.entity = 'bill_lines' AND a.entity_id = l.id::text
          AND a.after->>'reason' = $3)
   ORDER BY l.line_no`;

const UNITS_LOGGED_SQL = (key) => `(
  SELECT COUNT(*) FROM billing_audit a
   WHERE a.entity = 'bill_lines' AND a.entity_id = l.id::text AND a.after ? '${key}')`;

const EXTRA_UNITS_SQL = `
  SELECT l.id, l.quantity, l.lab_order_id, l.patient_payable + l.claim_amount AS amount,
         t.test_name, COALESCE(i.is_outsourced, FALSE) AS outside,
         (l.quantity - 1
          - COALESCE((SELECT SUM(x.quantity) FROM bill_lines x
                       WHERE x.credited_line_id = l.id), 0)
          - ${UNITS_LOGGED_SQL(EXTRA_TEST)} + ${UNITS_LOGGED_SQL(EXTRA_REFUNDED)})::int AS missing
    FROM bill_lines l
    JOIN bills b ON b.id = l.bill_id AND b.status = 'final'
    JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'test'
    JOIN giniflow_test_catalog t ON t.id = i.test_catalog_id AND t.category <> 'machine'
    JOIN giniflow_lab_orders o ON o.id = l.lab_order_id AND o.kind = 'lab' AND o.urgency = 'today'
   WHERE l.bill_id = $1 AND l.is_live AND l.quantity >= 2
   ORDER BY l.line_no`;

const unitAmount = (line) => Math.round((Number(line.amount) / Number(line.quantity)) * 100) / 100;

const firstUnitAmount = (line) =>
  (Number(line.amount) - unitAmount(line) * (Number(line.quantity) - 1)).toFixed(2);

async function splitFirstUnit(client, line) {
  const { rows } = await client.query(
    `SELECT t.id, o.payment_status FROM giniflow_lab_order_tests t
       JOIN giniflow_lab_orders o ON o.id = t.lab_order_id
      WHERE t.lab_order_id = $1 AND t.test_name = $2 AND t.price = $3 AND t.status <> 'cancelled'
      ORDER BY t.id LIMIT 1`,
    [line.lab_order_id, line.test_name, line.amount],
  );
  if (!rows.length) return unitAmount(line);
  if (rows[0].payment_status !== PAYMENT_STATUS.PENDING) return 0;
  await client.query(`UPDATE giniflow_lab_order_tests SET price = $2 WHERE id = $1`, [
    rows[0].id,
    firstUnitAmount(line),
  ]);
  await client.query(
    `UPDATE giniflow_lab_orders
        SET amount_total = amount_total - $2::numeric + $3::numeric, version = version + 1,
            updated_at = NOW()
      WHERE id = $1`,
    [line.lab_order_id, line.amount, firstUnitAmount(line)],
  );
  return unitAmount(line);
}

const samplesOf = (line, amount) =>
  Array.from({ length: line.missing }, (_, index) => ({
    line,
    test_name: line.test_name,
    amount: amount.toFixed(2),
    sampleNo: Number(line.quantity) - line.missing + index + 1,
  }));

function placeOnCards(samples) {
  const cards = [];
  for (const sample of samples) {
    let card = sample.sampleNo ? 1 : 0;
    while (cards[card]?.some((placed) => placed.test_name === sample.test_name)) card += 1;
    (cards[card] ??= []).push(sample);
  }
  return cards.filter(Boolean);
}

async function samplesToOrder(client, bill, lines) {
  const samples = lines.flatMap((line) => [
    {
      line,
      test_name: line.test_name,
      amount: line.missing ? firstUnitAmount(line) : line.amount,
    },
    ...samplesOf(line, unitAmount(line)),
  ]);
  const { rows } = await client.query(EXTRA_UNITS_SQL, [bill.id]);
  for (const line of rows.filter((entry) => entry.missing > 0)) {
    samples.push(...samplesOf(line, await splitFirstUnit(client, line)));
  }
  return samples;
}

async function insertOrder(client, bill, visit, samples, outside, ctx) {
  const { rows } = await client.query(
    `INSERT INTO giniflow_lab_orders
       (visit_id, ordered_by, urgency, payment_status, amount_total, sample_status,
        scheme_code, kind, is_outsourced)
     SELECT $1, $2, 'today', 'pending', sum(amount), 'payment_pending', $3, 'lab', $4
       FROM unnest($5::numeric[]) AS amount
     RETURNING id`,
    [
      visit.id,
      ctx?.actorId ?? null,
      visit.scheme_code,
      outside,
      samples.map((sample) => sample.amount),
    ],
  );
  const orderId = rows[0].id;
  await reopenResultsForNewOrder(client, visit.id);
  const { rows: tests } = await client.query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
     SELECT $1, * FROM unnest($2::text[], $3::numeric[])
     RETURNING id, test_name`,
    [orderId, samples.map((sample) => sample.test_name), samples.map((sample) => sample.amount)],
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
  for (const sample of samples) {
    if (!sample.sampleNo) {
      await linkLine(client, bill, sample.line, orderId, ctx);
      continue;
    }
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: sample.line.id,
      action: "update",
      after: {
        [EXTRA_TEST]: tests.find((test) => test.test_name === sample.test_name).id,
        sample_no: sample.sampleNo,
        bill_no: bill.bill_no,
      },
      ...auditFields(ctx),
    });
  }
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
  const samples = await samplesToOrder(client, bill, lines);
  const orders = [];
  for (const outside of [false, true]) {
    for (const card of placeOnCards(samples.filter((s) => s.line.outside === outside))) {
      orders.push(await insertOrder(client, bill, visit, card, outside, ctx));
    }
  }
  if (!orders.length) return orders;
  if (!visit.lab_only) await addPaidTestSteps(client, visit.id, ["lab_billing", "blood_sample"]);
  await insertLabStepsForOrder(client, visit.id);
  if (!visit.lab_only)
    await reopenForTests(client, visit.id, {
      trigger: "reception",
      tests: [...new Set(samples.map((sample) => sample.test_name))],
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
           WHERE l.bill_id = b.id AND l.is_live
             AND (l.lab_order_id IS NULL OR (b.status = 'final' AND l.quantity >= 2))
             AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id))
      ORDER BY b.created_at`,
    [visitIds],
  );
  return rows.map((row) => ({
    id: row.id,
    visitId: row.visit_id,
    state: moneyFrom(row).cleared ? BILLED_TESTS.PAID : BILLED_TESTS.DUE,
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
