import { CLAIM_STATE, PAYMENT_STATUS } from "../../../shared/labPayment.js";
import { writeAudit } from "./audit.js";
import { auditFields } from "./common.js";
import { paidByBillAlone } from "./payments.js";
import { EXTRA_TEST_SQL } from "./extraOrders.js";
import { TEST_MATCHES_SQL } from "./testMatch.js";
import { lockVisit } from "../giniflow/visitGate.js";

const sqlText = (values) => values.map((value) => `'${value}'`).join(", ");

const PAID_IN_COMBO_SQL = `(o.amount_total = 0 AND o.payment_status = '${PAYMENT_STATUS.PAID}'
  AND EXISTS (
    SELECT 1 FROM giniflow_lab_order_events pe
      JOIN bills pb ON pb.id::text = pe.meta ->> 'from_bill_id' AND pb.status = 'final'
      JOIN bill_lines pl ON pl.bill_id = pb.id AND pl.is_live
      JOIN service_items pi ON pi.id = pl.service_item_id AND pi.kind IN ('procedure', 'other')
     WHERE pe.lab_order_id = o.id AND pe.track = 'payment' AND pe.status = 'paid'
       AND pe.meta ->> 'reason' = 'ordered_from_bill'
       AND NOT EXISTS (SELECT 1 FROM bill_lines pc WHERE pc.credited_line_id = pl.id)))`;

export const SETTLED_AT_RECEPTION = `(o.amount_paid > 0
  OR o.claim_state IN (${sqlText([CLAIM_STATE.SUBMITTED, CLAIM_STATE.APPROVED])})
  OR (o.amount_total > 0 AND o.payment_status IN (${sqlText([
    PAYMENT_STATUS.PAID,
    PAYMENT_STATUS.CLAIM_APPROVED,
    PAYMENT_STATUS.CLAIM_SUBMITTED,
  ])}))
  OR ${PAID_IN_COMBO_SQL})`;

const STANDING_CLAIMS_SQL = sqlText([CLAIM_STATE.SUBMITTED, CLAIM_STATE.APPROVED]);

export const RECEPTION_MONEY_SQL = (order) => `(
  SELECT GREATEST(${order}.amount_paid - COALESCE(SUM(
           (s.meta -> 'after' ->> 'amount_paid')::numeric
           - (s.meta -> 'before' ->> 'amount_paid')::numeric) FILTER (WHERE s.live), 0), 0) AS cash,
         CASE WHEN ${order}.claim_state IN (${STANDING_CLAIMS_SQL})
               AND NOT COALESCE(bool_or(s.live AND s.bill_claim > 0), FALSE)
              THEN ${order}.amount_claimed ELSE 0 END AS claim,
         COUNT(*) FILTER (WHERE s.live)::int AS bill_settles,
         COUNT(*)::int AS bill_events
    FROM (SELECT DISTINCT ON (e.meta ->> 'bill_id') e.meta,
                 e.meta ? 'before' AND e.meta ? 'after'
                   AND NOT COALESCE((e.meta ->> 'released')::boolean, FALSE) AS live,
                 COALESCE((e.meta ->> 'bill_claim')::numeric,
                          CASE WHEN e.meta -> 'after' ->> 'claim_state' IN (${STANDING_CLAIMS_SQL})
                               THEN (e.meta -> 'after' ->> 'amount_claimed')::numeric
                               ELSE 0 END) AS bill_claim
            FROM giniflow_lab_order_events e
           WHERE e.lab_order_id = ${order}.id AND e.track = 'payment' AND e.meta ? 'bill_id'
           ORDER BY e.meta ->> 'bill_id', e.occurred_at DESC, e.seq DESC) s)`;

export const HELD_AT_RECEPTION = (money) =>
  `NOT (${money}.bill_settles > 0 AND ${money}.cash = 0 AND ${money}.claim = 0)`;

