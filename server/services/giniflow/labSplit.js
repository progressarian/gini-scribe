import pool from "../../config/db.js";
import {
  CLAIM_STATE,
  derivePaymentStatus,
  paise,
  rupeesFromPaise,
} from "../../../shared/labPayment.js";
import { LAB_ROOMS, UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";
import { writeAudit } from "../billing/audit.js";
import { auditFields } from "../billing/common.js";
import { extraTestsOfVisits } from "../billing/extraOrders.js";
import { assertNotHeld } from "./cancelHold.js";
import { publish } from "./eventHub.js";
import { syncLabStepsFromLab } from "./journey.js";
import { inTransaction, lockLabOrder, normaliseOrderRoute } from "./labRouteState.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

const COPIED_COLUMNS = `visit_id, ordered_by, urgency, scheme_code, kind, is_outsourced,
  claim_state, claim_note, insurer, policy_no, claim_no, claim_approved_by, internal_note,
  internal_note_by, internal_note_at, created_by_bill_id, created_at`;

const LAST_SETTLES_SQL = `
  SELECT DISTINCT ON (e.meta ->> 'bill_id') e.meta
    FROM giniflow_lab_order_events e
   WHERE e.lab_order_id = $1 AND e.track = 'payment' AND e.meta ? 'bill_id'
   ORDER BY e.meta ->> 'bill_id', e.occurred_at DESC, e.seq DESC`;

function assertSplittable(order, money, moving) {
  if (order.kind !== "lab") throw fail(409, "Only a lab order can be split");
  if (!UNDRAWN_SAMPLE_STATUSES.includes(order.sample_status)) {
    throw fail(409, "The sample is already taken, so these tests can't be split any more");
  }
  if (money.claim_state === CLAIM_STATE.SUBMITTED) {
    throw fail(
      409,
      "An insurance claim is waiting on this order — split it after the claim is decided",
    );
  }
  if (!moving.length) throw fail(400, "Pick the tests to move to a separate card");
  if (moving.length === order.tests.length) {
    throw fail(400, "Leave at least one test on this card");
  }
}

function moneySplit(order, prices, movedIds) {
  const sum = prices.reduce((total, test) => total + paise(test.price), 0);
  const moved = prices
    .filter((test) => movedIds.has(test.id))
    .reduce((total, test) => total + paise(test.price), 0);
  const part = (amount) => (sum ? Math.round((paise(amount) * moved) / sum) : 0);
  const total = part(order.amount_total);
  const claimed = Math.min(part(order.amount_claimed), total);
  const whole =
    paise(order.amount_paid) + paise(order.amount_claimed) === paise(order.amount_total);
  const paid = whole ? total - claimed : Math.min(part(order.amount_paid), total - claimed);
  const exact = (key, value) => (amount) =>
    paise(amount) === paise(order[key]) ? value : part(amount);
  return {
    total,
    paid,
    claimed,
    paidPart: exact("amount_paid", paid),
    claimPart: exact("amount_claimed", claimed),
  };
}

function settleParts(meta, split) {
  const partOf = (money, moved) => {
    const paid = split.paidPart(money.amount_paid);
    const claimed = split.claimPart(money.amount_claimed);
    return {
      ...money,
      amount_paid: rupeesFromPaise(moved ? paid : paise(money.amount_paid) - paid),
      amount_claimed: rupeesFromPaise(moved ? claimed : paise(money.amount_claimed) - claimed),
    };
  };
  const billClaim = split.claimPart(meta.bill_claim ?? 0);
  const metaFor = (moved) => ({
    ...meta,
    before: partOf(meta.before, moved),
    after: partOf(meta.after, moved),
    bill_claim: rupeesFromPaise(moved ? billClaim : paise(meta.bill_claim ?? 0) - billClaim),
  });
  return { moved: metaFor(true), kept: metaFor(false) };
}

const writeEvent = (client, orderId, track, status, actorId, meta) =>
  client.query(
    `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, actor_id, meta)
     VALUES ($1, $2, $3, 'lab', $4, $5)`,
    [orderId, track, status, actorId, JSON.stringify(meta)],
  );

async function insertSplitOrder(client, order, money, split) {
  const sampleStatus = order.sample_status === "drawing" ? "paid" : order.sample_status;
  const status = derivePaymentStatus({
    amount_total: rupeesFromPaise(split.total),
    amount_paid: rupeesFromPaise(split.paid),
    amount_claimed: rupeesFromPaise(split.claimed),
    claim_state: money.claim_state,
  });
  const { rows } = await client.query(
    `INSERT INTO giniflow_lab_orders (${COPIED_COLUMNS}, payment_status, sample_status,
                                      amount_total, amount_paid, amount_claimed)
     SELECT ${COPIED_COLUMNS}, $2, $3, $4, $5, $6 FROM giniflow_lab_orders WHERE id = $1
     RETURNING id, payment_status, sample_status`,
    [
      order.id,
      split.total ? status : money.payment_status,
      sampleStatus,
      rupeesFromPaise(split.total),
      rupeesFromPaise(split.paid),
      rupeesFromPaise(split.claimed),
    ],
  );
  await client.query(
    `UPDATE giniflow_lab_orders
        SET amount_total = amount_total - $2, amount_paid = amount_paid - $3,
            amount_claimed = amount_claimed - $4, version = version + 1, updated_at = NOW()
      WHERE id = $1`,
    [
      order.id,
      rupeesFromPaise(split.total),
      rupeesFromPaise(split.paid),
      rupeesFromPaise(split.claimed),
    ],
  );
  return rows[0];
}

async function copyHistory(client, fromId, toId) {
  await client.query(
    `INSERT INTO giniflow_lab_order_events
       (lab_order_id, track, status, actor_role, actor_id, meta, occurred_at)
     SELECT $2, track, status, actor_role, actor_id, meta, occurred_at
       FROM giniflow_lab_order_events
      WHERE lab_order_id = $1 AND NOT COALESCE(meta ? 'bill_id', FALSE) AND status <> 'drawing'
      ORDER BY seq`,
    [fromId, toId],
  );
}

async function moveBillLines(client, order, newId, moving, ctx) {
  const { liveOrderTestsOfLine } = await import("../billing/orderLinks.js");
  const extraIds = new Set(
    (await extraTestsOfVisits(client, [order.visit_id])).map((extra) => extra.test_id),
  );
  const movingIds = new Set(moving.map((test) => test.id));
  const { rows: lines } = await client.query(
    `SELECT l.id, l.lab_order_id, l.service_item_id FROM bill_lines l WHERE l.lab_order_id = $1`,
    [order.id],
  );
  const relinked = [];
  for (const line of lines) {
    const own = (await liveOrderTestsOfLine(client, line)).filter((test) => !extraIds.has(test.id));
    if (own.length && own.every((test) => movingIds.has(test.id))) relinked.push(line.id);
  }
  if (!relinked.length) return;
  await client.query(
    `UPDATE bill_lines SET lab_order_id = $2, updated_at = NOW(), updated_by = $3
      WHERE id = ANY($1::uuid[])`,
    [relinked, newId, ctx.actorId],
  );
  for (const id of relinked) {
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: id,
      action: "update",
      before: { lab_order_id: order.id },
      after: { lab_order_id: newId, reason: "Split to a separate sample in the lab" },
      ...auditFields(ctx),
    });
  }
}

