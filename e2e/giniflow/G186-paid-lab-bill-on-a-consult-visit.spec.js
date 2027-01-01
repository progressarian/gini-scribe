import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { BACK_FOR_TESTS } from "../../shared/giniflowStatus.js";
import { assertTestDatabase } from "../setup/guard.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";
import {
  autoConsultation,
  desk,
  extraVisit,
  newTag,
  payRule,
  setUp,
  subCategory,
  tearDown,
} from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { checkInWithJourney } = await import("../../server/services/giniflow/journey.js");
const { cancelTest } = await import("../../server/services/giniflow/testCancel.js");
const { orderPaidLabTests } = await import("../../server/services/billing/billedLabOrders.js");
const { linesForOrder } = await import("../../server/services/billing/visitLines.js");
const { getLabQueue } = await import("../../server/services/giniflow/labStation.js");
const bills = await import("../../server/services/billing/bills.js");
const payments = await import("../../server/services/billing/payments.js");
const requests = await import("../../server/services/billing/billingRequests.js");
const shifts = await import("../../server/services/billing/cashShifts.js");

const tag = newTag();
const LAB_STEPS = ["lab_billing", "blood_sample"];
let ids;
let autoBefore;
let looseItem;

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
const TESTS_PLAN = [
  ...CONSULT_PLAN.slice(0, 2),
  step("lab_billing"),
  step("blood_sample"),
  ...CONSULT_PLAN.slice(2),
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

async function finalBill(visit, itemIds, { pay = true } = {}) {
  const draft = await bills.openDraft(visit, desk, db);
  let current = pay ? draft : await bills.setCategory(draft.id, { category: ids.later }, desk, db);
  for (const item_id of itemIds) current = await bills.addLine(draft.id, { item_id }, desk, db);
  if (pay)
    current = await payments.takePayments(
      draft.id,
      { version: current.version, mode: "cash", amount: current.totals.payable / 100 },
      desk,
      db,
    );
  return bills.finaliseBill(draft.id, { version: current.version, pay_later: !pay }, desk, db);
}

const ordersOf = async (visit) =>
  (
    await query(
      `SELECT o.id, o.kind, o.payment_status, o.sample_status,
              array_agg(t.test_name ORDER BY t.test_name) AS tests
         FROM giniflow_lab_orders o JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1 AND o.kind = 'lab' GROUP BY o.id ORDER BY o.created_at`,
      [visit],
    )
  ).rows;

const labStepsOf = async (visit) =>
  Object.fromEntries(
    (
      await query(
        `SELECT step_catalog_id AS id, status FROM giniflow_visit_steps
          WHERE visit_id = $1 AND step_catalog_id = ANY($2)`,
        [visit, LAB_STEPS],
      )
    ).rows.map((row) => [row.id, row.status]),
  );

test.describe.serial("G186 lab tests paid on a consultation visit reach the lab", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
    ids.later = await subCategory(ids, "Later", { allow_pay_later: true });
    await payRule(ids, ids.later, { name: "later pays full", patient_pays: "full" });
    looseItem = (
      await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, test_catalog_id)
         VALUES ($1, $2, $3, 300, 'test', $4) RETURNING id`,
        [`P4-LS-${tag}`, `Loose ${tag}`, ids.subgroup, ids.looseTest],
      )
    ).id;
    await closeOpenShifts();
    await shifts.openShift({ opening_cash: 0 }, desk, db);
  });

  test.afterAll(async () => {
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await tearDown(ids);
    await closeOpenShifts();
    await query(`DELETE FROM cash_shifts WHERE user_id = $1`, [USERS.reception.id]).catch(() => {});
  });

  test("1. a paid lab bill raises one paid order and ticks Lab Billing", async () => {
    const { visit } = await booked("Planned");
    await checkIn(visit, TESTS_PLAN);
    const bill = await finalBill(visit, [ids.hba1c, looseItem]);
    expect(bill.status).toBe("final");

    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      payment_status: "paid",
      sample_status: "paid",
      tests: [ids.hba1cName, ids.looseName].sort(),
    });
    expect(await labStepsOf(visit)).toEqual({ lab_billing: "done", blood_sample: "pending" });
    expect(JSON.stringify(await getLabQueue(ids.day))).toContain(visit);

    await orderPaidLabTests(visit, desk, db);
    expect(await ordersOf(visit)).toHaveLength(1);
  });

  test("2. missing lab steps are added when the plan had none", async () => {
    const { visit } = await booked("NoSteps");
    await checkIn(visit, CONSULT_PLAN);
    expect(await labStepsOf(visit)).toEqual({});
    await finalBill(visit, [ids.hba1c]);
    expect(await labStepsOf(visit)).toEqual({ lab_billing: "done", blood_sample: "pending" });
  });

  test("3. a bill paid before check-in waits for the patient to arrive", async () => {
    const { visit } = await booked("Early");
    await finalBill(visit, [ids.hba1c]);
    expect(await ordersOf(visit)).toHaveLength(0);
    await checkIn(visit, CONSULT_PLAN);
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(1);
    expect(orders[0].payment_status).toBe("paid");
    expect(await labStepsOf(visit)).toEqual({ lab_billing: "done", blood_sample: "pending" });
  });

  test("4. a pay later bill opens the lab like a paid one", async () => {
    const { visit } = await booked("Unpaid");
    await checkIn(visit, CONSULT_PLAN);
    await finalBill(visit, [ids.hba1c], { pay: false });
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ payment_status: "paid", sample_status: "paid" });
    expect(await labStepsOf(visit)).toEqual({ lab_billing: "done", blood_sample: "pending" });
  });

  test("5. a test cancelled on the floor is not ordered again", async () => {
    const { visit } = await booked("Cancelled");
    await checkIn(visit, CONSULT_PLAN);
    await finalBill(visit, [ids.hba1c]);
    const [order] = await ordersOf(visit);
    await cancelTest(
      {
        visitId: visit,
        target: { orderId: order.id },
        reason: "patient_declined",
        source: "reception",
        actorId: USERS.reception.id,
        actorRole: "reception",
      },
      db,
    );
    expect(await ordersOf(visit)).toHaveLength(0);
    await orderPaidLabTests(visit, desk, db);
    expect(await ordersOf(visit)).toHaveLength(0);
  });

  test("6. a test already ordered by the MO is linked, and only the extra one is raised", async () => {
    const { visit } = await booked("Mixed");
    await checkIn(visit, CONSULT_PLAN);
    const order = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                        sample_status, kind)
       VALUES ($1, 'today', 'pending', 250, 'payment_pending', 'lab') RETURNING id`,
      [visit],
    );
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, 250)`,
      [order.id, ids.hba1cName],
    );
    await linesForOrder(visit, { labOrderId: order.id, testNames: [ids.hba1cName] }, desk, db);
    await finalBill(visit, [looseItem]);

    const orders = await ordersOf(visit);
    expect(orders.map((o) => o.tests)).toEqual([[ids.hba1cName], [ids.looseName]]);
    expect(orders.every((o) => o.payment_status === "paid")).toBe(true);
  });

  const moneyOf = async (visit) =>
    (
      await query(
        `SELECT amount_total::float AS total, amount_paid::float AS paid, payment_status AS state
           FROM giniflow_lab_orders WHERE visit_id = $1 AND kind = 'lab'
          ORDER BY created_at, id`,
        [visit],
      )
    ).rows;

  const payFinal = async (visit, draft, current) => {
    const paid = await payments.takePayments(
      draft.id,
      { version: current.version, mode: "cash", amount: current.totals.payable / 100 },
      desk,
      db,
    );
    return bills.finaliseBill(draft.id, { version: paid.version }, desk, db);
  };

  test("6b. a test billed with quantity 2 reaches the lab as two entries, once", async () => {
    await query(`UPDATE service_items SET allow_quantity = TRUE, max_quantity = 5 WHERE id = $1`, [
      looseItem,
    ]);
    const { visit } = await booked("Twice");
    await checkIn(visit, CONSULT_PLAN);
    const draft = await bills.openDraft(visit, desk, db);
    const bill = await payFinal(
      visit,
      draft,
      await bills.addLine(draft.id, { item_id: looseItem, quantity: 2 }, desk, db),
    );
    expect((await ordersOf(visit)).map((o) => o.tests)).toEqual([[ids.looseName], [ids.looseName]]);
    expect(await moneyOf(visit)).toEqual([
      { total: 300, paid: 300, state: "paid" },
      { total: 300, paid: 300, state: "paid" },
    ]);
    const queue = JSON.stringify(await getLabQueue(ids.day));
    for (const order of await ordersOf(visit)) expect(queue).toContain(order.id);

    await orderPaidLabTests(visit, desk, db);
    await bills.openDraft(visit, desk, db);
    expect(await ordersOf(visit)).toHaveLength(2);
    expect(
      (await query(`SELECT id FROM billing_requests WHERE visit_id = $1`, [visit])).rows,
    ).toEqual([]);

    const [, second] = await ordersOf(visit);
    await cancelTest(
      {
        visitId: visit,
        target: { orderId: second.id },
        reason: "patient_declined",
        source: "reception",
        actorId: USERS.reception.id,
        actorRole: "reception",
      },
      db,
    );
    await orderPaidLabTests(visit, desk, db);
    expect(await ordersOf(visit)).toHaveLength(1);
    expect((await bills.readBill(bill.id, db)).totals.paid).toBe(60000);
  });

  test("6c. an older paid bill with quantity 2 and one entry gets its missing entry", async () => {
    const { visit } = await booked("Older");
    const draft = await bills.openDraft(visit, desk, db);
    const bill = await payFinal(
      visit,
      draft,
      await bills.addLine(draft.id, { item_id: looseItem, quantity: 2 }, desk, db),
    );
    const old = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                        amount_paid, sample_status, kind)
       VALUES ($1, 'today', 'paid', 600, 600, 'sent_outside', 'lab') RETURNING id`,
      [visit],
    );
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, 600)`,
      [old.id, ids.looseName],
    );
    const money = (paid) => ({ amount_paid: paid, amount_claimed: "0.00", claim_state: "none" });
    await query(
      `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, meta)
       VALUES ($1, 'payment', 'paid', 'reception', $2)`,
      [
        old.id,
        { bill_id: bill.id, bill_no: bill.bill_no, before: money("0.00"), after: money("600.00") },
      ],
    );
    await query(
      `UPDATE bill_lines SET lab_order_id = $2, source = 'lab_order' WHERE bill_id = $1`,
      [bill.id, old.id],
    );
    await checkIn(visit, CONSULT_PLAN);
    await orderPaidLabTests(visit, desk, db);
    await orderPaidLabTests(visit, desk, db);
    expect((await ordersOf(visit)).map((o) => o.sample_status).sort()).toEqual([
      "paid",
      "sent_outside",
    ]);
    expect(await moneyOf(visit)).toEqual([
      { total: 600, paid: 600, state: "paid" },
      { total: 0, paid: 0, state: "paid" },
    ]);
  });

  test("6d. Bill again on a later bill sends the same test to the lab again", async () => {
    const { visit } = await booked("Again");
    await checkIn(visit, CONSULT_PLAN);
    await finalBill(visit, [ids.hba1c]);
    for (const entries of [2, 3]) {
      const draft = await bills.openDraft(visit, desk, db);
      await payFinal(
        visit,
        draft,
        await bills.addLine(draft.id, { item_id: ids.hba1c, bill_again: true }, desk, db),
      );
      const orders = await ordersOf(visit);
      expect(orders).toHaveLength(entries);
      expect(orders.every((o) => o.payment_status === "paid" && o.tests.length === 1)).toBe(true);
    }
  });

  test("6e. the same test twice on one bill becomes two entries", async () => {
    const { visit } = await booked("SameBill");
    await checkIn(visit, CONSULT_PLAN);
    const draft = await bills.openDraft(visit, desk, db);
    await bills.addLine(draft.id, { item_id: ids.hba1c }, desk, db);
    await payFinal(
      visit,
      draft,
      await bills.addLine(draft.id, { item_id: ids.hba1c, bill_again: true }, desk, db),
    );
    expect((await ordersOf(visit)).map((o) => o.tests)).toEqual([[ids.hba1cName], [ids.hba1cName]]);
  });

  test("6f. refunding one of the two takes back only the second entry", async () => {
    const { visit } = await booked("RefundOne");
    await checkIn(visit, CONSULT_PLAN);
    const draft = await bills.openDraft(visit, desk, db);
    const bill = await payFinal(
      visit,
      draft,
      await bills.addLine(draft.id, { item_id: looseItem, quantity: 2 }, desk, db),
    );
    const request = await requests.createRefundRequest(
      {
        bill_id: bill.id,
        lines: [{ line_id: bill.lines[0].id, quantity: 1 }],
        reason_code: "other",
        note: "Only one sample is needed",
      },
      desk,
      db,
    );
    if (request.status === "pending")
      await requests.approveRequest(
        request.id,
        { note: "Agreed" },
        { actorId: USERS.admin.id, role: "admin" },
        db,
      );
    expect((await moneyOf(visit)).map((o) => o.state)).toEqual(["paid"]);
    await orderPaidLabTests(visit, desk, db);
    expect((await moneyOf(visit)).map((o) => o.state)).toEqual(["paid"]);
  });

  test("6g. a claimed bill splits its claim over both entries", async () => {
    const claimed = await subCategory(ids, "Claimed", {});
    await payRule(ids, claimed, { name: "payer pays all", patient_pays: "nothing" });
    const { visit } = await booked("Claimed");
    await checkIn(visit, CONSULT_PLAN);
    const draft = await bills.openDraft(visit, desk, db);
    await bills.addLine(draft.id, { item_id: looseItem, quantity: 2 }, desk, db);
    const ready = await bills.setCategory(draft.id, { category: claimed }, desk, db);
    expect(ready.totals.claim).toBe(60000);
    await bills.finaliseBill(draft.id, { version: ready.version }, desk, db);
    const { rows } = await query(
      `SELECT amount_total::float AS total, amount_claimed::float AS claimed, claim_state, payment_status
         FROM giniflow_lab_orders WHERE visit_id = $1 AND kind = 'lab'`,
      [visit],
    );
    const half = {
      total: 300,
      claimed: 300,
      claim_state: "approved",
      payment_status: "claim_approved",
    };
    expect(rows).toEqual([half, half]);
  });

  test("7. machine tests on the bill do not become lab orders", async () => {
    const { visit } = await booked("Machine");
    await checkIn(visit, CONSULT_PLAN);
    await finalBill(visit, [ids.abi]);
    expect(await ordersOf(visit)).toHaveLength(0);
  });

  test("8. paying after the exit brings the visit back for its tests", async () => {
    const { visit } = await booked("Exited");
    await checkIn(visit, CONSULT_PLAN);
    await query(`UPDATE giniflow_visits SET current_status = 'exited' WHERE id = $1`, [visit]);
    await finalBill(visit, [ids.hba1c]);
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(1);
    expect(orders[0].payment_status).toBe("paid");
    const after = await one(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [visit]);
    expect(after.current_status).toBe(BACK_FOR_TESTS);
    expect(await labStepsOf(visit)).toEqual({ lab_billing: "done", blood_sample: "pending" });
  });

  const orderedForLater = async (visit, urgency, kind, tests) => {
    const order = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                        sample_status, kind)
       VALUES ($1, $2, 'pending', $3, 'payment_pending', $4) RETURNING id`,
      [visit, urgency, 250 * tests.length, kind],
    );
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
       SELECT $1, name, 250 FROM unnest($2::text[]) AS name`,
      [order.id, tests],
    );
    return order.id;
  };

  const orderState = async (visit, kind) =>
    (
      await query(
        `SELECT id, urgency, payment_status, amount_paid::float AS paid
           FROM giniflow_lab_orders WHERE visit_id = $1 AND kind = $2 ORDER BY created_at`,
        [visit, kind],
      )
    ).rows;

  for (const urgency of ["next_visit", "tomorrow"]) {
    test(`9. a test ordered for ${urgency} but billed today reaches the lab today`, async () => {
      const { visit } = await booked(`Later ${urgency}`);
      await checkIn(visit, CONSULT_PLAN);
      const later = await orderedForLater(visit, urgency, "lab", [ids.hba1cName, ids.looseName]);
      await query(`UPDATE giniflow_visits SET current_status = 'rx_pending' WHERE id = $1`, [
        visit,
      ]);
      await finalBill(visit, [ids.hba1c]);

      const orders = await orderState(visit, "lab");
      expect(orders).toHaveLength(2);
      expect(orders.find((o) => o.id === later)).toMatchObject({
        urgency,
        payment_status: "pending",
        paid: 0,
      });
      const today = orders.find((o) => o.id !== later);
      expect(today).toMatchObject({ urgency: "today", payment_status: "paid" });
      expect((await ordersOf(visit)).find((o) => o.id === today.id).tests).toEqual([ids.hba1cName]);
      expect(await labStepsOf(visit)).toEqual({ lab_billing: "done", blood_sample: "pending" });
      expect(JSON.stringify(await getLabQueue(ids.day))).toContain(today.id);

      await orderPaidLabTests(visit, desk, db);
      expect(await orderState(visit, "lab")).toHaveLength(2);
    });
  }

  test("10. a machine test ordered for the next visit but billed today is ordered today", async () => {
    const { visit } = await booked("LaterMachine");
    await checkIn(visit, CONSULT_PLAN);
    const { test_name: machineTest } = await one(
      `SELECT t.test_name FROM service_items i
         JOIN giniflow_test_catalog t ON t.id = i.test_catalog_id WHERE i.id = $1`,
      [ids.abi],
    );
    const later = await orderedForLater(visit, "next_visit", "machine", [machineTest]);
    await finalBill(visit, [ids.abi]);
    const orders = await orderState(visit, "machine");
    expect(orders).toHaveLength(2);
    expect(orders.find((o) => o.id === later)).toMatchObject({
      payment_status: "pending",
      paid: 0,
    });
    expect(orders.find((o) => o.id !== later)).toMatchObject({
      urgency: "today",
      payment_status: "paid",
    });
  });
});