const OPEN_ORDERS_SQL = `
  WITH ordered AS MATERIALIZED (
    SELECT o.id AS order_id, o.created_at,
           ${SETTLED_AT_RECEPTION} AND ${HELD_AT_RECEPTION("rm")} AS settled, t.test_name
      FROM giniflow_lab_orders o
      CROSS JOIN LATERAL ${RECEPTION_MONEY_SQL("o")} rm
      JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
     WHERE o.visit_id = $1 AND o.urgency = 'today' AND o.sample_status <> 'cancelled'
       AND t.status <> 'cancelled'
       AND NOT ${EXTRA_TEST_SQL(
         "t.id",
         `bl.visit_id = $1 AND bl.is_live
          AND bl.bill_id IN (SELECT xb.id FROM bills xb WHERE xb.status <> 'cancelled')`,
       )}),
  matched AS (${TEST_MATCHES_SQL("ARRAY(SELECT test_name FROM ordered)")})
  SELECT d.order_id, d.settled, array_agg(d.test_name ORDER BY d.test_name) AS test_names,
         count(*)::int - COALESCE((
           SELECT SUM(l.quantity) FROM bill_lines l
             JOIN bills b ON b.id = l.bill_id AND b.status <> 'cancelled'
             JOIN service_items si ON si.id = l.service_item_id
            WHERE l.lab_order_id = d.order_id AND l.is_live AND si.test_catalog_id = $2), 0)::int
           AS open
    FROM ordered d
    JOIN matched m ON m.test_name = d.test_name
   WHERE m.catalog_id = $2
   GROUP BY d.order_id, d.created_at, d.settled
   ORDER BY d.created_at, d.order_id`;

export async function lockVisitOrders(client, visitId) {
  await lockVisit(client, visitId);
  await client.query(
    `SELECT id FROM giniflow_lab_orders WHERE visit_id = $1 ORDER BY id FOR UPDATE`,
    [visitId],
  );
}

export async function openOrdersFor(client, { visitId, billId, catalogId }) {
  if (!visitId || !catalogId) return [];
  const { rows } = await client.query(OPEN_ORDERS_SQL, [visitId, catalogId]);
  const open = [];
  for (const row of rows.filter((entry) => entry.open > 0)) {
    if (row.settled && !(await paidByBillAlone(client, billId, row.order_id))) continue;
    open.push(row);
  }
  return open;
}

export async function orderToLink(client, bill, item, { locked = false } = {}) {
  if (item.kind !== "test" || !item.test_catalog_id || !bill.visit_id) return null;
  if (!locked) await lockVisitOrders(client, bill.visit_id);
  const [first] = await openOrdersFor(client, {
    visitId: bill.visit_id,
    billId: bill.id,
    catalogId: item.test_catalog_id,
  });
  return first?.order_id ?? null;
}

export async function linkLine(client, bill, line, labOrderId, ctx) {
  const { rows } = await client.query(
    `UPDATE bill_lines SET source = 'lab_order', lab_order_id = $2, updated_at = NOW(),
            updated_by = $3
      WHERE id = $1 AND lab_order_id IS NULL AND is_live
      RETURNING id`,
    [line.id, labOrderId, ctx?.actorId ?? null],
  );
  if (!rows.length) return false;
  await writeAudit(client, {
    entity: "bill_lines",
    entityId: line.id,
    action: "update",
    before: { source: line.source, lab_order_id: null },
    after: { source: "lab_order", lab_order_id: labOrderId, bill_no: bill.bill_no },
    ...auditFields(ctx),
  });
  return true;
}