async function dropFromTubes(client, orderId, names) {
  await client.query(
    `UPDATE giniflow_lab_samples s
        SET tests = COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(s.tests) x
                               WHERE NOT (x ->> 'name' = ANY($2::text[]))), '[]'::jsonb),
            updated_at = NOW()
      WHERE s.lab_order_id = $1`,
    [orderId, names],
  );
  await client.query(
    `DELETE FROM giniflow_lab_samples WHERE lab_order_id = $1 AND print_count = 0
        AND jsonb_array_length(tests) = 0`,
    [orderId],
  );
}

export async function splitLabOrder(orderId, { testIds, actorId = null, room = null }, db = pool) {
  if (room === LAB_ROOMS.PROCESSING) throw fail(403, "Only the collection room can split a card");
  const ctx = { actorId, role: "lab" };
  const result = await inTransaction(db, async (client) => {
    const order = await lockLabOrder(client, orderId);
    if (!order || order.sample_status === "cancelled") {
      throw fail(404, "This order is no longer on the list — refresh and try again");
    }
    await assertNotHeld(client, { orderId });
    const wanted = new Set(testIds);
    if ([...wanted].some((id) => !order.tests.some((test) => test.id === id))) {
      throw fail(404, "That test is not on this card any more — refresh and try again");
    }
    const moving = order.tests.filter((test) => wanted.has(test.id));
    const { rows: money } = await client.query(
      `SELECT payment_status, claim_state, amount_total, amount_paid, amount_claimed
         FROM giniflow_lab_orders WHERE id = $1`,
      [orderId],
    );
    assertSplittable(order, money[0], moving);
    const { rows: prices } = await client.query(
      `SELECT id, price FROM giniflow_lab_order_tests WHERE lab_order_id = $1`,
      [orderId],
    );
    const split = moneySplit(money[0], prices, wanted);
    const { rows: settles } = await client.query(LAST_SETTLES_SQL, [orderId]);
    const created = await insertSplitOrder(client, order, money[0], split);
    await copyHistory(client, orderId, created.id);
    for (const { meta } of settles) {
      const parts =
        meta.before && meta.after ? settleParts(meta, split) : { moved: meta, kept: meta };
      await writeEvent(client, created.id, "payment", created.payment_status, actorId, parts.moved);
      await writeEvent(client, orderId, "payment", money[0].payment_status, actorId, parts.kept);
    }
    const names = moving.map((test) => test.test_name);
    await writeEvent(client, orderId, "payment", money[0].payment_status, actorId, {
      reason: "split",
      split_to: created.id,
      tests: names,
    });
    await moveBillLines(client, order, created.id, moving, ctx);
    await client.query(
      `UPDATE giniflow_lab_order_tests
          SET lab_order_id = $2, status = CASE WHEN status = 'drawing' THEN 'ordered' ELSE status END
        WHERE id = ANY($1::uuid[])`,
      [moving.map((test) => test.id), created.id],
    );
    await dropFromTubes(client, orderId, names);
    await normaliseOrderRoute(client, orderId);
    await normaliseOrderRoute(client, created.id);
    await syncLabStepsFromLab(client, order.visit_id);
    return { orderId, newOrderId: created.id, visitId: order.visit_id, tests: names };
  });
  publish({ kind: "lab_order", visitId: result.visitId, orderId, status: "split" });
  return result;
}
