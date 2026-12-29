import { test, expect } from "@playwright/test";
import ExcelJS from "exceljs";
import { one, query } from "../../helpers/db.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { extraVisit, desk, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";
import {
  admin,
  db,
  draftWith,
  dropShifts,
  finalBill,
  openDeskShift,
  payOn,
  prepareCategory,
  refundApproved,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const billEdit = await import("../../../server/services/billing/billEdit.js");
const deposits = await import("../../../server/services/billing/deposits.js");
const dues = await import("../../../server/services/billing/dues.js");
const settings = await import("../../../server/services/billing/billingSettings.js");
const requests = await import("../../../server/services/billing/billingRequests.js");
const credit = await import("../../../server/services/billing/creditLimitRequests.js");
const visitLines = await import("../../../server/services/billing/visitLines.js");
const { billingDashboard } = await import("../../../server/services/billing/dashboard.js");
const { dashboardWorkbook } = await import("../../../server/services/billing/dashboardExport.js");
const { shiftCollections } = await import("../../../server/services/billing/shiftCollections.js");
const { collectionsWorkbook } =
  await import("../../../server/services/billing/shiftCollectionsExport.js");

const tag = newTag();
const coordinator = { actorId: USERS.coordinator.id, ip: "10.9.40.8", role: "coordinator" };
let ids;
let story;

const setLimit = (rupees) => settings.updateSettings({ pay_later_limit: rupees }, admin, db);

const failure = (promise) =>
  promise.then(
    () => null,
    (error) => error,
  );

const collections = (extra = {}, ctx = desk) =>
  shiftCollections({ from: ids.day, to: ids.day, ...extra }, ctx, db, { today: ids.day });

const rowOf = async (patientId, extra, ctx) =>
  (await collections(extra, ctx)).patients.rows.find((row) => row.patient_id === patientId);

const board = async () =>
  (
    await billingDashboard({ period: "day", from: ids.day, to: ids.day }, db, {
      today: ids.day,
    })
  ).total;

const finalise = async (billId) => {
  const bill = await bills.readBill(billId, db);
  return bills.finaliseBill(billId, { version: bill.version, pay_later: true }, desk, db);
};

async function draftOn(visit) {
  const draft = await bills.openDraft(visit, desk, db);
  await bills.addLine(draft.id, { item_id: ids.brace }, desk, db);
  await bills.setCategory(draft.id, { category: ids.pensioner }, desk, db);
  return bills.readBill(draft.id, db);
}

async function draftOnEarlierDay(label, daysAgo) {
  const { visit, appointment } = await extraVisit(ids, label);
  await query(`UPDATE appointments SET patient_id = $2 WHERE id = $1`, [
    appointment,
    story.patientId,
  ]);
  await query(
    `UPDATE giniflow_visits SET patient_id = $2, visit_date = visit_date - $3::int WHERE id = $1`,
    [visit, story.patientId, daysAgo],
  );
  return draftOn(visit);
}

const pricedOrder = async (visit, tests) => {
  const total = tests.reduce((sum, t) => sum + t.price, 0);
  const order = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      sample_status, kind)
     VALUES ($1, 'today', 'pending', $2, 'payment_pending', 'lab') RETURNING id`,
    [visit, total],
  );
  for (const t of tests) {
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, $3)`,
      [order.id, t.name, t.price],
    );
  }
  return order.id;
};

const readBook = async (buffer) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook;
};

