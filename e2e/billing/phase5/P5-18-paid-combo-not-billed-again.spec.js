import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import {
  autoConsultation,
  desk,
  extraVisit,
  labOrder,
  newTag,
  setUp,
  tearDown,
} from "../phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const payments = await import("../../../server/services/billing/payments.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");
const visitLines = await import("../../../server/services/billing/visitLines.js");
const creditNotes = await import("../../../server/services/billing/creditNotes.js");
const { openDeskDraft } = await import("../../../server/services/billing/deskOpen.js");
const { cancelTest } = await import("../../../server/services/giniflow/testCancel.js");
const { restoreTest } = await import("../../../server/services/giniflow/testRestore.js");

const db = getPool();
const tag = newTag();
const PRICES = { ABI: 500, VPT: 300, Fundus: 500 };
const part = {};
let ids;
let autoBefore;
let combo;
let paidVisit;

const newItem = async (code, name, price, kind, testName) =>
  (
    await one(
      `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, test_catalog_id)
       VALUES ($1, $2, $3, $4, $5,
               (SELECT c.id FROM giniflow_test_catalog c WHERE c.test_name = $6 LIMIT 1))
       RETURNING id`,
      [code, name, ids.subgroup, price, kind, testName],
    )
  ).id;

const machineOrders = async (visitId) =>
  (
    await query(
      `SELECT o.id, t.test_name, o.payment_status, o.sample_status, o.amount_total::int AS amount
         FROM giniflow_lab_orders o JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1 AND o.kind = 'machine' ORDER BY t.test_name`,
      [visitId],
    )
  ).rows;

const machineLines = (bill) =>
  bill.lines.filter((line) => Object.values(part).includes(line.service_item_id));

const checkedInVisit = async (label) => {
  const visit = await extraVisit(ids, label, { visitType: "Follow Up", healthray: false });
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
     VALUES ($1, 'checked_in', 'reception', NOW())`,
    [visit.visit],
  );
  return visit.visit;
};

const payCombo = async (visitId) => {
  const draft = await bills.openDraft(visitId, desk, db);
  const bill = await bills.addLine(draft.id, { item_id: combo }, desk, db);
  await payments.takePayments(
    bill.id,
    { version: bill.version, mode: "cash", amount: bill.totals.payable / 100 },
    desk,
    db,
  );
  const ready = await bills.readBill(bill.id, db);
  if (ready.status !== "final")
    await bills.finaliseBill(bill.id, { version: ready.version }, desk, db);
};

test.describe.serial("P5-18 tests paid inside a combo are never billed again", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
    for (const [name, price] of Object.entries(PRICES)) {
      part[name] = await newItem(
        `P4-C${name.toUpperCase()}-${tag}`,
        `${name} ${tag}`,
        price,
        "test",
        name,
      );
    }
    combo = await newItem(`P4-COMBO-${tag}`, "ABI,VPT,Fundus", 800, "other", null);
    await query(
      `UPDATE cash_shifts SET closed_at = NOW(), expected_cash = opening_cash,
              counted_cash = opening_cash, difference = 0
        WHERE closed_at IS NULL AND user_id = $1`,
      [USERS.reception.id],
    );
    await shifts.openShift({ opening_cash: 0 }, desk, db);
    paidVisit = await checkedInVisit("Combo");
    await payCombo(paidVisit);
  });

  test.afterAll(async () => {
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await tearDown(ids);
  });

  test("1. paying the combo puts all three tests on the floor as paid", async () => {
    const orders = await machineOrders(paidVisit);
    expect(orders.map((order) => order.test_name)).toEqual(["ABI", "Fundus", "VPT"]);
    expect(orders.every((order) => order.payment_status === "paid")).toBe(true);
    expect(orders.map((order) => order.amount)).toEqual([800, 0, 0]);
  });

  test("2. opening the counter again adds none of them to a new bill", async () => {
    const reopened = await openDeskDraft(paidVisit, desk, db);
    expect(machineLines(await bills.readBill(reopened.id, db))).toEqual([]);
    expect(await visitLines.orderedNotBilledForVisit(paidVisit, db)).toEqual([]);
    expect(await machineOrders(paidVisit)).toHaveLength(3);
  });

  test("3. a restored combo test is still paid and stays off the bill", async () => {
    const vpt = (await machineOrders(paidVisit)).find((order) => order.test_name === "VPT");
    await cancelTest(
      {
        target: { orderId: vpt.id },
        reason: "duplicate",
        source: "reception",
        actorId: USERS.reception.id,
        actorRole: "reception",
      },
      db,
    );
    expect(await machineOrders(paidVisit)).toHaveLength(2);
    await restoreTest(
      {
        orderId: vpt.id,
        station: "machine_room",
        actorId: USERS.reception.id,
        actorRole: "reception",
      },
      db,
    );
    const back = (await machineOrders(paidVisit)).find((order) => order.id === vpt.id);
    expect(back).toMatchObject({ payment_status: "paid", sample_status: "paid" });
    const reopened = await openDeskDraft(paidVisit, desk, db);
    expect(machineLines(await bills.readBill(reopened.id, db))).toEqual([]);
  });

  test("4. an unpaid ₹0 order still reaches the bill", async () => {
    const visitId = await checkedInVisit("Unpaid");
    await labOrder({ ...ids, visit: visitId }, ["VPT"], "machine");
    const opened = await openDeskDraft(visitId, desk, db);
    expect(
      machineLines(await bills.readBill(opened.id, db)).map((line) => line.service_item_id),
    ).toEqual([part.VPT]);
  });

  test("5. once the combo is refunded its tests can be billed again", async () => {
    const visitId = await checkedInVisit("Refund");
    await payCombo(visitId);
    const line = await one(
      `SELECT l.id, l.bill_id FROM bill_lines l JOIN bills b ON b.id = l.bill_id
        WHERE b.visit_id = $1 AND b.status = 'final' AND l.service_item_id = $2`,
      [visitId, combo],
    );
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await creditNotes.creditNoteIn(
        client,
        {
          billId: line.bill_id,
          lines: [{ line_id: line.id, quantity: null }],
          adminReason: "Combo refunded",
        },
        desk,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    const unbilled = await visitLines.orderedNotBilledForVisit(visitId, db);
    expect(unbilled.map((entry) => entry.test)).toEqual(expect.arrayContaining(["Fundus", "VPT"]));
  });
});
