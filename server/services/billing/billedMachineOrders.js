import { machineFor, machineForTest, machinesOnBillLine } from "../../../shared/machineStages.js";
import { IST_TODAY } from "../giniflow/istDay.js";
import { reopenForTests } from "../giniflow/lateTests.js";
import { getMachines } from "../giniflow/machineCatalog.js";
import { reopenResultsForNewOrder } from "../giniflow/statusEngine.js";
import { CHECKED_IN_SQL } from "../giniflow/stepSql.js";
import { CANCELLED_ON_FINAL_BILL } from "../giniflow/testRestore.js";
import { linkLine } from "./orderLinks.js";

const UNORDERED_LINES_SQL = `
  SELECT l.id, l.bill_id, l.source, l.bill_name, t.test_name,
         l.patient_payable + l.claim_amount AS amount
    FROM bill_lines l
    JOIN bills b ON b.id = l.bill_id
    JOIN giniflow_visits v ON v.id = b.visit_id
    JOIN service_items i ON i.id = l.service_item_id
    LEFT JOIN giniflow_test_catalog t ON t.id = i.test_catalog_id
   WHERE b.bill_type = 'invoice' AND b.status = 'final'
     AND v.visit_date = ${IST_TODAY}
     AND v.current_status NOT IN ('no_show', 'cancelled')
     AND ${CHECKED_IN_SQL("v")}
     AND l.is_live AND l.lab_order_id IS NULL
     AND ((i.kind = 'test' AND t.category = 'machine' AND NOT COALESCE(i.is_outsourced, FALSE))
          OR i.kind IN ('procedure', 'other'))
     AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id)
     AND NOT EXISTS (
       SELECT 1 FROM billing_audit a
        WHERE a.entity = 'bill_lines' AND a.entity_id = l.id::text
          AND a.after->>'reason' = $1)`;

const machineIdsOf = (machines, line) =>
  line.test_name
    ? [machineForTest(machines, line.test_name)?.id].filter(Boolean)
    : machinesOnBillLine(machines, line.bill_name);

async function machineLines(client, column, id) {
  const { rows } = await client.query(
    `${UNORDERED_LINES_SQL} AND ${column} = $2 ORDER BY l.line_no, l.id`,
    [CANCELLED_ON_FINAL_BILL, id],
  );
  if (!rows.length) return { machines: [], lines: [] };
  const machines = await getMachines(client);
  const lines = rows
    .map((line) => ({ ...line, machineIds: machineIdsOf(machines, line) }))
    .filter((line) => line.machineIds.length);
  return { machines, lines };
}

export async function billsWithMachineTests(client, visitId) {
  const { lines } = await machineLines(client, "b.visit_id", visitId);
  return [...new Set(lines.map((line) => line.bill_id))];
}

async function machinesOnVisit(client, visitId, machines) {
  const { rows } = await client.query(
    `SELECT t.test_name FROM giniflow_lab_orders o
       JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE o.visit_id = $1 AND o.kind = 'machine' AND o.urgency = 'today'
        AND o.sample_status <> 'cancelled'
        AND t.status <> 'cancelled'`,
    [visitId],
  );
  return new Set(rows.map((row) => machineForTest(machines, row.test_name)?.id).filter(Boolean));
}

function planOrders(lines, ordered) {
  const plans = new Map();
  const planFor = (machineId) => {
    if (!plans.has(machineId)) plans.set(machineId, { machineId, lines: [], names: new Set() });
    return plans.get(machineId);
  };
  for (const line of lines) {
    const open = line.machineIds.filter((id) => !ordered.has(id));
    open.forEach((id) => planFor(id).names.add(line.bill_name));
    if (open.length) planFor(open[0]).lines.push(line);
  }
  return [...plans.values()];
}

async function insertMachineOrder(client, bill, visit, plan, machine, ctx) {
  const testName = plan.lines.find((line) => line.test_name)?.test_name ?? machine.tests[0];
  const amount = plan.lines.reduce((sum, line) => sum + Number(line.amount), 0).toFixed(2);
  const status = plan.lines.length ? "pending" : "paid";
  const actorId = ctx?.actorId ?? null;
  const { rows } = await client.query(
    `INSERT INTO giniflow_lab_orders
       (visit_id, ordered_by, urgency, payment_status, amount_total, sample_status,
        scheme_code, kind, internal_note, internal_note_by, internal_note_at)
     VALUES ($1, $2, 'today', $3, $4, $5, $6, 'machine', $7, $2, NOW())
     RETURNING id`,
    [
      visit.id,
      actorId,
      status,
      amount,
      status === "paid" ? "paid" : "payment_pending",
      visit.scheme_code,
      `Billed as ${[...plan.names].join(", ")}`,
    ],
  );
  const orderId = rows[0].id;
  await client.query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, $3)`,
    [orderId, testName, amount],
  );
  await client.query(
    `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, actor_id, meta)
     SELECT $1, e.track, e.status, $2, $3, $4
       FROM unnest($5::text[], $6::text[]) AS e(track, status)`,
    [
      orderId,
      ctx?.role || "reception",
      actorId,
      JSON.stringify({ reason: "ordered_from_bill", from_bill_id: bill.id }),
      status === "paid" ? ["payment", "sample"] : ["payment"],
      status === "paid" ? ["paid", "paid"] : ["pending"],
    ],
  );
  for (const line of plan.lines) await linkLine(client, bill, line, orderId, ctx);
  return { orderId, testName };
}

export async function orderBilledMachineTests(client, bill, ctx) {
  const { rows } = await client.query(
    `SELECT v.id, b.scheme_code FROM giniflow_visits v JOIN bills b ON b.visit_id = v.id
      WHERE b.id = $1 FOR NO KEY UPDATE OF v`,
    [bill.id],
  );
  if (!rows.length) return [];
  const [visit] = rows;
  const { machines, lines } = await machineLines(client, "b.id", bill.id);
  if (!lines.length) return [];
  const plans = planOrders(lines, await machinesOnVisit(client, visit.id, machines));
  if (!plans.length) return [];
  const orders = [];
  for (const plan of plans) {
    const machine = machineFor(machines, plan.machineId);
    orders.push(await insertMachineOrder(client, bill, visit, plan, machine, ctx));
  }
  await reopenResultsForNewOrder(client, visit.id);
  await reopenForTests(client, visit.id, {
    trigger: "reception",
    tests: orders.map((order) => order.testName),
    orderIds: orders.map((order) => order.orderId),
    actorRole: ctx?.role || "reception",
    actorId: ctx?.actorId ?? null,
  });
  const { addPaidTestSteps } = await import("../giniflow/journey.js");
  await addPaidTestSteps(
    client,
    visit.id,
    plans.map((plan) => plan.machineId),
  );
  return orders.map((order) => order.orderId);
}
