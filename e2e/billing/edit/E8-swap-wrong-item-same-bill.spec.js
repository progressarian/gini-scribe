import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { desk, extraVisit, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const billEdit = await import("../../../server/services/billing/billEdit.js");
const requests = await import("../../../server/services/billing/billingRequests.js");
const payments = await import("../../../server/services/billing/payments.js");

const db = getPool();
const tag = newTag();
const admin = { actorId: USERS.admin.id, ip: "10.9.8.1", role: "admin" };
let ids;

const lineOf = (bill, itemId) => bill.lines.find((line) => line.service_item_id === itemId);

async function paidBill(visit, items) {
  const draft = await bills.openDraft(visit, desk, db);
  for (const line of draft.lines) await bills.removeLine(draft.id, line.id, {}, desk, db);
  let current = draft;
  for (const item of items) current = await bills.addLine(draft.id, { item_id: item }, desk, db);
  await bills.clearHealthrayAndFinalise(
    draft.id,
    { version: current.version, paid: { mode: "cash" } },
    desk,
    db,
  );
  return bills.readBill(draft.id, db);
}

const startOn = async (bill) => billEdit.startEdit(bill.id, { version: bill.version }, desk, db);

const requestsOn = async (billId) =>
  (
    await query(`SELECT id, status, refund_lines FROM billing_requests WHERE bill_id = $1`, [
      billId,
    ])
  ).rows;

test.describe.serial("E8 swap a wrong item on the same bill", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    ids.dearer = await extraVisit(ids, "Dearer");
    ids.screen = await extraVisit(ids, "Screen");
  });

  test.afterAll(async () => {
    await query(
      `UPDATE bills SET edit_started_at = NULL, edit_snapshot = NULL WHERE visit_id = ANY($1)`,
      [[ids.visit, ids.dearer.visit, ids.screen.visit]],
    );
    await tearDown(ids);
  });

  test("1. a cheaper replacement sends back only the difference, on the same bill", async () => {
    const paid = await paidBill(ids.visit, [ids.brace, ids.dressing]);
    expect(paid.totals.paid).toBe(130000);
    const started = await startOn(paid);
    const wrong = lineOf(started, ids.dressing);
    await refused(
      bills.removeLine(paid.id, wrong.id, {}, desk, db),
      409,
      /already been collected/,
      "removing a paid line outright",
    );
    const added = await bills.addLine(paid.id, { item_id: ids.hba1c }, desk, db);
    const options = { refundLines: [wrong.id], refundMode: "cash", ctx: desk };
    const preview = await billEdit.previewEdit(paid.id, db, options);
    expect(preview.refund).toMatchObject({ credited: 50000, pay_back: 25000 });
    expect(preview.due).toBe(0);
    const untouched = await bills.readBill(paid.id, db);
    expect(untouched.version).toBe(added.version);
    expect(untouched.editing).not.toBeNull();

    const saved = await billEdit.saveEdit(
      paid.id,
      {
        version: added.version,
        reason: "Wrong item billed",
        refund_lines: [wrong.id],
        refund_mode: "cash",
      },
      desk,
      db,
    );
    expect(saved).toMatchObject({ bill_no: paid.bill_no, revision_no: 1, editing: null });
    expect(saved.refund_request.pay_back).toBe(25000);
    const [request] = await requestsOn(paid.id);
    expect(request.status).toBe("pending");
    const approved = await requests.approveRequest(request.id, {}, admin, db);
    const plan = await payments.refundPlan(approved.credit_note.id, db);
    expect(plan).toMatchObject({ due: 25000, mode: "cash" });
    const out = await payments.payOut(
      plan.credit_note_id,
      { version: plan.version, payments: [{ mode: "cash", amount: "250.00" }] },
      desk,
      db,
    );
    expect(out.totals.due).toBe(0);
    const money = await payments.moneyOn(db, paid.id);
    expect(money).toMatchObject({ held: 105000, owed: 105000, balance: 0, refundable: 0 });
    const counted = await one(
      `SELECT count(*)::int AS n FROM bills WHERE visit_id = $1 AND bill_type = 'invoice'`,
      [ids.visit],
    );
    expect(counted.n).toBe(1);
    const history = await one(`SELECT count(*)::int AS n FROM bill_revisions WHERE bill_id = $1`, [
      paid.id,
    ]);
    expect(history.n).toBe(1);
  });

  test("2. a dearer replacement removes the wrong item and leaves only the extra due", async () => {
    const paid = await paidBill(ids.dearer.visit, [ids.dressing]);
    const started = await startOn(paid);
    const wrong = lineOf(started, ids.dressing);
    const added = await bills.addLine(paid.id, { item_id: ids.brace }, desk, db);
    const saved = await billEdit.saveEdit(
      paid.id,
      { version: added.version, reason: "Wrong item billed", refund_lines: [wrong.id] },
      desk,
      db,
    );
    expect(saved.refund_request).toBeUndefined();
    expect(saved.totals).toMatchObject({ payable: 80000, paid: 50000 });
    expect(await requestsOn(paid.id)).toHaveLength(0);
  });

  test("3. reception swaps the item on screen and sees only the difference", async ({ page }) => {
    const paid = await paidBill(ids.screen.visit, [ids.brace, ids.dressing]);
    await loginAs(page, "reception");
    const actions = page.getByRole("region", { name: "Bill actions" });
    await gotoReady(page, `/giniflow/station/billing?visit=${ids.screen.visit}`, () =>
      page.getByRole("button", { name: `Open bill ${paid.bill_no}` }),
    );
    await page.getByRole("button", { name: `Open bill ${paid.bill_no}` }).click();
    await actions.getByRole("button", { name: "Edit bill" }).click();
    const bar = page.getByRole("group", { name: "Editing a final bill" });
    await expect(bar).toBeVisible();
    await page.getByRole("button", { name: `Remove Dressing ${tag}` }).click();
    await page.getByRole("button", { name: "Remove line" }).click();
    await page.getByRole("button", { name: "Refund when saved" }).click();
    await expect(page.getByText("Wrong item — refund when saved")).toBeVisible();
    await bills.addLine(paid.id, { item_id: ids.hba1c }, desk, db);
    await page.reload();
    await expect(actions).toBeVisible();
    const reopen = page.getByRole("button", { name: `Open bill ${paid.bill_no}` });
    if (await reopen.isVisible()) await reopen.click();
    await expect(page.getByText("Wrong item — refund when saved")).toBeVisible();
    await bar.getByLabel(/Why is this bill being changed/).fill("Wrong item billed");
    await bar.getByRole("button", { name: "Save changes…" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Goes back to the patient")).toBeVisible();
    await expect(dialog.getByText("₹250", { exact: true }).first()).toBeVisible();
    await dialog.getByRole("button", { name: "Save and print" }).click();
    await expect(actions.getByText(/refund of ₹250 is waiting for admin approval/)).toBeAttached();
    expect(await requestsOn(paid.id)).toHaveLength(1);
  });
});
