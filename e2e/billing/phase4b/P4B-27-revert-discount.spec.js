import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  admin,
  billRow,
  db,
  dropShifts,
  finalBill,
  inCash,
  linesOf,
  openDeskShift,
  prepareCategory,
  refundApproved,
} from "./p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const creditNotes = await import("../../../server/services/billing/creditNotes.js");
const payments = await import("../../../server/services/billing/payments.js");
const { creditHistory } = await import("../../../server/services/billing/creditHistory.js");
const { refundBoard } = await import("../../../server/services/billing/refundBoard.js");
const { listReverted, revertCredit } =
  await import("../../../server/services/billing/refundRevert.js");

const tag = newTag();
const reason = "Discount given by mistake";
let ids;

const refunds = (page) => page.getByRole("region", { name: "Refunds", exact: true });

async function discounted(label, { pay = inCash, payLater = false, payback } = {}) {
  const { bill } = await finalBill(ids, label, [{ item: ids.brace }], {
    pay,
    payLater,
  });
  const made = await creditNotes.discountFinalBill(
    bill.id,
    { kind: "flat", value: 100, reason: "Asked", ...(payback ? { payback } : {}) },
    desk,
    db,
  );
  return { bill, note: await creditNotes.readCreditNote(made.credit_note_id, db) };
}

const revert = (note, body = {}) =>
  revertCredit(note.id, { version: note.version, reason, money_held: true, ...body }, admin, db);

const openBill = (page, bill) =>
  gotoReady(
    page,
    `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
    () => refunds(page),
    { timeout: 30000 },
  );

test.describe.serial("P4B-27 an admin reverts a discount given on a final bill", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(5000);
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. a discount not paid back is undone and the bill is whole again", async () => {
    const { bill, note } = await discounted("DiscUnpaid");
    expect(note.can_revert).toBe(true);
    expect((await payments.moneyOn(db, bill.id)).refundable).toBe(10000);
    await refused(revert(note, { version: note.version + 1 }), 409, /changed while you were/);
    await revert(note, { money_held: undefined });
    expect(await billRow(note.id)).toMatchObject({ status: "cancelled", patient_payable: "0.00" });
    expect(await linesOf(note.id)).toEqual([]);
    expect((await linesOf(bill.id)).every((line) => line.is_live)).toBe(true);
    expect(await payments.moneyOn(db, bill.id)).toMatchObject({
      credited: 0,
      balance: 0,
      refundable: 0,
    });
    expect(await listReverted(bill.id, db)).toMatchObject([
      { bill_no: note.bill_no, credit_kind: "discount", credited: 10000, paid_back: 0, reason },
    ]);
    const story = await creditHistory(bill.id, db);
    expect(
      story.events.map(({ kind, credit_kind, change }) => [kind, credit_kind, change]),
    ).toEqual([
      ["credited", "discount", -10000],
      ["reverted", "discount", 10000],
    ]);
    expect(story.net).toBe(story.bill_total);
    expect(JSON.stringify(await refundBoard({}, db))).not.toContain(note.id);
    await refused(revert(note), 409, /already reverted/);
  });

  test("2. on an unpaid bill the discount is owed again", async () => {
    const { bill, note } = await discounted("DiscOwed", { pay: [], payLater: true });
    const before = (await payments.moneyOn(db, bill.id)).balance;
    await revert(note, { money_held: undefined });
    expect((await payments.moneyOn(db, bill.id)).balance).toBe(before + 10000);
  });

  test("3. a discount paid back in cash needs the money confirmed", async () => {
    const { bill, note } = await discounted("DiscPaid", { payback: "cash" });
    expect(note.totals.refunded).toBe(10000);
    await refused(revert(note, { money_held: false }), 400, /Confirm the hospital has this money/);
    expect(await revert(note)).toMatchObject({ credited: 10000, paid_back: 10000 });
    expect(await payments.moneyOn(db, bill.id)).toMatchObject({ paid_out: 0, balance: 0 });
  });

  test("4. a later refund on the item stops it until that refund is reverted", async () => {
    const { bill, note } = await discounted("DiscRefunded");
    const { credit_note: refund } = await refundApproved(bill.id, "whole");
    const current = await creditNotes.readCreditNote(note.id, db);
    await refused(revert(current), 409, /after this discount/);
    expect((await billRow(note.id)).status).toBe("final");
    await revert(await creditNotes.readCreditNote(refund.id, db));
    await revert(current);
    expect(await payments.moneyOn(db, bill.id)).toMatchObject({ credited: 0, refundable: 0 });
  });

  test("5. a discount kept as deposit can't be reverted, and only an admin may revert", async () => {
    const kept = await discounted("DiscDeposit", { payback: "deposit" });
    expect(kept.note.can_revert).toBe(false);
    await refused(revert(kept.note), 409, /discount went to the patient's deposit/);
    const { note } = await discounted("DiscRole");
    const url = `/api/billing/master/credit-notes/${note.id}/revert`;
    const data = { version: note.version, reason };
    expect((await (await apiAs("reception")).post(url, { data })).status()).toBe(403);
    expect((await (await apiAs("admin")).post(url, { data })).status()).toBe(200);
  });

  test("6. the admin reverts it from the bill", async ({ page }) => {
    const { bill, note } = await discounted("DiscUi");
    await loginAs(page, "admin");
    await openBill(page, bill);
    await refunds(page)
      .getByRole("button", { name: `Revert discount ${note.bill_no}` })
      .click();
    const dialog = page.getByRole("dialog", { name: `Revert discount ${note.bill_no}?` });
    await dialog.getByLabel("Reason (required)").fill(reason);
    await page.screenshot({ path: "e2e/.artifacts/revert-discount-dialog.png" });
    await dialog.getByRole("button", { name: "Revert discount", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(refunds(page)).toContainText(`Discount cancelled — credit note ${note.bill_no}`);
    await expect(refunds(page).getByRole("table", { name: "Credit history" })).toContainText(
      "Discount cancelled — no money had been paid back",
    );
    await refunds(page).screenshot({ path: "e2e/.artifacts/revert-discount-done.png" });
  });
});
