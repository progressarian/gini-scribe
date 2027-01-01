import { CANCELLABLE_ORDER_STATUSES, REFUND_REASON } from "../../../shared/testCancelReasons.js";
import { CLAIM_STATE } from "../../../shared/labPayment.js";
import { writeAudit } from "./audit.js";
import { auditFields } from "./common.js";
import { EXTRA_REFUNDED, extraTestsOfVisits } from "./extraOrders.js";

const REFUNDED_LINES_SQL = `
  SELECT l.id, l.visit_id, l.bill_id, b.bill_no, l.lab_order_id, l.service_item_id,
         l.quantity::float AS quantity,
         CASE WHEN l.is_live THEN l.quantity - SUM(x.quantity) ELSE 0 END::float AS billed,
         NOT l.is_live AND EXISTS (
           SELECT 1 FROM bill_lines o
            WHERE o.lab_order_id = l.lab_order_id AND o.service_item_id = l.service_item_id
              AND o.id <> l.id AND o.is_live) AS billed_again
    FROM bill_lines l
    JOIN bills b ON b.id = l.bill_id AND b.bill_type = 'invoice'
    JOIN bill_lines x ON x.credited_line_id = l.id
    JOIN bills n ON n.id = x.bill_id AND n.credit_kind IS DISTINCT FROM 'discount'
   WHERE l.visit_id = ANY($1::uuid[])
   GROUP BY l.id, b.bill_no
   ORDER BY l.line_no, l.id`;

const LAB_TESTS_SQL = `
  SELECT t.id AS test_id, t.test_name, o.id AS order_id, o.visit_id, o.sample_status, o.claim_state
    FROM giniflow_lab_order_tests t
    JOIN giniflow_lab_orders o ON o.id = t.lab_order_id AND o.kind = 'lab'
   WHERE t.id = ANY($1::uuid[]) AND o.sample_status <> 'cancelled' AND t.status <> 'cancelled'`;

const idsOf = (tests) => new Set(tests.map((test) => test.test_id));

export async function refundedLabTests(db, visitIds) {
  if (!visitIds.length) return [];
  const { rows: lines } = await db.query(REFUNDED_LINES_SQL, [visitIds]);
  if (!lines.length) return [];
  const { liveOrderTestsOfLine } = await import("./orderLinks.js");
  const extras = await extraTestsOfVisits(db, visitIds);
  const extraIds = idsOf(extras);
  const found = new Map();
  for (const line of lines) {
    const own = extras.filter((extra) => extra.line_id === line.id).map((extra) => extra.test_id);
    const first = line.billed_again
      ? []
      : (await liveOrderTestsOfLine(db, line))
          .map((test) => test.id)
          .filter((id) => !extraIds.has(id))
          .slice(0, Math.max(1, line.quantity - own.length));
    for (const testId of [...first, ...own].slice(Math.max(0, line.billed))) {
      found.set(testId, { line_id: line.id, bill_id: line.bill_id, bill_no: line.bill_no });
    }
  }
  if (!found.size) return [];
  const { rows } = await db.query(LAB_TESTS_SQL, [[...found.keys()]]);
  return rows.map((row) => ({
    ...row,
    ...found.get(row.test_id),
    extra: extraIds.has(row.test_id),
  }));
}

async function takeOff(client, bill, test, ctx) {
  const { cancelTestIn } = await import("../giniflow/testCancel.js");
  const { releaseTestOrders, settleTestOrders } = await import("./payments.js");
  await client.query("SAVEPOINT refunded_test");
  try {
    const claimed = test.claim_state !== CLAIM_STATE.NONE;
    if (claimed) await releaseTestOrders(client, bill, ctx, [test.order_id]);
    await cancelTestIn(client, {
      target: { orderId: test.order_id, testId: test.test_id },
      reason: REFUND_REASON,
      note: `Refunded on bill ${test.bill_no}`,
      source: "reception",
      actorId: ctx?.actorId ?? null,
      actorRole: ctx?.role ?? null,
      skipRefund: true,
    });
    if (claimed) await settleTestOrders(client, bill, ctx);
    if (test.extra) {
      await writeAudit(client, {
        entity: "bill_lines",
        entityId: test.line_id,
        action: "update",
        after: { [EXTRA_REFUNDED]: test.test_id, bill_no: test.bill_no },
        ...auditFields(ctx),
      });
    }
    await client.query("RELEASE SAVEPOINT refunded_test");
    return true;
  } catch (error) {
    if (!error.status) throw error;
    await client.query("ROLLBACK TO SAVEPOINT refunded_test");
    return false;
  }
}

export async function takeRefundedTestsOff(client, bill, ctx) {
  if (!bill.visit_id) return [];
  const taken = [];
  for (const test of await refundedLabTests(client, [bill.visit_id])) {
    if (test.bill_id !== bill.id || !CANCELLABLE_ORDER_STATUSES.includes(test.sample_status)) {
      continue;
    }
    if (await takeOff(client, bill, test, ctx)) taken.push(test.test_name);
  }
  return taken;
}

const LIVE_FINAL_LINES_SQL = `
  SELECT l.id AS line_id, l.bill_id, b.bill_no, l.bill_name,
         (l.quantity - COALESCE((SELECT SUM(x.quantity) FROM bill_lines x
                                  WHERE x.credited_line_id = l.id), 0))::float AS billed
    FROM bill_lines l
    JOIN bills b ON b.id = l.bill_id AND b.status = 'final' AND b.bill_type = 'invoice'
   WHERE l.id = ANY($1::uuid[]) AND l.is_live`;

export async function billedSamples(client, visitId, goingIds) {
  const extras = await extraTestsOfVisits(client, [visitId]);
  if (!extras.length) return { lines: [], toRefund: (onFinal) => onFinal };
  const refunded = idsOf(await refundedLabTests(client, [visitId]));
  const going = extras.filter((extra) => goingIds.includes(extra.test_id));
  const staying = extras.filter(
    (extra) => !goingIds.includes(extra.test_id) && !refunded.has(extra.test_id),
  );
  const { rows } = await client.query(LIVE_FINAL_LINES_SQL, [extras.map((extra) => extra.line_id)]);
  const byId = new Map(rows.map((row) => [row.line_id, row]));
  const lines = going
    .filter((extra) => byId.has(extra.line_id) && !refunded.has(extra.test_id))
    .map((extra) => ({ ...byId.get(extra.line_id), quantity: 1 }));
  const toRefund = (onFinal) =>
    onFinal.flatMap((line) => {
      const kept = staying.filter((extra) => extra.line_id === line.line_id).length;
      if (!kept) return [line];
      const quantity = byId.get(line.line_id).billed - kept;
      return quantity > 0 ? [{ ...line, quantity }] : [];
    });
  return { lines, toRefund };
}