test.describe.serial("P4-46 pay later as patient credit", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await setLimit("");
    await openDeskShift(0);
  });

  test.afterAll(async () => {
    await setLimit("");
    await tearDown(ids);
    await dropShifts();
  });

  test("1. with no limit set, pay later works for any amount and asking is refused", async () => {
    const { bill } = await finalBill(ids, "Free", [{ item: ids.brace, quantity: 1 }], {
      payLater: true,
    });
    const state = await credit.patientCredit(bill.patient_id, db);
    expect(state).toMatchObject({ limit: null, room: null, owed: bill.totals.payable });
    const asked = await failure(
      credit.askCreditLimit(bill.patient_id, { amount: 9999, reason: "More" }, desk, db),
    );
    expect(asked.status).toBe(409);
  });

  test("2. a pay later bill opens the lab and shows as due, not as collected", async () => {
    const netBefore = (await collections()).total;
    const boardBefore = await board();
    const { visit, bill: draft } = await draftWith(ids, "Story", [{ item: ids.hba1c }]);
    const order = await pricedOrder(visit, [{ name: ids.hba1cName, price: 250 }]);
    await visitLines.linesForOrder(
      visit,
      { labOrderId: order, testNames: [ids.hba1cName] },
      desk,
      db,
    );
    const ready = await bills.readBill(draft.id, db);
    await setLimit(ready.totals.payable / 100);
    const bill = await finalise(draft.id);
    const due = bill.totals.payable;
    story = { visit, patientId: bill.patient_id, billId: bill.id, order, due };

    expect(
      await one(`SELECT payment_status FROM giniflow_lab_orders WHERE id = $1`, [order]),
    ).toEqual({ payment_status: "paid" });
    const row = await rowOf(bill.patient_id);
    expect(row).toMatchObject({
      net: 0,
      cash: 0,
      pay_later_credit: due,
      pay_later_received: 0,
      receipts: [],
      taken_by: [],
    });
    expect(row.bills.map((b) => b.bill_no)).toEqual([bill.bill_no]);
    const after = (await collections()).total;
    expect(after.net).toBe(netBefore.net);
    expect(after.payments).toBe(netBefore.payments);
    expect(after.patients).toBe(netBefore.patients);
    expect(after.pay_later_credit - netBefore.pay_later_credit).toBe(due);
    const boardAfter = await board();
    expect(boardAfter.collected).toBe(boardBefore.collected);
    expect(boardAfter.pay_later_credit - boardBefore.pay_later_credit).toBe(due);
  });

  test("3. the next bill over the limit is refused with the figures, and nothing is finalised", async () => {
    const draft = await draftOn(story.visit);
    story.next = draft.id;
    story.nextDue = draft.totals.payable;
    const refused = await failure(finalise(draft.id));
    expect(refused).toMatchObject({ status: 409, code: "pay_later_limit" });
    expect(refused.message).toContain("pay later limit");
    expect((await bills.readBill(draft.id, db)).status).toBe("draft");
  });

  test("4. the desk asks once, cannot approve its own request, and a rejection changes nothing", async () => {
    const needed = (story.due + story.nextDue) / 100;
    const ask = () =>
      credit.askCreditLimit(
        story.patientId,
        { amount: needed, reason: "Regular patient", bill_id: story.next },
        desk,
        db,
      );
    const first = await ask();
    expect(first.credit_limit).toMatchObject({ asked: needed * 100, owed: story.due });
    expect((await failure(ask())).status).toBe(409);
    expect((await failure(requests.approveRequest(first.id, {}, desk, db))).status).toBe(409);
    await requests.rejectRequest(first.id, { note: "Collect first" }, admin, db);
    expect((await failure(finalise(story.next))).code).toBe("pay_later_limit");
    const inbox = await requests.searchRequests({ kind: "credit_limit", q: tag }, db);
    expect(inbox.rows.map((r) => r.status)).toEqual(["rejected"]);
    story.request = await ask();
  });

  test("5. an approved extra limit lets this patient through and nobody else", async () => {
    const approved = await requests.approveRequest(
      story.request.id,
      { note: "Fine this month" },
      admin,
      db,
    );
    expect(approved.status).toBe("approved");
    const second = await finalise(story.next);
    expect(second.status).toBe("final");
    expect(await credit.patientCredit(story.patientId, db)).toMatchObject({ room: 0 });

    const { bill: other } = await draftWith(ids, "Other", [
      { item: ids.brace },
      { item: ids.hba1c },
    ]);
    expect(other.totals.payable).toBeGreaterThan(story.due);
    expect((await failure(finalise(other.id))).code).toBe("pay_later_limit");
  });

  test("6. paying in parts lowers the due and shows as pay later received, counted once in net", async () => {
    const before = (await collections()).total;
    const boardBefore = await board();
    await payOn(story.billId, [{ mode: "cash", amount: 100 }]);
    expect(await rowOf(story.patientId)).toMatchObject({
      cash: 10000,
      net: 10000,
      pay_later_received: 10000,
      pay_later_credit: story.due + story.nextDue - 10000,
    });
    await payOn(story.billId, [
      { mode: "upi", amount: story.due / 100 - 100, reference: `U-${tag}`, upi_app: "bharatpe" },
    ]);
    const row = await rowOf(story.patientId);
    expect(row).toMatchObject({
      net: story.due,
      pay_later_received: story.due,
      pay_later_credit: story.nextDue,
    });
    expect(row.receipts.every((receipt) => receipt.pay_later)).toBe(true);
    const after = (await collections()).total;
    expect(after.net - before.net).toBe(story.due);
    expect(after.pay_later_received - before.pay_later_received).toBe(story.due);
    const boardAfter = await board();
    expect(boardAfter.collected - boardBefore.collected).toBe(story.due);
    expect(boardAfter.pay_later_received - boardBefore.pay_later_received).toBe(story.due);
    expect(boardBefore.pay_later_credit - boardAfter.pay_later_credit).toBe(story.due);
    const { rows } = await query(
      `SELECT payment_status FROM giniflow_lab_orders o
        JOIN giniflow_visits v ON v.id = o.visit_id WHERE v.patient_id = $1`,
      [story.patientId],
    );
    expect(rows).toEqual([{ payment_status: "paid" }]);
  });

  test("7. collections, the dashboard and the dues list agree on what is due", async () => {
    const listed = await dues.duesToday(db);
    const later = listed.rows
      .filter((row) => row.pay_later)
      .reduce((sum, row) => sum + row.outstanding, 0);
    expect((await collections({}, admin)).total.pay_later_credit).toBe(later);
    expect((await board()).pay_later_credit).toBe(later);
    const found = await dues.duesToday(db, { all: true, q: `Story ${tag}` });
    expect(found.rows.every((row) => row.patient.id === story.patientId)).toBe(true);
    expect(found.totals.outstanding).toBe(story.nextDue);
  });

  test("8. removing the extra limit brings the usual one back without touching the dues", async () => {
    const after = await credit.removeExtraLimit(
      story.patientId,
      { note: "Month is over" },
      admin,
      db,
    );
    expect(after).toMatchObject({ extra: null, owed: story.nextDue });
    expect(after.limit).toBe(after.standard);
    expect(
      (await failure(credit.removeExtraLimit(story.patientId, { note: "x" }, admin, db))).status,
    ).toBe(409);
  });

  test("9. an edit that raises a pay later bill past the limit is refused; a paid-for one is not", async () => {
    await setLimit("");
    const { bill } = await finalBill(ids, "Edit", [{ item: ids.brace }], { payLater: true });
    await setLimit(bill.totals.payable / 100);
    await billEdit.startEdit(bill.id, { version: bill.version }, desk, db);
    const open = await bills.readBill(bill.id, db);
    await bills.addLine(open.id, { item_id: ids.hba1c }, desk, db);
    const raised = await bills.readBill(bill.id, db);
    const save = async () =>
      billEdit.saveEdit(
        bill.id,
        { version: (await bills.readBill(bill.id, db)).version, reason: "Test added" },
        desk,
        db,
      );
    expect((await failure(save())).code).toBe("pay_later_limit");
    await setLimit(raised.totals.payable / 100);
    await save();
    expect((await rowOf(bill.patient_id)).pay_later_credit).toBe(raised.totals.payable);
  });

  test("10. money taken with the bill is not pay later received, and deposit money is not new money", async () => {
    await setLimit("");
    const { bill } = await finalBill(ids, "Part", [{ item: ids.brace }], {
      pay: [{ mode: "cash", amount: 50 }],
      payLater: true,
    });
    expect(await rowOf(bill.patient_id)).toMatchObject({
      cash: 5000,
      pay_later_received: 0,
      pay_later_credit: bill.totals.payable - 5000,
    });
    await deposits.receiveDeposit(
      bill.patient_id,
      { mode: "cash", amount: 100, note: "Advance" },
      desk,
      db,
    );
    await payOn(bill.id, [{ mode: "deposit", amount: 100 }]);
    expect(await rowOf(bill.patient_id)).toMatchObject({
      cash: 15000,
      net: 15000,
      pay_later_received: 0,
      pay_later_credit: bill.totals.payable - 15000,
    });
  });

  test("11. a refund of the whole pay later bill clears its due", async () => {
    const { bill } = await finalBill(ids, "Back", [{ item: ids.brace }], { payLater: true });
    await refundApproved(bill.id, "whole");
    expect(await credit.patientCredit(bill.patient_id, db)).toMatchObject({ owed: 0 });
    expect((await rowOf(bill.patient_id))?.pay_later_credit ?? 0).toBe(0);
  });

  test("12. two desks cannot both use the same room", async () => {
    const drafts = [await draftOnEarlierDay("Ago1", 3), await draftOnEarlierDay("Ago2", 4)];
    const { owed } = await credit.patientCredit(story.patientId, db);
    await setLimit((owed + drafts[0].totals.payable) / 100);
    const answers = await Promise.all(drafts.map((draft) => failure(finalise(draft.id))));
    expect(answers.filter((answer) => answer === null)).toHaveLength(1);
    expect(answers.find(Boolean).code).toBe("pay_later_limit");
  });

  test("13. a receptionist sees only the pay later bills they made", async () => {
    const mine = await rowOf(story.patientId);
    expect(mine.pay_later_credit).toBeGreaterThan(0);
    expect((await collections({}, coordinator)).total.pay_later_credit).toBe(0);
    expect(await rowOf(story.patientId, {}, coordinator)).toBeUndefined();
    const only = await collections({ kind: "pay_later" });
    expect(only.patients.rows.every((r) => r.pay_later_credit || r.pay_later_received)).toBe(true);
  });

  test("14. due is only an unpaid bill that is not final; pay later moves it to credit", async () => {
    await setLimit("");
    const { bill: draft } = await draftWith(ids, "Draft", [{ item: ids.brace }]);
    const inDue = async (show) =>
      (await dues.duesToday(db, { show })).rows.some((row) => row.bill_id === draft.id);
    await query(`UPDATE bills SET saved_at = NULL WHERE id = $1`, [draft.id]);
    expect(await inDue("due")).toBe(false);
    const saved = await bills.saveDraft(draft.id, desk, db);
    const payable = saved.totals.payable;
    expect(await rowOf(draft.patient_id)).toMatchObject({
      net: 0,
      due: payable,
      pay_later_credit: 0,
    });
    expect(await inDue("due")).toBe(true);
    expect(await inDue("pay_later")).toBe(false);
    const before = (await collections()).total;
    await finalise(draft.id);
    expect(await rowOf(draft.patient_id)).toMatchObject({
      net: 0,
      due: 0,
      pay_later_credit: payable,
    });
    expect(await inDue("due")).toBe(false);
    expect(await inDue("pay_later")).toBe(true);
    const after = (await collections()).total;
    expect(before.due - after.due).toBe(payable);
    expect(after.pay_later_credit - before.pay_later_credit).toBe(payable);
    expect(after.net).toBe(before.net);
    const paying = await draftWith(ids, "Paid", [{ item: ids.brace }]);
    await bills.saveDraft(paying.bill.id, desk, db);
    const only = await collections({ kind: "due" });
    expect(only.patients.rows.every((row) => row.due > 0)).toBe(true);
    expect(only.patients.rows.some((row) => row.patient_id === paying.bill.patient_id)).toBe(true);
  });

  test("15. both Excel files carry the two columns", async () => {
    const file = await collectionsWorkbook({ from: ids.day, to: ids.day }, desk, db, {
      today: ids.day,
    });
    const headers = (await readBook(file.buffer)).getWorksheet("Patients").getRow(1).values;
    expect(headers).toContain("Pay later received (in Net)");
    expect(headers).toContain("Pay later credit (not collected)");
    expect(headers).toContain("Due (bill not finalised)");
    const mis = await dashboardWorkbook({ period: "day", from: ids.day, to: ids.day }, db);
    const text = [];
    (await readBook(mis.buffer ?? mis)).eachSheet((sheet) =>
      sheet.eachRow((row) => text.push(...row.values.filter((v) => typeof v === "string"))),
    );
    expect(text).toContain("Pay later credit");
    expect(text).toContain("Pay later received");
  });
});
