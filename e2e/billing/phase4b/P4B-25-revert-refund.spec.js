import { test, expect } from "@playwright/test";
import { one } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  admin,
  auditActions,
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
const bills = await import("../../../server/services/billing/bills.js");
const creditNotes = await import("../../../server/services/billing/creditNotes.js");
const payments = await import("../../../server/services/billing/payments.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");
const { creditHistory } = await import("../../../server/services/billing/creditHistory.js");
const { listReverted, revertRefund } =
  await import("../../../server/services/billing/refundRevert.js");

const tag = newTag();
const reason = "Refund created by mistake";
let ids;

const refunds = (page) => page.getByRole("region", { name: "Refunds", exact: true });

async function paidRefund(label, { mode = "cash", payBack = true } = {}) {
  const { bill } = await finalBill(ids, label, [{ item: ids.brace }], { pay: inCash });
  const approved = await refundApproved(bill.id, "whole", {
    decide: { approved_mode: mode, mode_reason: "Asked" },
  });
  const note = approved.credit_note;
  if (payBack && note.refund.due) {
    await payments.payOut(
      note.id,
      { version: note.version, payments: [{ mode, amount: note.refund.due / 100 }] },
      desk,
      db,
    );
  }
  return { bill, note: await creditNotes.readCreditNote(note.id, db) };
}

const revert = (note, body = {}) =>
  revertRefund(note.id, { version: note.version, reason, money_held: true, ...body }, admin, db);

