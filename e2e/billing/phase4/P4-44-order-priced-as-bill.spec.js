import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { CONSULTANTS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const visitLines = await import("../../../server/services/billing/visitLines.js");

const db = getPool();
const tag = newTag();
const doctor = { actorId: CONSULTANTS.banshali.id, role: "consultant" };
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

const orderPrices = (id) =>
  query(
    `SELECT t.test_name, t.price, o.amount_total FROM giniflow_lab_order_tests t
       JOIN giniflow_lab_orders o ON o.id = t.lab_order_id
      WHERE o.id = $1 ORDER BY t.test_name`,
    [id],
  ).then((result) => result.rows);

const billLine = (orderId) =>
  one(
    `SELECT l.patient_payable, l.bill_id FROM bill_lines l
      WHERE l.lab_order_id = $1 AND l.is_live`,
    [orderId],
  );

test.describe.serial("P4-44 an unpaid test order is priced the same as the bill", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. the order takes the bill's price, and a test the bill cannot charge keeps its own price", async () => {
    const { visit } = await extraVisit(ids, "Priced", { healthray: false });
    const placed = await order(visit, [
      [ids.hba1cName, 999],
      [`Calculated ${tag}`, 120],
    ]);
    await visitLines.linesForOrder(
      visit,
      { labOrderId: placed, testNames: [ids.hba1cName, `Calculated ${tag}`] },
      doctor,
      db,
    );
    const line = await billLine(placed);
    const prices = await orderPrices(placed);
    expect(Number(prices.find((t) => t.test_name === ids.hba1cName).price)).toBe(
      Number(line.patient_payable),
    );
    expect(Number(prices.find((t) => t.test_name === `Calculated ${tag}`).price)).toBe(120);
    expect(Number(prices[0].amount_total)).toBe(Number(line.patient_payable) + 120);
  });

  test("2. a discount on the bill lowers what the order still owes", async () => {
    const { visit } = await extraVisit(ids, "Discount", { healthray: false });
    const placed = await order(visit, [[ids.hba1cName, 250]]);
    await visitLines.linesForOrder(
      visit,
      { labOrderId: placed, testNames: [ids.hba1cName] },
      doctor,
      db,
    );
    const { bill_id: billId } = await billLine(placed);
    const draft = await one(`SELECT version FROM bills WHERE id = $1`, [billId]);
    await bills.setBillDiscount(
      billId,
      { version: draft.version, kind: "percent", value: 10, reason: "Staff family" },
      { ...desk, role: "admin" },
      db,
    );
    const line = await billLine(placed);
    const [priced] = await orderPrices(placed);
    expect(Number(priced.amount_total)).toBe(Number(line.patient_payable));
  });
});
