import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { pickOption } from "../../helpers/pickers.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, extraVisit, newTag, refused, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const payments = await import("../../../server/services/billing/payments.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");
const items = await import("../../../server/services/billing/serviceItems.js");
const visitLines = await import("../../../server/services/billing/visitLines.js");
const { addCatalogTest } = await import("../../../server/services/giniflow/testCatalog.js");
const { updateItemAndLab } = await import("../../../server/services/billing/itemLabMove.js");

const db = getPool();
const tag = newTag();
const admin = { actorId: USERS.admin.id, ip: "10.9.6.76", role: "admin" };
let ids;
let keptId;

const closeShifts = () =>
  query(
    `UPDATE cash_shifts SET closed_at = NOW(), expected_cash = opening_cash,
            counted_cash = opening_cash, difference = 0
      WHERE closed_at IS NULL AND user_id = $1`,
    [USERS.reception.id],
  );

async function order(visit, tests, sampleStatus = "payment_pending") {
  const total = tests.reduce((sum, t) => sum + t.price, 0);
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      sample_status, kind)
     VALUES ($1, 'today', 'pending', $2, $3, 'lab') RETURNING id`,
    [visit, total, sampleStatus],
  );
  for (const t of tests) {
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, $3)`,
      [id, t.name, t.price],
    );
  }
  return id;
}

const testsOn = async (orderId) =>
  (
    await query(
      `SELECT test_name FROM giniflow_lab_order_tests WHERE lab_order_id = $1 ORDER BY test_name`,
      [orderId],
    )
  ).rows.map((r) => r.test_name);
const raise = (visit, orderId, names) =>
  visitLines.linesForOrder(visit, { labOrderId: orderId, testNames: names }, desk, db);
const catalogue = () =>
  one(`SELECT is_active, source FROM giniflow_test_catalog WHERE id = $1`, [ids.hba1cTest]);
const movedLine = (billId) =>
  one(
    `SELECT lab_order_id, patient_payable::float AS payable, is_live FROM bill_lines
      WHERE bill_id = $1 AND service_item_id = $2`,
    [billId, ids.hba1c],
  );
const toOther = () =>
  updateItemAndLab(ids.hba1c, { kind: "other", test_catalog_id: null }, admin, db);
const toTest = () =>
  updateItemAndLab(ids.hba1c, { kind: "test", test_catalog_id: ids.hba1cTest }, admin, db);

