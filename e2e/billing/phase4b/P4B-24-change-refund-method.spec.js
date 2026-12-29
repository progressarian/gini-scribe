import { test, expect } from "@playwright/test";
import { one, query } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { chooseOption } from "../../helpers/pickers.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  admin,
  auditActions,
  closeOpenShifts,
  db,
  dropShifts,
  finalBill,
  inCash,
  openDeskShift,
  prepareCategory,
  refundApproved,
} from "./p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const creditNotes = await import("../../../server/services/billing/creditNotes.js");
const payments = await import("../../../server/services/billing/payments.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");
const { changeRefundMode } = await import("../../../server/services/billing/refundMode.js");

const tag = newTag();
const reason = "Entered the wrong way";
let ids;

const refunds = (page) => page.getByRole("region", { name: "Refunds", exact: true });

async function approvedRefund(label, decide) {
  const { bill } = await finalBill(ids, label, [{ item: ids.brace }], { pay: inCash });
  const approved = await refundApproved(bill.id, "whole", { decide });
  return { bill, note: approved.credit_note };
}

async function payBack(note, mode, amount = note.refund.due) {
  await payments.payOut(
    note.id,
    { version: note.version, payments: [{ mode, amount: amount / 100 }] },
    desk,
    db,
  );
  return creditNotes.readCreditNote(note.id, db);
}

const change = (note, body) =>
  changeRefundMode(note.id, { version: note.version, reason, ...body }, admin, db);

const paidRows = (noteId) =>
  query(`SELECT id, mode, reference, shift_id FROM payments WHERE bill_id = $1 ORDER BY id`, [
    noteId,
  ]).then((r) => r.rows);

