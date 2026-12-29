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
});