test.describe.serial("P4C-76 a test moved out of the lab in Services", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    keptId = (
      await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, test_catalog_id)
         VALUES ($1, $2, $3, 300, 'test', $4) RETURNING id`,
        [`P4-LO-${tag}`, `Loose ${tag}`, ids.subgroup, ids.looseTest],
      )
    ).id;
    await closeShifts();
    ids.shift = (await shifts.openShift({ opening_cash: 0 }, desk, db)).id;
  });
  test.afterAll(async () => {
    await tearDown(ids);
    await closeShifts();
    await query(`DELETE FROM cash_shifts WHERE user_id = $1`, [USERS.reception.id]).catch(() => {});
  });

  test("1. uncollected orders drop it, collected ones and every charge stay", async () => {
    const both = [
      { name: ids.hba1cName, price: 250 },
      { name: ids.looseName, price: 300 },
    ];
    const names = both.map((t) => t.name);
    const unpaid = await extraVisit(ids, "C76Unpaid");
    const unpaidOrder = await order(unpaid.visit, both);
    const unpaidBill = (await raise(unpaid.visit, unpaidOrder, names)).bill_id;

    const paid = await extraVisit(ids, "C76Paid");
    const paidOrder = await order(paid.visit, both);
    const paidBill = (await raise(paid.visit, paidOrder, names)).bill_id;
    const pay = async (billId, final) => {
      const bill = await bills.readBill(billId, db);
      await payments.takePayments(
        billId,
        { version: bill.version, mode: "cash", amount: bill.totals.payable / 100 },
        desk,
        db,
      );
      if (!final) return;
      const { version, status } = await bills.readBill(billId, db);
      if (status === "draft") await bills.finaliseBill(billId, { version }, desk, db);
    };
    await pay(paidBill, true);

    const draft = await extraVisit(ids, "C76Draft");
    const draftOrder = await order(draft.visit, both);
    const draftBill = (await raise(draft.visit, draftOrder, names)).bill_id;
    await pay(draftBill, false);

    const alone = await extraVisit(ids, "C76Alone");
    const aloneOrder = await order(alone.visit, [both[0]]);
    const collected = await extraVisit(ids, "C76Collected");
    const collectedOrder = await order(collected.visit, both, "sample_collected");

    const saved = await toOther();
    expect(saved.lab).toEqual({ removed: 4, kept: 1 });
    expect(await catalogue()).toEqual({ is_active: false, source: "moved_to_billing" });

    for (const id of [unpaidOrder, paidOrder, draftOrder]) {
      expect(await testsOn(id)).toEqual([ids.looseName]);
    }
    expect(await testsOn(aloneOrder)).toEqual([]);
    expect(await testsOn(collectedOrder)).toEqual(names.sort());

    for (const billId of [unpaidBill, paidBill, draftBill]) {
      expect(await movedLine(billId)).toEqual({ lab_order_id: null, payable: 250, is_live: true });
      expect((await bills.readBill(billId, db)).totals.payable).toBe(55000);
    }
    for (const id of [paidOrder, draftOrder]) {
      const left = await one(
        `SELECT payment_status, amount_total::float AS total, amount_paid::float AS paid
           FROM giniflow_lab_orders WHERE id = $1`,
        [id],
      );
      expect(left).toEqual({ payment_status: "paid", total: 300, paid: 300 });
    }
    const refunds = await one(
      `SELECT count(*)::int AS n FROM billing_requests WHERE bill_id = ANY($1::uuid[])`,
      [[unpaidBill, paidBill, draftBill]],
    );
    expect(refunds.n).toBe(0);
  });

  test("2. typing its name can't bring it back to the lab", async () => {
    await refused(addCatalogTest(ids.hba1cName, {}, db), 409, /billing charge now/);
    expect((await catalogue()).is_active).toBe(false);
  });

  test("3. changing it back to Test puts it back in the lab", async () => {
    const choices = await items.itemChoices(db);
    expect(choices.tests.some((t) => t.id === ids.hba1cTest)).toBe(true);
    await toTest();
    expect((await catalogue()).is_active).toBe(true);
  });

  test("4. a normal edit leaves the lab alone", async () => {
    const saved = await updateItemAndLab(ids.hba1c, { unit: "test" }, admin, db);
    expect(saved.lab).toBeUndefined();
    expect((await catalogue()).is_active).toBe(true);
  });

  test("5. the dialog warns and the save reaches the lab", async ({ page }) => {
    const { visit } = await extraVisit(ids, "C76Screen");
    const open = await order(visit, [{ name: ids.hba1cName, price: 250 }]);
    await loginAs(page, "reception_admin");
    await gotoReady(page, "/settings/services", () => page.getByRole("region", { name: "Groups" }));
    await page.getByLabel("Search items").fill(tag);
    await page.getByRole("button", { name: `Edit HbA1c ${tag}`, exact: true }).click();
    const dialog = page.getByRole("dialog");
    await pickOption(dialog, "Kind", "Other");
    await expect(dialog.getByText(/out of the lab/)).toBeVisible();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/1 uncollected order taken off today's lab list/)).toBeVisible();
    expect(await testsOn(open)).toEqual([]);
    const api = await apiAs("reception_admin");
    const back = await api.patch(`/api/billing/master/items/${ids.hba1c}`, {
      data: { kind: "test", test_catalog_id: ids.hba1cTest },
    });
    expect(back.status()).toBe(200);
    await api.dispose();
  });
});
