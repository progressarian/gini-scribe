import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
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
const billEdit = await import("../../server/services/billing/billEdit.js");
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

async function payLaterBill(visit, itemIds, { payNow = 0 } = {}) {
  const draft = await bills.openDraft(visit, desk, db);
  let current = await bills.setCategory(draft.id, { category: ids.later }, desk, db);
  for (const item_id of itemIds) current = await bills.addLine(draft.id, { item_id }, desk, db);
  if (payNow) current = await pay(draft.id, current.version, payNow);
  return bills.finaliseBill(draft.id, { version: current.version, pay_later: true }, desk, db);
}

const pay = (billId, version, amount) =>
  payments.takePayments(billId, { version, mode: "cash", amount }, desk, db);

const dueOn = async (billId) =>
  (await payments.listDues({}, db)).find((row) => row.bill_id === billId)?.outstanding ?? 0;

const collectedOn = async (billId) =>
  (
    await one(`SELECT COALESCE(SUM(amount), 0)::float AS total FROM payments WHERE bill_id = $1`, [
      billId,
    ])
  ).total;

const billingStep = async (visit) =>
  (
    await one(
      `SELECT status FROM giniflow_visit_steps WHERE visit_id = $1 AND step_catalog_id = 'billing'`,
      [visit],
    )
  ).status;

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

test.describe.serial("G227 a pay later bill moves the patient like a paid bill", () => {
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

  test("1. the lab gets the tests, the full amount stays due, and paying later adds nothing twice", async () => {
    const { visit } = await booked("Whole");
    await checkIn(visit, CONSULT_PLAN);
    const bill = await payLaterBill(visit, [ids.hba1c, looseItem]);
    const payable = bill.totals.payable;
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ payment_status: "paid", sample_status: "paid" });
    expect(await labStepsOf(visit)).toEqual({ lab_billing: "done", blood_sample: "pending" });
    expect(JSON.stringify(await getLabQueue(ids.day))).toContain(visit);
    expect(await dueOn(bill.id)).toBe(payable);
    expect(await collectedOn(bill.id)).toBe(0);

    const { version } = await bills.readBill(bill.id, db);
    await pay(bill.id, version, payable / 100);
    expect(await ordersOf(visit)).toEqual(orders);
    expect(await dueOn(bill.id)).toBe(0);
    expect(await collectedOn(bill.id)).toBe(payable / 100);
  });

  test("2. a part payment opens the flow and leaves only the rest due", async () => {
    const { visit } = await booked("Part");
    await checkIn(visit, CONSULT_PLAN);
    const bill = await payLaterBill(visit, [ids.hba1c, looseItem], { payNow: 100 });
    expect((await ordersOf(visit)).map((o) => o.payment_status)).toEqual(["paid"]);
    expect(await dueOn(bill.id)).toBe(bill.totals.payable - 10000);
  });

  test("3. a consultation on pay later completes the Billing step", async () => {
    const { visit } = await booked("Consult");
    await checkIn(visit, CONSULT_PLAN);
    expect(await billingStep(visit)).toBe("pending");
    const bill = await payLaterBill(visit, [ids.consultNew]);
    expect(await billingStep(visit)).toBe("done");
    expect(await dueOn(bill.id)).toBe(bill.totals.payable);
  });

  test("4. a test added in an edit is sent only when the edit is saved", async () => {
    const { visit } = await booked("Edit");
    await checkIn(visit, CONSULT_PLAN);
    const bill = await payLaterBill(visit, [ids.hba1c]);
    const add = async () => {
      const { version } = await bills.readBill(bill.id, db);
      await billEdit.startEdit(bill.id, { version }, desk, db);
      return bills.addLine(bill.id, { item_id: looseItem }, desk, db);
    };
    const dropped = await add();
    expect(await ordersOf(visit)).toHaveLength(1);
    await billEdit.discardEdit(bill.id, { version: dropped.version }, desk, db);
    expect((await ordersOf(visit)).map((o) => o.payment_status)).toEqual(["paid"]);

    const kept = await add();
    await billEdit.saveEdit(bill.id, { version: kept.version, reason: "Test added" }, desk, db);
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(2);
    expect(orders.every((o) => o.payment_status === "paid")).toBe(true);
  });

  test("5. cancelling the unpaid bill closes the lab again", async () => {
    const { visit } = await booked("Cancel");
    await checkIn(visit, CONSULT_PLAN);
    const bill = await payLaterBill(visit, [ids.hba1c]);
    await bills.cancelBill(bill.id, { reason: "wrong patient" }, desk, db);
    expect((await ordersOf(visit)).map((o) => o.payment_status)).toEqual(["pending"]);
    expect(await dueOn(bill.id)).toBe(0);
  });
});
