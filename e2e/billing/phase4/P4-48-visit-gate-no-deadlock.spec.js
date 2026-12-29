import { test, expect } from "@playwright/test";
import { getPool, one } from "../../helpers/db.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const orderLinks = await import("../../../server/services/billing/orderLinks.js");
const deskOpen = await import("../../../server/services/billing/deskOpen.js");
const billedLabOrders = await import("../../../server/services/billing/billedLabOrders.js");
const visitLines = await import("../../../server/services/billing/visitLines.js");
const { inTransaction } = await import("../../../server/services/billing/transaction.js");
const labRouteState = await import("../../../server/services/giniflow/labRouteState.js");
const reception = await import("../../../server/services/giniflow/receptionStation.js");
const gate = await import("../../../server/services/giniflow/visitGate.js");

const db = getPool();
const tag = newTag();
const DEADLOCK = "40P01";
const ROUNDS = 8;
let ids;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const pricedOrder = async (visit, name, price) => {
  const order = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      sample_status, kind)
     VALUES ($1, 'today', 'pending', $2, 'payment_pending', 'lab') RETURNING id`,
    [visit, price],
  );
  await db.query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, $3)`,
    [order.id, name, price],
  );
  return order.id;
};

const onTheBill = async (label) => {
  const { visit } = await extraVisit(ids, label);
  const order = await pricedOrder(visit, ids.hba1cName, 250);
  const raised = await visitLines.linesForOrder(
    visit,
    { labOrderId: order, testNames: [ids.hba1cName] },
    desk,
    db,
  );
  expect(raised.added).toEqual([ids.hba1cName]);
  return { visit, order, billId: raised.bill_id };
};

async function holdingVisit(visit, work) {
  const holder = await db.connect();
  try {
    await holder.query("BEGIN");
    await holder.query("SET LOCAL lock_timeout = '4s'");
    await gate.lockVisit(holder, visit);
    const result = await work(holder);
    await holder.query("COMMIT");
    return result;
  } catch (error) {
    await holder.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    holder.release();
  }
}

async function waitsAtTheGate(visit, action, lockTheRow) {
  let settled = false;
  let running;
  await holdingVisit(visit, async (holder) => {
    running = action().finally(() => {
      settled = true;
    });
    await sleep(400);
    expect(settled).toBe(false);
    await lockTheRow(holder);
  });
  await running;
  expect(settled).toBe(true);
}

test.describe.serial("P4-48 the visit is locked first, so desk and floor never deadlock", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("a floor action on an order waits for the visit before it takes the order", async () => {
    const { visit, order } = await onTheBill("GateOrder");
    await waitsAtTheGate(
      visit,
      () => labRouteState.inTransaction(db, (client) => labRouteState.lockLabOrder(client, order)),
      (holder) =>
        holder.query(`SELECT id FROM giniflow_lab_orders WHERE id = $1 FOR UPDATE`, [order]),
    );
  });

  test("a desk action on a bill waits for the visit before it takes the bill", async () => {
    const { visit, billId } = await onTheBill("GateBill");
    await waitsAtTheGate(
      visit,
      () => inTransaction((client) => bills.lockBill(client, billId), db),
      (holder) => holder.query(`SELECT id FROM bills WHERE id = $1 FOR UPDATE`, [billId]),
    );
  });

  test("locking a visit's orders or bills takes the visit first", async () => {
    const { visit, order, billId } = await onTheBill("GateBoth");
    await waitsAtTheGate(
      visit,
      () => inTransaction((client) => orderLinks.lockVisitOrders(client, visit), db),
      (holder) =>
        holder.query(`SELECT id FROM giniflow_lab_orders WHERE id = $1 FOR UPDATE`, [order]),
    );
    await waitsAtTheGate(
      visit,
      () => inTransaction((client) => bills.lockVisitBills(client, visit), db),
      (holder) => holder.query(`SELECT id FROM bills WHERE id = $1 FOR UPDATE`, [billId]),
    );
  });

  test("the visit lock lets a new bill line or order for that visit be inserted", async () => {
    const { visit } = await onTheBill("GateInsert");
    await holdingVisit(visit, async () => {
      const other = await db.connect();
      try {
        await other.query("BEGIN");
        await other.query("SET LOCAL lock_timeout = '2s'");
        await other.query(
          `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                            sample_status, kind)
           VALUES ($1, 'today', 'pending', 0, 'payment_pending', 'lab')`,
          [visit],
        );
      } finally {
        await other.query("ROLLBACK").catch(() => {});
        other.release();
      }
    });
  });

  test("opening the bill, clearing a payment and the lab queue at once never deadlock", async () => {
    const failures = [];
    const run = (label, action) =>
      action().catch((error) => {
        failures.push({ label, code: error.code ?? null, message: error.message });
      });

    for (let round = 0; round < ROUNDS; round += 1) {
      const { visit, order } = await onTheBill(`GateRace${round}`);
      await Promise.all([
        run("open draft", () => deskOpen.openDeskDraft(visit, desk, db)),
        run("clear payment", () =>
          reception.clearPayment(
            order,
            { method: "paid", actorId: USERS.reception.id, confirmNotOnBill: true },
            db,
          ),
        ),
        run("lab queue", () => billedLabOrders.orderPaidLabTests(visit, desk, db)),
        run("open draft again", () => deskOpen.openDeskDraft(visit, desk, db)),
      ]);
    }

    expect(failures.filter((failure) => failure.code === DEADLOCK)).toEqual([]);
  });
});
