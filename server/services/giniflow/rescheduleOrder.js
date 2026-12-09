import pool from "../../config/db.js";
import { orderTestPricesFor } from "../pricing.js";
import { cancelTestIn } from "./testCancel.js";
import { orderTestsIn } from "./moStation.js";
import { TEAM_NOTE_SQL } from "./orderNotes.js";
import { testUrgencyLabel } from "../../../shared/testUrgency.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bad = (message, status = 400) => Object.assign(new Error(message), { status });

async function orderToMove(client, visitId, orderId) {
  if (!UUID_RE.test(String(orderId))) throw bad("This order is no longer on the list", 404);
  const { rows } = await client.query(
    `SELECT o.visit_id, o.urgency, o.payment_status,
            ${TEAM_NOTE_SQL("o")}->>'text' AS team_note,
            COALESCE(json_agg(json_build_object('name', t.test_name, 'price', t.price)
                              ORDER BY t.test_name)
                     FILTER (WHERE t.id IS NOT NULL), '[]'::json) AS tests
       FROM giniflow_lab_orders o
       LEFT JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE o.id = $1
      GROUP BY o.id`,
    [orderId],
  );
  const order = rows[0];
  if (!order || order.visit_id !== visitId || !order.tests.length) {
    throw bad("This order is no longer on the list", 404);
  }
  if (order.payment_status !== "pending") {
    throw bad(
      "These tests are already paid — reception changes the date so the bill stays right",
      409,
    );
  }
  return order;
}

export async function rescheduleOrder(
  { visitId, orderId, urgency, stationLabel, actorId = null, actorRole = null },
  db = pool,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const order = await orderToMove(client, visitId, orderId);
    if (order.urgency === urgency) {
      throw bad(`These tests are already ordered for ${testUrgencyLabel(urgency).toLowerCase()}`);
    }
    await cancelTestIn(client, {
      target: { orderId },
      reason: "doctor_cancelled",
      note: `Date changed to ${testUrgencyLabel(urgency)}`,
      source: "station",
      stationLabel,
      actorId,
      actorRole,
    });
    const names = order.tests.map((t) => t.name);
    const listed = await orderTestPricesFor(names, null, client);
    const result = await orderTestsIn(client, visitId, {
      urgency,
      tests: names.filter((name) => listed[name] !== undefined),
      customTests: order.tests
        .filter((t) => listed[t.name] === undefined)
        .map((t) => ({ name: t.name, price: Number(t.price) || 0 })),
      note: order.team_note,
      actorId,
    });
    await client.query("COMMIT");
    return { ...result, movedFrom: order.urgency };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
