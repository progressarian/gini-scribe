import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { chooseOption } from "../../helpers/pickers.mjs";
import { CAPABILITIES, ROLES, hasCapability } from "../../../shared/permissions.js";
import { desk, extraVisit, newTag, refused, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const payments = await import("../../../server/services/billing/payments.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");
const { shiftCollections } = await import("../../../server/services/billing/shiftCollections.js");
const { billAccount, moveBillAccount } =
  await import("../../../server/services/billing/billAccount.js");

const db = getPool();
const tag = newTag();
const reason = "Billed while signed in to another account";
const admin = { actorId: USERS.admin.id, ip: "10.9.74.1", role: USERS.admin.role };
const receptionAdmin = {
  actorId: USERS.reception_admin.id,
  ip: "10.9.74.2",
  role: USERS.reception_admin.role,
};
const PEOPLE = [USERS.reception.id, USERS.reception_admin.id];
let ids;

const closeOpenShifts = () =>
  query(
    `UPDATE cash_shifts
        SET closed_at = NOW(), expected_cash = 0, counted_cash = 0, difference = 0
      WHERE closed_at IS NULL AND user_id = ANY($1::int[])`,
    [PEOPLE],
  );

async function finalBill(label, paid = [{ mode: "cash", amount: 500 }]) {
  const { visit } = await extraVisit(ids, label, { healthray: false });
  const draft = await bills.openDraft(visit, desk, db);
  await bills.addLine(draft.id, { item_id: ids.dressing }, desk, db);
  const ready = await bills.setCategory(draft.id, { category: ids.pensioner }, desk, db);
  await payments.takePayments(draft.id, { version: ready.version, payments: paid }, desk, db);
  const { version } = await bills.readBill(draft.id, db);
  return bills.finaliseBill(draft.id, { version }, desk, db);
}

const owners = (billId) =>
  one(`SELECT created_by, finalised_by FROM bills WHERE id = $1`, [billId]);

const taken = (billId) =>
  query(
    `SELECT id, mode, amount::float AS amount, received_by, shift_id, receipt_no
       FROM payments WHERE bill_id = $1 ORDER BY amount`,
    [billId],
  ).then((r) => r.rows);

const drawer = (shiftId) =>
  one(
    `SELECT expected_cash::float AS expected, difference::float AS difference
       FROM cash_shifts WHERE id = $1`,
    [shiftId],
  );

async function move(bill, over = {}, ctx = admin) {
  const account = await billAccount(bill.id, admin, db);
  return moveBillAccount(
    bill.id,
    {
      version: account.version,
      staff_id: USERS.reception_admin.id,
      payment_ids: account.payments.map((payment) => payment.id),
      reason,
      ...over,
    },
    ctx,
    db,
  );
}

test.describe.serial("P4C-74 an admin changes the staff account on a bill", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await closeOpenShifts();
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await closeOpenShifts();
  });

  test("1. only the admin role may move a bill", async () => {
    const holders = Object.values(ROLES).filter((role) =>
      hasCapability(role, CAPABILITIES.BILLING_REASSIGN),
    );
    expect(holders).toEqual(["admin"]);
    const bill = await finalBill("AccRole");
    const url = `/api/billing/bills/${bill.id}/account`;
    for (const who of ["reception", "reception_admin"]) {
      const api = await apiAs(who);
      expect((await api.get(url)).status()).toBe(403);
      expect((await api.post(url, { data: {} })).status()).toBe(403);
      await api.dispose();
    }
    await refused(move(bill, {}, receptionAdmin), 403, /Only an admin/, "reception admin");
  });

  test("2. the bill, its cash, both closed drawers and the collections move", async () => {
    const wrong = await shifts.openShift({ opening_cash: 0 }, desk, db);
    const right = await shifts.openShift({ opening_cash: 0 }, receptionAdmin, db);
    const bill = await finalBill("AccMove");
    const [before] = await taken(bill.id);
    expect(before.shift_id).toBe(wrong.id);
    await shifts.closeShift(wrong.id, { counted_cash: 0 }, desk, db);
    await shifts.closeShift(right.id, { counted_cash: 500 }, receptionAdmin, db);
    expect(await drawer(wrong.id)).toEqual({ expected: 500, difference: -500 });
    expect(await drawer(right.id)).toEqual({ expected: 0, difference: 500 });

    const cashOf = async (staff) =>
      (await shiftCollections({ from: ids.day, to: ids.day, staff }, admin, db)).total.taken.cash;
    const [wrongCash, rightCash] = [await cashOf(PEOPLE[0]), await cashOf(PEOPLE[1])];

    const done = await move(bill);
    expect(done).toMatchObject({
      bill_no: bill.bill_no,
      made_by: { id: USERS.reception_admin.id },
      payments_moved: 1,
    });
    expect(await owners(bill.id)).toEqual({
      created_by: USERS.reception_admin.id,
      finalised_by: USERS.reception_admin.id,
    });
    expect(await taken(bill.id)).toEqual([
      { ...before, received_by: USERS.reception_admin.id, shift_id: right.id },
    ]);
    expect(await drawer(wrong.id)).toEqual({ expected: 0, difference: 0 });
    expect(await drawer(right.id)).toEqual({ expected: 500, difference: 0 });
    expect(wrongCash - (await cashOf(PEOPLE[0]))).toBe(50000);
    expect((await cashOf(PEOPLE[1])) - rightCash).toBe(50000);
  });

  test("3. every change is audited with who, from, to and why", async () => {
    const bill = await finalBill("AccAudit");
    const [payment] = await taken(bill.id);
    await move(bill);
    const { rows } = await query(
      `SELECT entity, actor_id, before, after FROM billing_audit
        WHERE after->>'reason' = $1 AND entity_id = ANY($2::text[]) ORDER BY entity`,
      [reason, [bill.id, payment.id]],
    );
    expect(rows).toMatchObject([
      {
        entity: "bills",
        actor_id: USERS.admin.id,
        before: { finalised_by: USERS.reception.id },
        after: { finalised_by: USERS.reception_admin.id },
      },
      {
        entity: "payments",
        actor_id: USERS.admin.id,
        before: { received_by: USERS.reception.id },
        after: { received_by: USERS.reception_admin.id },
      },
    ]);
  });

  test("4. only the ticked payments move, and with no shift there is no drawer", async () => {
    await closeOpenShifts();
    const wrong = await shifts.openShift({ opening_cash: 0 }, desk, db);
    const bill = await finalBill("AccSplit", [
      { mode: "cash", amount: 200 },
      { mode: "card", amount: 300, reference: "C-1" },
    ]);
    const [cash, card] = await taken(bill.id);
    await move(bill, { payment_ids: [cash.id] });
    expect(await taken(bill.id)).toEqual([
      { ...cash, received_by: USERS.reception_admin.id, shift_id: null },
      card,
    ]);
    expect((await shifts.getShift(wrong.id, db)).expected_cash).toBe(0);
  });

  test("5. cash already paid back from the drawer keeps the payment where it is", async () => {
    await closeOpenShifts();
    const wrong = await shifts.openShift({ opening_cash: 0 }, desk, db);
    const bill = await finalBill("AccSpent");
    const spent = await finalBill("AccSpent2");
    const [other] = await taken(spent.id);
    await query(`UPDATE cash_shifts SET opening_cash = 0 WHERE id = $1`, [wrong.id]);
    await query(`UPDATE payments SET shift_id = NULL WHERE id = $1`, [other.id]);
    const request = await (
      await import("../../../server/services/billing/billingRequests.js")
    ).createRefundRequest(
      { bill_id: spent.id, whole_bill: true, reason_code: "patient_declined", reason: "Asked" },
      desk,
      db,
    );
    const { approveRequest } = await import("../../../server/services/billing/billingRequests.js");
    const { credit_note: note } = await approveRequest(request.id, {}, admin, db);
    await payments.payOut(
      note.id,
      { version: note.version, payments: [{ mode: "cash", amount: 500 }] },
      desk,
      db,
    );
    expect((await shifts.getShift(wrong.id, db)).expected_cash).toBe(0);
    await refused(move(bill), 409, /already paid back/, "spent cash");
    expect((await owners(bill.id)).finalised_by).toBe(USERS.reception.id);
  });

  test("6. drafts, stale versions, the same account and unknown staff are refused", async () => {
    const { visit } = await extraVisit(ids, "AccDraft", { healthray: false });
    const draft = await bills.openDraft(visit, desk, db);
    await refused(billAccount(draft.id, admin, db), 409, /still a draft/, "draft");
    const bill = await finalBill("AccRules");
    await refused(move(bill, { version: 0 }), 409, /changed while you were working/, "stale");
    await refused(move(bill, { staff_id: USERS.reception.id }), 400, /already under/, "same");
    await refused(move(bill, { staff_id: 99999999 }), 400, /active staff account/, "unknown");
    await refused(move(bill, { reason: " " }), 400, /Say why/, "no reason");
    const [foreign] = await taken((await finalBill("AccOther")).id);
    await refused(move(bill, { payment_ids: [foreign.id] }), 400, /not on this bill/, "foreign");
  });

  const actions = (page) => page.getByRole("region", { name: "Bill actions" });
  const openBill = (page, bill) =>
    gotoReady(
      page,
      `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
      () => actions(page),
      { timeout: 30000 },
    );

  test("7. the admin moves the bill from the counter", async ({ page }) => {
    const bill = await finalBill("AccScreen");
    ids.moved = bill;
    await loginAs(page, "admin");
    await openBill(page, bill);
    await actions(page).getByRole("button", { name: "Change staff account" }).click();
    const dialog = page.getByRole("dialog", { name: "Change the staff account on this bill" });
    await expect(dialog).toContainText(`P4 AccScreen ${tag}`);
    await expect(dialog).toContainText(USERS.reception.name);
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    const save = dialog.getByRole("button", { name: "Move bill" });
    await expect(save).toBeDisabled();
    await chooseOption(dialog.getByLabel("Move to (required)"), USERS.reception_admin.name);
    await dialog.getByLabel("Reason (required)").fill(reason);
    await page.screenshot({ path: test.info().outputPath("dialog.png") });
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(actions(page)).toContainText(`is now under ${USERS.reception_admin.name}`);
    expect((await taken(bill.id))[0].received_by).toBe(USERS.reception_admin.id);
  });

  test("8. reception admin does not see the action", async ({ page }) => {
    await loginAs(page, "reception_admin");
    await openBill(page, ids.moved);
    await expect(actions(page).getByRole("button", { name: "Print receipt" })).toBeVisible();
    await expect(actions(page).getByRole("button", { name: "Change staff account" })).toHaveCount(
      0,
    );
  });
});
