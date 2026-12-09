import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { CONSULTANTS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const visitLines = await import("../../../server/services/billing/visitLines.js");
const { removeOrderedLine } =
  await import("../../../server/services/billing/orderedLineRemoval.js");

const db = getPool();
const tag = newTag();
const doctor = { actorId: CONSULTANTS.banshali.id, role: "consultant" };
const counter = { ...desk, role: "reception" };
let ids;

const order = async (visit, tests) => {
  const total = tests.reduce((sum, [, price]) => sum + price, 0);
  const row = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      sample_status, kind, ordered_by)
     VALUES ($1, 'today', 'pending', $2, 'payment_pending', 'lab', $3) RETURNING id`,
    [visit, total, CONSULTANTS.banshali.id],
  );
  for (const [name, price] of tests) {
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, $3)`,
      [row.id, name, price],
    );
  }
  return row.id;
};

const placeOnBill = async (visit, tests) => {
  const placed = await order(visit, tests);
  await visitLines.linesForOrder(
    visit,
    { labOrderId: placed, testNames: tests.map(([name]) => name) },
    doctor,
    db,
  );
  const line = await one(
    `SELECT id, bill_id FROM bill_lines WHERE lab_order_id = $1 AND is_live LIMIT 1`,
    [placed],
  );
  return { placed, line };
};

const liveTests = (orderId) =>
  query(
    `SELECT test_name FROM giniflow_lab_order_tests
      WHERE lab_order_id = $1 AND status <> 'cancelled' ORDER BY test_name`,
    [orderId],
  ).then((result) => result.rows.map((row) => row.test_name));

test.describe.serial("P4-45 removing a doctor-ordered test at the counter cancels it", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. a plain remove of an ordered test is refused", async () => {
    const { visit } = await extraVisit(ids, "Refused", { healthray: false });
    const { placed, line } = await placeOnBill(visit, [[ids.hba1cName, 250]]);
    await expect(bills.removeLine(line.bill_id, line.id, {}, counter, db)).rejects.toMatchObject({
      status: 409,
      code: "ordered_test",
    });
    expect(await liveTests(placed)).toEqual([ids.hba1cName]);
  });

  test("2. removing with a cancel reason drops the line and cancels the test on the order", async () => {
    const { visit } = await extraVisit(ids, "Cancelled", { healthray: false });
    const { placed, line } = await placeOnBill(visit, [[ids.hba1cName, 250]]);
    const bill = await removeOrderedLine(
      line.bill_id,
      line.id,
      { cancel_reason: "billed_by_mistake", reason: "Wrong test" },
      counter,
      db,
    );
    expect(bill.lines.some((row) => row.id === line.id)).toBe(false);
    expect(await liveTests(placed)).toEqual([]);
    const cancelled = await one(
      `SELECT reason, note, source FROM giniflow_test_cancellations WHERE order_id = $1`,
      [placed],
    );
    expect(cancelled).toMatchObject({
      reason: "billed_by_mistake",
      note: "Wrong test",
      source: "reception",
    });
  });

  test("3. a line whose test is already cancelled on the order is removed as before", async () => {
    const { visit } = await extraVisit(ids, "Gone", { healthray: false });
    const { placed, line } = await placeOnBill(visit, [[ids.hba1cName, 250]]);
    await query(
      `UPDATE giniflow_lab_order_tests SET status = 'cancelled' WHERE lab_order_id = $1`,
      [placed],
    );
    const bill = await bills.removeLine(line.bill_id, line.id, {}, counter, db);
    expect(bill.lines.some((row) => row.id === line.id)).toBe(false);
  });
});
