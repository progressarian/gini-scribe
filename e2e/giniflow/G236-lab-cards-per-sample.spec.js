import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { db, refundApproved } from "../billing/phase4b/p4b-refunds.mjs";
import {
  autoConsultation,
  desk,
  extraVisit,
  newTag,
  setUp,
  tearDown,
} from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { checkInWithJourney } = await import("../../server/services/giniflow/journey.js");
const { cancelTest } = await import("../../server/services/giniflow/testCancel.js");
const { orderPaidLabTests } = await import("../../server/services/billing/billedLabOrders.js");
const { splitLabOrder } = await import("../../server/services/giniflow/labSplit.js");
const { listOutsidePending, forgetOutsidePending } =
  await import("../../server/services/giniflow/outsidePending.js");
const { revertCredit } = await import("../../server/services/billing/refundRevert.js");
const { advanceSample, getLabQueue } = await import("../../server/services/giniflow/labStation.js");
const bills = await import("../../server/services/billing/bills.js");
const payments = await import("../../server/services/billing/payments.js");
const shifts = await import("../../server/services/billing/cashShifts.js");

const tag = newTag();
let ids;
let autoBefore;
const items = {};
const names = {};

const step = (catalogId, extra = {}) => ({ catalogId, name: catalogId, minutes: 5, ...extra });
const CONSULT_PLAN = [
  step("billing"),
  step("vitals"),
  step("sd_consult", {
    staffId: String(CONSULTANTS.rahul.id),
    staffName: CONSULTANTS.rahul.name,
  }),
  step("rx_explain"),
  step("pharmacy"),
];

const closeOpenShifts = () =>
  query(
    `UPDATE cash_shifts
        SET closed_at = NOW(), expected_cash = opening_cash, counted_cash = opening_cash,
            difference = 0
      WHERE closed_at IS NULL AND user_id = $1`,
    [USERS.reception.id],
  );