const openBill = (page, bill) =>
  gotoReady(
    page,
    `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
    () => refunds(page),
    { timeout: 30000 },
  );

test.describe.serial("P4B-25 an admin reverts a refund made by mistake", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(5000);
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. a paid-back refund is undone on the bill, the money and the closed drawer", async () => {
    const { bill, note } = await paidRefund("RevertPaid");
    const paid = await one(`SELECT id, shift_id FROM payments WHERE bill_id = $1`, [note.id]);
    const live = await shifts.getShift(paid.shift_id, db);
    await shifts.closeShift(paid.shift_id, { counted_cash: live.expected_cash }, desk, db);

    await refused(revert(note, { money_held: false }), 400, /Confirm the hospital has this money/);
    await refused(revert(note, { reason: "no" }), 400, /Say why/);
    await refused(revert(note, { version: note.version + 1 }), 409, /changed while you were/);
    expect((await billRow(note.id)).status).toBe("final");

    const done = await revert(note);
    expect(done).toMatchObject({ credited: note.totals.payable, paid_back: note.totals.refunded });

    expect(await billRow(note.id)).toMatchObject({
      status: "cancelled",
      bill_no: note.bill_no,
      patient_payable: "0.00",
      paid_amount: "0.00",
    });
    expect(await linesOf(note.id)).toEqual([]);
    expect((await linesOf(bill.id)).every((line) => line.is_live)).toBe(true);
    const money = await payments.moneyOn(db, bill.id);
    expect(money).toMatchObject({ credited: 0, paid_out: 0, balance: 0, refundable: 0 });
    expect((await shifts.getShift(paid.shift_id, db)).expected_cash).toBe(
      live.expected_cash + note.totals.refunded / 100,
    );
    expect(await auditActions("payments", paid.id)).toEqual(["create", "delete"]);
    expect(await auditActions("bills", note.id)).toContain("cancel");
    const request = await one(
      `SELECT status, credit_note_id, decision_note FROM billing_requests WHERE id = $1`,
      [note.refund.request_id],
    );
    expect(request).toMatchObject({ status: "withdrawn", credit_note_id: null });
    expect(request.decision_note).toContain(reason);
    expect(await creditNotes.listCreditNotes(bill.id, db)).toEqual([]);
    expect(await listReverted(bill.id, db)).toMatchObject([
      { bill_no: note.bill_no, reason, paid_back: note.totals.refunded },
    ]);
    await refused(revert(note), 409, /already reverted/);
    const story = await creditHistory(bill.id, db);
    expect(story.events.map(({ kind, change }) => [kind, change ?? 0])).toEqual([
      ["credited", -note.totals.payable],
      ["paid", 0],
      ["reverted", note.totals.payable],
    ]);
    expect(story.net).toBe(story.bill_total);
    ids.reverted = { bill, note };
    await openDeskShift(5000);
  });

  test("2. the same bill can be refunded again, under a new credit note number", async () => {
    const { bill, note } = ids.reverted;
    const again = await refundApproved(bill.id, "whole");
    expect(again.credit_note.bill_no).not.toBe(note.bill_no);
    expect(again.credit_note.totals.payable).toBe(note.totals.payable);
  });

  test("3. an approved refund not yet paid out needs no money confirmation", async () => {
    const { bill, note } = await paidRefund("RevertUnpaid", { payBack: false });
    await revert(note, { money_held: undefined });
    expect((await payments.moneyOn(db, bill.id)).refundable).toBe(0);
    await refused(
      payments.payOut(
        note.id,
        { version: note.version + 1, payments: [{ mode: "cash", amount: 1 }] },
        desk,
        db,
      ),
      409,
      /no approved refund/,
    );
  });

  test("4. an item billed again on the visit stops the revert and changes nothing", async () => {
    const { bill, note } = await paidRefund("RevertRebilled");
    const draft = await bills.openDraft(bill.visit_id, desk, db);
    await bills.addLine(draft.id, { item_id: ids.brace }, desk, db);
    await refused(revert(note), 409, /billed again/);
    expect(await billRow(note.id)).toMatchObject({ status: "final" });
    expect(
      (await one(`SELECT count(*)::int AS n FROM payments WHERE bill_id = $1`, [note.id])).n,
    ).toBe(1);
  });

  test("5. a refund kept as deposit can't be reverted", async () => {
    const { note } = await paidRefund("RevertDeposit", { mode: "deposit" });
    expect(note.can_revert).toBe(false);
    await refused(revert(note), 409, /deposit/);
  });

  test("6. only a billing admin may revert", async () => {
    const { note } = await paidRefund("RevertRole");
    const url = `/api/billing/master/credit-notes/${note.id}/revert`;
    const data = { version: note.version, reason, money_held: true };
    for (const role of ["reception", "lab"]) {
      expect((await (await apiAs(role)).post(url, { data })).status()).toBe(403);
    }
    expect((await (await apiAs("admin")).post(url, { data })).status()).toBe(200);
  });

  test("7. the admin reverts from the bill and the record stays visible", async ({ page }) => {
    const { bill, note } = await paidRefund("RevertUi");
    ids.shown = { bill, note };
    await loginAs(page, "admin");
    await openBill(page, bill);
    await refunds(page)
      .getByRole("button", { name: `Revert refund ${note.bill_no}` })
      .click();
    const dialog = page.getByRole("dialog", { name: `Revert refund ${note.bill_no}?` });
    const confirm = dialog.getByRole("button", { name: "Revert refund", exact: true });
    await dialog.getByLabel("Reason (required)").fill(reason);
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("checkbox").check();
    await page.screenshot({ path: test.info().outputPath("revert-dialog.png") });
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(refunds(page)).toContainText(`Refund cancelled — credit note ${note.bill_no}`);
    await expect(refunds(page)).toContainText("paid back by cash");
    await expect(refunds(page)).toContainText("is on the bill again");
    await expect(refunds(page)).toContainText("Nothing was added to the patient's deposit");
    const history = refunds(page).getByRole("table", { name: "Credit history" });
    await expect(history.locator("tbody tr")).toHaveCount(4);
    await expect(history.locator("tbody tr").last()).toContainText("Refund cancelled");
    await expect(refunds(page)).toContainText(reason);
    await page.screenshot({ path: test.info().outputPath("reverted.png") });
    expect((await billRow(note.id)).status).toBe("cancelled");
  });

  test("8. reception sees no revert button", async ({ page }) => {
    const { bill } = await paidRefund("RevertHidden");
    await loginAs(page, "reception");
    await openBill(page, bill);
    await expect(refunds(page)).toContainText("Credit note");
    await expect(refunds(page).getByRole("button", { name: /Revert refund/ })).toHaveCount(0);
  });
});
