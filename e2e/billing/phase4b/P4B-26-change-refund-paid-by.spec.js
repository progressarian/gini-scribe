import { test, expect } from "@playwright/test";
import { one, query } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { chooseOption } from "../../helpers/pickers.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { desk, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  admin,
  auditActions,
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
const { creditHistory } = await import("../../../server/services/billing/creditHistory.js");
const { changeRefundPayer, refundPayers } =
  await import("../../../server/services/billing/refundPayer.js");

const tag = newTag();
const reason = "Cash handed over at the desk";
const other = USERS.reception_admin;
let ids;

const refunds = (page) => page.getByRole("region", { name: "Refunds", exact: true });

async function payPart(note, amount) {
  await payments.payOut(
    note.id,
    { version: note.version, payments: [{ mode: "cash", amount: amount / 100 }] },
    desk,
    db,
  );
  return creditNotes.readCreditNote(note.id, db);
}

async function paidBack(label, parts = 1) {
  const { bill } = await finalBill(ids, label, [{ item: ids.brace }], { pay: inCash });
  const { credit_note: approved } = await refundApproved(bill.id, "whole", {
    decide: { approved_mode: "cash", mode_reason: "x" },
  });
  let note = approved;
  for (let part = parts; part > 1; part -= 1) note = await payPart(note, 10000);
  return { bill, note: await payPart(note, note.refund.due) };
}

const paidRows = (noteId) =>
  query(
    `SELECT id, received_by, shift_id, mode, amount FROM payments
      WHERE bill_id = $1 AND direction = 'out' ORDER BY received_at, id`,
    [noteId],
  ).then((r) => r.rows);

const paidRow = async (noteId) => (await paidRows(noteId))[0];

const change = async (note, body) =>
  changeRefundPayer(
    note.id,
    { version: note.version, reason, payment_id: (await paidRow(note.id)).id, ...body },
    admin,
    db,
  );

const openBill = (page, bill) =>
  gotoReady(
    page,
    `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
    () => refunds(page),
    { timeout: 30000 },
  );

test.describe.serial("P4B-26 an admin changes who paid a refund back", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(5000);
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. the payout moves to the chosen person and nothing else changes", async () => {
    const { note } = await paidBack("PayerMove");
    const before = await paidRow(note.id);
    expect(before.received_by).toBe(USERS.reception.id);
    const staff = (await refundPayers(note.id, db)).staff.map((person) => person.id);
    expect(staff).toEqual(expect.arrayContaining([USERS.reception.id, other.id]));
    expect(staff).not.toContain(USERS.lab.id);
    const after = await change(note, { paid_by: other.id });
    expect(after).toMatchObject({
      payment_id: before.id,
      paid_by: { id: other.id },
      due: 0,
      version: note.version + 1,
    });
    const row = await paidRow(note.id);
    expect(row).toEqual({ ...before, received_by: other.id });
    const audit = await one(
      `SELECT before, after, actor_id FROM billing_audit
        WHERE entity = 'payments' AND entity_id = $1 AND after ? 'received_by'
        ORDER BY at DESC, id DESC LIMIT 1`,
      [row.id],
    );
    expect(audit).toMatchObject({
      before: { received_by: USERS.reception.id },
      after: { received_by: other.id, reason },
      actor_id: admin.actorId,
    });
    const saved = await creditNotes.readCreditNote(note.id, db);
    expect(saved.totals.refunded).toBe(note.totals.refunded);
  });

  test("2. wrong people, stale versions and other notes' payouts are refused", async () => {
    const { note } = await paidBack("PayerRefuse");
    const { note: elsewhere } = await paidBack("PayerElsewhere");
    await refused(change(note, { paid_by: USERS.reception.id }), 400, /already recorded/);
    await refused(change(note, { paid_by: USERS.lab.id }), 400, /can pay refunds back/);
    await refused(change(note, { paid_by: other.id, reason: "no" }), 400, /Say why/);
    await refused(
      change(note, { paid_by: other.id, payment_id: (await paidRow(elsewhere.id)).id }),
      404,
      /no longer on this credit note/,
    );
    await change(note, { paid_by: other.id });
    await refused(change(note, { paid_by: USERS.reception.id }), 409, /changed while you were/i);
  });

  test("3. a refund paid back in parts changes one entry at a time", async () => {
    const { bill, note } = await paidBack("PayerParts", 2);
    const [first, second] = await paidRows(note.id);
    await change(note, { paid_by: other.id, payment_id: second.id });
    const rows = await paidRows(note.id);
    expect(rows.map((row) => row.received_by)).toEqual([USERS.reception.id, other.id]);
    expect(rows[0]).toEqual(first);
    const { events } = await creditHistory(bill.id, db);
    const paid = events.filter((event) => event.kind === "paid");
    expect(paid.map((event) => [event.payment_id, event.by_id])).toEqual([
      [first.id, USERS.reception.id],
      [second.id, other.id],
    ]);
  });

  test("4. only an admin may change it, with a reason", async () => {
    const { note } = await paidBack("PayerRole");
    const url = `/api/billing/master/credit-notes/${note.id}`;
    const body = {
      version: note.version,
      payment_id: (await paidRow(note.id)).id,
      paid_by: other.id,
      reason,
    };
    const reception = await apiAs("reception");
    expect((await reception.get(`${url}/payers`)).status()).toBe(403);
    expect((await reception.patch(`${url}/paid-by`, { data: body })).status()).toBe(403);
    const boss = await apiAs("admin");
    expect((await boss.patch(`${url}/paid-by`, { data: { ...body, reason: "" } })).status()).toBe(
      400,
    );
    expect((await boss.patch(`${url}/paid-by`, { data: body })).status()).toBe(200);
  });

  test("5. the admin changes one paid-back entry on the bill", async ({ page }) => {
    const { bill, note } = await paidBack("PayerUi", 2);
    ids.repaid = bill;
    await loginAs(page, "admin");
    await openBill(page, bill);
    const history = refunds(page).getByRole("table", { name: "Credit history" });
    const buttons = history.getByRole("button", { name: /Change who paid back/ });
    await expect(buttons).toHaveCount(2);
    await buttons.last().click();
    const picker = refunds(page).getByLabel("Paid back by", { exact: true });
    const save = refunds(page).getByRole("button", { name: "Save paid back by" });
    await refunds(page).getByLabel("Reason (required)").fill(reason);
    await expect(save).toBeDisabled();
    await chooseOption(picker, other.short_name);
    await expect(refunds(page)).toContainText("cash drawer stay the same");
    await page.screenshot({ path: test.info().outputPath("paid-by.png") });
    await save.click();
    await expect(refunds(page)).toContainText(`${other.short_name} is now recorded as paying back`);
    await expect(history).toContainText(other.short_name);
    await expect(history).toContainText(USERS.reception.short_name);
    expect((await paidRows(note.id)).map((row) => row.received_by)).toEqual([
      USERS.reception.id,
      other.id,
    ]);
  });

  test("6. reception sees the names but no option to change them", async ({ page }) => {
    await loginAs(page, "reception");
    await openBill(page, ids.repaid);
    const history = refunds(page).getByRole("table", { name: "Credit history" });
    await expect(history).toContainText(other.short_name);
    await expect(history.getByRole("button", { name: /Change who paid back/ })).toHaveCount(0);
  });
});