async function booked(label) {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE appointments SET doctor_id = NULL, doctor_name = $2 WHERE id = $1`, [
    made.appointment,
    CONSULTANTS.rahul.name,
  ]);
  await query(
    `UPDATE giniflow_visits SET current_status = 'booked', assigned_doctor_id = $2 WHERE id = $1`,
    [made.visit, CONSULTANTS.rahul.id],
  );
  return made;
}

const checkIn = (visit, steps) =>
  checkInWithJourney(visit, { visitTypeId: null, steps, actorId: desk.actorId }, db);

const ordersOf = async (visit) =>
  (
    await query(
      `SELECT o.id, o.kind, o.payment_status, o.sample_status,
              array_agg(t.test_name ORDER BY t.test_name) AS tests,
              o.amount_total::float AS total, o.amount_paid::float AS paid, o.is_outsourced
         FROM giniflow_lab_orders o JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1 AND o.kind = 'lab' GROUP BY o.id ORDER BY count(*) DESC, o.created_at, o.id`,
      [visit],
    )
  ).rows;

const nameSet = (...keys) => keys.map((key) => names[key]).sort();

async function paidVisit(label, wanted) {
  const { visit } = await booked(label);
  await checkIn(visit, CONSULT_PLAN);
  const draft = await bills.openDraft(visit, desk, db);
  let current = draft;
  for (const [key, quantity] of wanted) {
    current = await bills.addLine(draft.id, { item_id: items[key], quantity }, desk, db);
  }
  const paid = await payments.takePayments(
    draft.id,
    { version: current.version, mode: "cash", amount: current.totals.payable / 100 },
    desk,
    db,
  );
  return { visit, bill: await bills.finaliseBill(draft.id, { version: paid.version }, desk, db) };
}

const lineOf = (bill, key) => bill.lines.find((line) => line.service_item_id === items[key]);

const testIdsOf = async (orderId, wanted) =>
  (
    await query(
      `SELECT id FROM giniflow_lab_order_tests WHERE lab_order_id = $1 AND test_name = ANY($2)`,
      [orderId, wanted],
    )
  ).rows.map((row) => row.id);

const collect = async (orderId) => {
  for (const to of ["drawing", "sample_collected"])
    await advanceSample(orderId, { to, actorId: USERS.lab.id }, db);
};

const queueOf = async (visit, room = null) => {
  const queue = await getLabQueue(ids.day, null, db, { room });
  const found = new Map();
  for (const list of Object.values(queue).filter(Array.isArray))
    for (const row of list) if (row.visitId === visit && row.sampleNo) found.set(row.orderId, row);
  return [...found.values()];
};

const totals = (orders) => orders.reduce((sum, order) => sum + order.total, 0);

test.describe("G236 one lab card per sample, split and refunds", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
    for (const [key, price, outside] of [
      ["A", 100, false],
      ["B", 200, false],
      ["C", 300, false],
      ["D", 400, false],
      ["OUT", 500, true],
    ]) {
      names[key] = `G236 ${key} ${tag}`;
      const catalog = await one(
        `INSERT INTO giniflow_test_catalog (test_name, category, price) VALUES ($1, 'lab', $2) RETURNING id`,
        [names[key], price],
      );
      items[key] = (
        await one(
          `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, test_catalog_id,
                                      allow_quantity, max_quantity, is_outsourced)
           VALUES ($1, $2, $3, $4, 'test', $5, TRUE, 5, $6) RETURNING id`,
          [`G236-${key}-${tag}`, names[key], ids.subgroup, price, catalog.id, outside],
        )
      ).id;
    }
    await closeOpenShifts();
    await shifts.openShift({ opening_cash: 0 }, desk, db);
  });

  test.afterAll(async () => {
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await tearDown(ids);
    await closeOpenShifts();
    await query(`DELETE FROM cash_shifts WHERE user_id = $1`, [USERS.reception.id]).catch(() => {});
    await query(`DELETE FROM giniflow_test_catalog WHERE test_name = ANY($1)`, [
      Object.values(names),
    ]).catch(() => {});
  });

  test("1. four tests, two with quantity 2 and one with 3, become three cards", async () => {
    const { visit } = await paidVisit("Cards", [
      ["A", 1],
      ["B", 2],
      ["C", 3],
      ["D", 1],
    ]);
    const orders = await ordersOf(visit);
    expect(orders.map((o) => o.tests)).toEqual([
      nameSet("A", "B", "C", "D"),
      nameSet("B", "C"),
      nameSet("C"),
    ]);
    expect(orders.map((o) => o.total)).toEqual([1000, 500, 300]);
    expect(orders.every((o) => o.paid === o.total && o.payment_status === "paid")).toBe(true);
    const cards = await queueOf(visit, "collection");
    expect(cards.map((c) => c.sampleNo).sort()).toEqual([1, 2, 3]);
    expect(cards.find((c) => c.sampleNo === 3).canSplit).toBe(false);
    await orderPaidLabTests(visit, desk, db);
    expect(await ordersOf(visit)).toHaveLength(3);
  });

  test("2. the first and the second card can each be split, and the money follows", async () => {
    const { visit, bill } = await paidVisit("Split", [
      ["A", 1],
      ["B", 2],
      ["C", 2],
      ["D", 1],
    ]);
    const [first, second] = await ordersOf(visit);
    const lab = { actorId: USERS.lab.id, room: "collection" };
    await splitLabOrder(
      first.id,
      { testIds: await testIdsOf(first.id, nameSet("A", "B")), ...lab },
      db,
    );
    await splitLabOrder(
      second.id,
      { testIds: await testIdsOf(second.id, nameSet("C")), ...lab },
      db,
    );
    const orders = await ordersOf(visit);
    expect(orders.map((o) => o.tests.join("+")).sort()).toEqual(
      [
        nameSet("A", "B").join("+"),
        nameSet("C", "D").join("+"),
        nameSet("B").join("+"),
        nameSet("C").join("+"),
      ].sort(),
    );
    expect(orders.every((o) => o.paid === o.total && o.sample_status === "paid")).toBe(true);
    expect(totals(orders)).toBe(1500);
    await orderPaidLabTests(visit, desk, db);
    const again = await ordersOf(visit);
    expect(again).toHaveLength(4);
    expect(again.every((o) => o.paid === o.total && o.payment_status === "paid")).toBe(true);
    const moved = again.find((o) => o.tests.includes(names.A));
    expect(
      (
        await query(`SELECT lab_order_id FROM bill_lines WHERE id = ANY($1)`, [
          [lineOf(bill, "A").id, lineOf(bill, "B").id],
        ])
      ).rows.map((row) => row.lab_order_id),
    ).toEqual([moved.id, moved.id]);
    await refundApproved(bill.id, [{ line_id: lineOf(bill, "A").id }]);
    expect((await ordersOf(visit)).find((o) => o.id === moved.id)).toMatchObject({
      tests: nameSet("B"),
      total: 200,
      paid: 200,
      payment_status: "paid",
    });
  });

  test("3. a split is refused for every test, in processing and after the sample is taken", async () => {
    const { visit } = await paidVisit("NoSplit", [
      ["A", 1],
      ["B", 1],
    ]);
    const [order] = await ordersOf(visit);
    const all = await testIdsOf(order.id, order.tests);
    const ask = (testIds, room = "collection") =>
      splitLabOrder(order.id, { testIds, room, actorId: USERS.lab.id }, db);
    await expect(ask(all)).rejects.toThrow(/Leave at least one test/);
    await expect(ask([all[0]], "processing")).rejects.toThrow(/Only the collection room/);
    await collect(order.id);
    await expect(ask([all[0]])).rejects.toThrow(/already taken/);
    expect(await ordersOf(visit)).toHaveLength(1);
  });

  test("4. a refund before collection takes the test off; the other tests stay paid", async () => {
    const { visit, bill } = await paidVisit("Before", [
      ["A", 1],
      ["B", 2],
    ]);
    const made = await refundApproved(bill.id, [{ line_id: lineOf(bill, "A").id }]);
    expect((await ordersOf(visit)).map((o) => [o.tests, o.paid, o.payment_status])).toEqual([
      [nameSet("B"), 200, "paid"],
      [nameSet("B"), 200, "paid"],
    ]);
    await refundApproved(bill.id, [{ line_id: lineOf(bill, "B").id, quantity: 1 }]);
    expect((await ordersOf(visit)).map((o) => o.tests)).toEqual([nameSet("B")]);
    await orderPaidLabTests(visit, desk, db);
    expect((await ordersOf(visit)).map((o) => o.tests)).toEqual([nameSet("B")]);
    expect(made).toBeTruthy();
  });

  test("5. reverting that refund brings the second sample back", async () => {
    const { visit, bill } = await paidVisit("Revert", [["B", 2]]);
    await refundApproved(bill.id, [{ line_id: lineOf(bill, "B").id, quantity: 1 }]);
    expect(await ordersOf(visit)).toHaveLength(1);
    const note = await one(
      `SELECT id, version FROM bills WHERE original_bill_id = $1 AND bill_type = 'credit_note'`,
      [bill.id],
    );
    await revertCredit(
      note.id,
      { version: note.version, reason: "Refunded by mistake" },
      { actorId: USERS.admin.id, role: "admin" },
      db,
    );
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(2);
    expect(orders.every((o) => o.paid === o.total && o.payment_status === "paid")).toBe(true);
  });

  test("6. a refund after collection keeps the card and tells the lab to cancel it", async () => {
    const { visit, bill } = await paidVisit("After", [
      ["A", 1],
      ["B", 1],
    ]);
    const [order] = await ordersOf(visit);
    await collect(order.id);
    await refundApproved(bill.id, [{ line_id: lineOf(bill, "A").id }], {
      decide: { note: "Patient does not want it" },
    });
    await orderPaidLabTests(visit, desk, db);
    const [card] = await queueOf(visit, "processing");
    expect(card.refunded.map((t) => [t.name, t.billNo])).toEqual([[names.A, bill.bill_no]]);
    expect(card.tests).toHaveLength(2);
    await cancelTest(
      {
        visitId: visit,
        target: { orderId: order.id, testId: card.refunded[0].testId },
        reason: "refunded",
        source: "station",
        fromProcessingRoom: true,
        actorId: USERS.lab.id,
        actorRole: "lab",
      },
      db,
    );
    const [left] = await queueOf(visit, "processing");
    expect(left.refunded).toEqual([]);
    expect(left.tests.map((t) => t.name)).toEqual([names.B]);
    expect(
      await one(`SELECT count(*)::int AS n FROM billing_requests WHERE bill_id = $1`, [bill.id]),
    ).toEqual({ n: 1 });
  });

  test("7. cancelling one sample in the lab asks to refund one unit, not both", async () => {
    for (const pick of [0, 1]) {
      const { visit, bill } = await paidVisit(`One${pick}`, [["B", 2]]);
      const cards = (await queueOf(visit, "collection")).sort((a, b) => a.sampleNo - b.sampleNo);
      await cancelTest(
        {
          visitId: visit,
          target: { orderId: cards[pick].orderId },
          reason: "patient_declined",
          source: "station",
          actorId: USERS.lab.id,
          actorRole: "lab",
        },
        db,
      );
      const request = await one(`SELECT refund_lines FROM billing_requests WHERE bill_id = $1`, [
        bill.id,
      ]);
      expect(request.refund_lines.map((line) => Number(line.quantity))).toEqual([1]);
      await orderPaidLabTests(visit, desk, db);
      expect(await ordersOf(visit)).toHaveLength(1);
    }
  });

  test("8. an outside test billed twice is listed twice once both samples are sent", async () => {
    const { visit, bill } = await paidVisit("Outside", [
      ["A", 1],
      ["OUT", 2],
    ]);
    const outside = (await ordersOf(visit)).filter((o) => o.is_outsourced);
    expect(outside.map((o) => o.tests)).toEqual([nameSet("OUT"), nameSet("OUT")]);
    for (const order of outside) {
      await collect(order.id);
      await advanceSample(order.id, { to: "sent_outside", actorId: USERS.lab.id }, db);
    }
    forgetOutsidePending();
    const listed = async () =>
      (await listOutsidePending({ q: names.OUT }, db)).rows.filter((row) =>
        outside.some((order) => order.id === row.orderId),
      );
    expect((await listed()).map((row) => [row.status, row.sampleNo]).sort()).toEqual([
      ["sent", 1],
      ["sent", 2],
    ]);
    await refundApproved(bill.id, [{ line_id: lineOf(bill, "OUT").id, quantity: 1 }], {
      decide: { note: "Second report not needed" },
    });
    forgetOutsidePending();
    expect((await listed()).map((row) => row.refunded.length).sort()).toEqual([0, 1]);
  });

  test("9. the collection screen shows the sample number and splits a card", async ({ page }) => {
    const { visit } = await paidVisit("Screen", [
      ["A", 1],
      ["B", 2],
    ]);
    await loginAs(page, "lab");
    await page.goto("/giniflow/station/lab/collection");
    const cards = page.locator("li.lab-pt").filter({ hasText: `P4 Screen ${tag}` });
    await expect(cards).toHaveCount(2, { timeout: 30_000 });
    await expect(cards.getByText("Sample 2", { exact: true })).toHaveCount(1);
    await cards.getByRole("button", { name: "Split tests" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Split to a new card" })).toBeDisabled();
    await dialog.getByText(names.A).click();
    await dialog.getByRole("button", { name: "Split to a new card" }).click();
    await expect(cards).toHaveCount(3, { timeout: 20_000 });
    expect(await ordersOf(visit)).toHaveLength(3);
  });
});