const UNPAID_ORDER_TESTS_SQL = `
  WITH orders AS (
    SELECT o.id FROM giniflow_lab_orders o
     WHERE o.id IN (SELECT l.lab_order_id FROM bill_lines l
                     WHERE l.bill_id = $1 AND l.is_live AND l.lab_order_id IS NOT NULL)
       AND o.payment_status = '${PAYMENT_STATUS.PENDING}' AND NOT ${SETTLED_AT_RECEPTION}
     FOR UPDATE OF o SKIP LOCKED),
  tests AS (
    SELECT t.id, t.lab_order_id, t.test_name, t.price
      FROM giniflow_lab_order_tests t JOIN orders o ON o.id = t.lab_order_id
     WHERE t.status <> 'cancelled'),
  matched AS (${TEST_MATCHES_SQL("ARRAY(SELECT test_name FROM tests)")}),
  ranked AS (
    SELECT t.*, m.catalog_id,
           row_number() OVER (PARTITION BY t.lab_order_id, m.catalog_id ORDER BY t.id) AS unit
      FROM tests t LEFT JOIN matched m ON m.test_name = t.test_name),
  lines AS (
    SELECT l.lab_order_id, i.test_catalog_id AS catalog_id, l.quantity,
           l.patient_payable + l.claim_amount AS net
      FROM bill_lines l JOIN service_items i ON i.id = l.service_item_id
     WHERE l.bill_id = $1 AND l.is_live AND l.lab_order_id IS NOT NULL)
  SELECT r.id, r.lab_order_id, r.test_name, r.price,
         CASE
           WHEN l.net IS NOT NULL AND r.unit = 1
             THEN l.net - round(l.net / l.quantity, 2) * (l.quantity - 1)
           WHEN l.net IS NOT NULL AND r.unit <= l.quantity
             THEN round(l.net / l.quantity, 2)
           ELSE r.price
         END AS billed
    FROM ranked r
    LEFT JOIN LATERAL (SELECT x.net, x.quantity FROM lines x
                        WHERE x.lab_order_id = r.lab_order_id AND x.catalog_id = r.catalog_id
                        LIMIT 1) l ON TRUE`;

export async function priceOrdersFromBill(client, billId, ctx) {
  const { rows } = await client.query(UNPAID_ORDER_TESTS_SQL, [billId]);
  const changed = rows.filter((row) => Number(row.billed) !== Number(row.price));
  if (!changed.length) return [];
  await client.query(
    `UPDATE giniflow_lab_order_tests AS t SET price = c.price
       FROM UNNEST($1::uuid[], $2::numeric[]) AS c(id, price)
      WHERE t.id = c.id`,
    [changed.map((row) => row.id), changed.map((row) => row.billed)],
  );
  const orderIds = [...new Set(changed.map((row) => row.lab_order_id))];
  const { rows: orders } = await client.query(
    `WITH totals AS (
       SELECT t.lab_order_id, COALESCE(sum(t.price) FILTER (WHERE t.status <> 'cancelled'), 0) AS total
         FROM giniflow_lab_order_tests t WHERE t.lab_order_id = ANY($1::uuid[])
        GROUP BY t.lab_order_id)
     UPDATE giniflow_lab_orders o
        SET amount_total = totals.total, version = o.version + 1, updated_at = NOW()
       FROM totals
      WHERE o.id = totals.lab_order_id
      RETURNING o.id, o.amount_total`,
    [orderIds],
  );
  for (const order of orders) {
    const tests = changed
      .filter((row) => row.lab_order_id === order.id)
      .map((row) => `${row.test_name} ₹${Number(row.price)} → ₹${Number(row.billed)}`);
    await writeAudit(client, {
      entity: "giniflow_lab_order",
      entityId: order.id,
      action: "update",
      before: { tests },
      after: { amount_total: order.amount_total, reason: "Priced the same as the bill" },
      ...auditFields(ctx),
    });
  }
  return orders;
}

export async function liveOrderTestsOfLine(client, line) {
  if (!line?.lab_order_id || !line.service_item_id) return [];
  const { rows } = await client.query(
    `SELECT t.id, t.test_name
       FROM giniflow_lab_order_tests t
       JOIN giniflow_lab_orders o ON o.id = t.lab_order_id
       JOIN (${TEST_MATCHES_SQL(
         `ARRAY(SELECT test_name FROM giniflow_lab_order_tests WHERE lab_order_id = $1)`,
       )}) m ON m.test_name = t.test_name
       JOIN service_items i ON i.test_catalog_id = m.catalog_id AND i.id = $2
      WHERE t.lab_order_id = $1 AND t.status <> 'cancelled'
      ORDER BY t.test_name`,
    [line.lab_order_id, line.service_item_id],
  );
  return rows;
}