const openBill = (page, bill) =>
  gotoReady(
    page,
    `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
    () => refunds(page),
    { timeout: 30000 },
  );

test.describe.serial("P4B-24 an admin changes an approved refund's method", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(5000);
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. before pay-out the approved method changes and the desk pays that way", async () => {
    const { note } = await approvedRefund("EditBefore");
    const after = await change(note, { mode: "upi" });
    expect(after).toMatchObject({ mode: "upi", mode_reason: reason, due: note.refund.due });
    await refused(payBack(note, "upi"), 409, /changed while you were working/i);
    const fresh = await creditNotes.readCreditNote(note.id, db);
    await refused(payBack(fresh, "cash"), 409, /approved paying this back by UPI/);
    const paid = await payBack(fresh, "upi");
    expect(paid.totals.refunded).toBe(note.refund.due);
    expect(await auditActions("billing_requests", note.refund.request_id)).toContain("update");
  });

  test("2. after pay-out the recorded payment and the closed drawer are corrected", async () => {
    const { note } = await approvedRefund("EditAfter", { approved_mode: "cash", mode_reason: "x" });
    const paid = await payBack(note, "cash");
    expect(paid.refund.mode_choices).toEqual(["cash", "card", "upi"]);
    const [before] = await paidRows(note.id);
    const live = await shifts.getShift(before.shift_id, db);
    await shifts.closeShift(before.shift_id, { counted_cash: live.expected_cash }, desk, db);
    await change(paid, { mode: "upi", reference: "UTR-77" });
    const [row] = await paidRows(note.id);
    expect(row).toMatchObject({ mode: "upi", reference: "UTR-77", shift_id: before.shift_id });
    const shift = await shifts.getShift(before.shift_id, db);
    expect(shift.expected_cash).toBe(live.expected_cash + note.refund.due / 100);
    const saved = await creditNotes.readCreditNote(note.id, db);
    expect(saved.refund).toMatchObject({ approved_mode: "upi", mode_reason: reason, due: 0 });
    expect(saved.totals.refunded).toBe(paid.totals.refunded);
    expect(await auditActions("payments", row.id)).toContain("update");
    await refused(change(saved, { mode: "upi" }), 400, /already the refund's method/);
    await refused(change(saved, { mode: "deposit" }), 400, /must be one of/);
    await refused(change(paid, { mode: "card" }), 409, /changed while you were working/i);
  });

  test("3. cash the drawer never held is not charged to that shift", async () => {
    await openDeskShift(0);
    const { note } = await approvedRefund("EditEmpty", { approved_mode: "card", mode_reason: "x" });
    const paid = await payBack(note, "card");
    const [{ shift_id: shiftId }] = await paidRows(note.id);
    await query(`UPDATE payments SET shift_id = NULL WHERE shift_id = $1 AND direction = 'in'`, [
      shiftId,
    ]);
    await change(paid, { mode: "cash" });
    const [row] = await paidRows(note.id);
    expect(row).toMatchObject({ mode: "cash", shift_id: null });
    expect((await shifts.getShift(shiftId, db)).expected_cash).toBe(0);
    await closeOpenShifts();
    await openDeskShift(5000);
  });

  test("4. a part paid refund keeps what was paid and changes only the rest", async () => {
    const { note } = await approvedRefund("EditPart", { approved_mode: "cash", mode_reason: "x" });
    const part = await payBack(note, "cash", 10000);
    await change(part, { mode: "deposit" });
    const rows = await paidRows(note.id);
    expect(rows.map((row) => row.mode).sort()).toEqual(["cash", "deposit"]);
    const done = await creditNotes.readCreditNote(note.id, db);
    expect(done.refund).toMatchObject({ due: 0, mode_choices: [] });
    await refused(change(done, { mode: "upi" }), 409, /can't be changed any more/);
  });

  test("5. only an admin may change it, with a reason", async () => {
    const { note } = await approvedRefund("EditRole");
    const url = `/api/billing/master/credit-notes/${note.id}/refund-mode`;
    const body = { version: note.version, mode: "card", reason };
    const reception = await apiAs("reception");
    expect((await reception.patch(url, { data: body })).status()).toBe(403);
    const boss = await apiAs("admin");
    expect((await boss.patch(url, { data: { ...body, reason: "" } })).status()).toBe(400);
    expect((await boss.patch(url, { data: body })).status()).toBe(200);
  });

  test("6. the admin edits a paid-back refund on the bill", async ({ page }) => {
    const { bill, note } = await approvedRefund("EditUi", {
      approved_mode: "cash",
      mode_reason: "Asked",
    });
    await payBack(note, "cash");
    ids.edited = bill;
    await loginAs(page, "admin");
    await openBill(page, bill);
    await expect(refunds(page)).toContainText("Approved: Cash");
    await refunds(page)
      .getByRole("button", { name: /Edit refund method/ })
      .click();
    const save = refunds(page).getByRole("button", { name: "Save refund method" });
    await expect(refunds(page).getByLabel("Refund method", { exact: true })).toContainText(
      "Cash (current)",
    );
    await refunds(page).getByLabel("Reason (required)").fill(reason);
    await expect(save).toBeDisabled();
    await chooseOption(refunds(page).getByLabel("Refund method", { exact: true }), "UPI");
    await refunds(page).getByLabel("Reason (required)").fill(reason);
    await expect(refunds(page)).toContainText("Already paid back");
    await page.screenshot({ path: test.info().outputPath("edit.png") });
    await save.click();
    await expect(refunds(page)).toContainText("Approved: UPI");
    await refunds(page)
      .getByRole("button", { name: /About credit note/ })
      .hover();
    await expect(page.getByRole("tooltip")).toContainText(reason);
    expect((await one(`SELECT mode FROM payments WHERE bill_id = $1`, [note.id])).mode).toBe("upi");
  });

  test("7. reception sees the changed method but no edit", async ({ page }) => {
    await loginAs(page, "reception");
    await openBill(page, ids.edited);
    await expect(refunds(page)).toContainText("Approved: UPI");
    await expect(refunds(page).getByRole("button", { name: /Edit refund method/ })).toHaveCount(0);
  });

  test("8. a refund paid back in parts corrects one payout at a time", async () => {
    const { note } = await approvedRefund("EditOne", { approved_mode: "cash", mode_reason: "x" });
    const part = await payBack(note, "cash", 10000);
    const paid = await payBack(part, "cash");
    const [first, second] = await paidRows(note.id);
    await change(paid, { mode: "upi", reference: "UTR-88", payment_id: second.id });
    const rows = await paidRows(note.id);
    expect(rows.find((row) => row.id === first.id)).toEqual(first);
    expect(rows.find((row) => row.id === second.id)).toMatchObject({
      mode: "upi",
      reference: "UTR-88",
    });
    const mixed = await creditNotes.readCreditNote(note.id, db);
    expect(mixed.refund.approved_mode).toBe("cash");
    expect(mixed.totals.refunded).toBe(paid.totals.refunded);
    await refused(
      change(mixed, { mode: "upi", payment_id: second.id }),
      400,
      /already this payout's method/,
    );
    await change(mixed, { mode: "upi", payment_id: first.id });
    const matched = await creditNotes.readCreditNote(note.id, db);
    expect(matched.refund.approved_mode).toBe("upi");
  });
});
