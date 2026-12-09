import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { CONSULTANTS, USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const payments = await import("../../../server/services/billing/payments.js");
const requests = await import("../../../server/services/billing/billingRequests.js");
const visitLines = await import("../../../server/services/billing/visitLines.js");
const { cancelTest } = await import("../../../server/services/giniflow/testCancel.js");

const db = getPool();
const tag = newTag();
const admin = { actorId: USERS.admin.id, ip: "10.9.4.41", role: USERS.admin.role };
const doctor = { actorId: CONSULTANTS.banshali.id, role: "consultant" };
let ids;

const order = async (visit, name) => {
  const row = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      sample_status, kind, ordered_by)
     VALUES ($1, 'today', 'pending', 250, 'payment_pending', 'lab', $2) RETURNING id`,
    [visit, CONSULTANTS.banshali.id],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, 250)`,
    [row.id, name],
  );
  return row.id;
};

const payAndFinalise = async (billId) => {
  const ready = await bills.setCategory(billId, { category: ids.paid }, desk, db);
  const paid = await payments.takePayments(
    billId,
    {
      version: ready.version,
      mode: "card",
      amount: 250,
      reference: `R41-${tag}-${billId.slice(0, 6)}`,
    },
    desk,
    db,
  );
  return bills.finaliseBill(billId, { version: paid.version }, desk, db);
};

const repeatRequests = (visit) =>
  query(
    `SELECT id, status, reason, requested_by, bill_id FROM billing_requests
      WHERE kind = 'repeat_item' AND visit_id = $1 ORDER BY requested_at`,
    [visit],
  ).then((result) => result.rows);

const orderMoney = (id) =>
  one(`SELECT payment_status, amount_paid FROM giniflow_lab_orders WHERE id = $1`, [id]);

test.describe.serial("P4-41 a test ordered again after it was paid is a repeat", () => {
  let paidVisit;
  let firstBill;
  let secondOrder;

  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. an order placed before payment still goes on the bill and is paid by it", async () => {
    const { visit } = await extraVisit(ids, "Before", { healthray: false });
    const first = await order(visit, ids.hba1cName);
    const result = await visitLines.linesForOrder(
      visit,
      { labOrderId: first, testNames: [ids.hba1cName] },
      doctor,
      db,
    );
    expect(result).toMatchObject({ added: [ids.hba1cName], repeats: [] });
    const final = await payAndFinalise(result.bill_id);
    expect(final.status).toBe("final");
    expect(await orderMoney(first)).toMatchObject({ payment_status: "paid" });
    expect(await repeatRequests(visit)).toEqual([]);
    paidVisit = visit;
    firstBill = final;
  });

  test("2. the same test ordered after that bill was paid raises a repeat request and adds no line", async () => {
    secondOrder = await order(paidVisit, ids.hba1cName);
    const result = await visitLines.linesForOrder(
      paidVisit,
      { labOrderId: secondOrder, testNames: [ids.hba1cName] },
      doctor,
      db,
    );
    expect(result).toMatchObject({ added: [], repeats: [ids.hba1cName] });
    const raised = await repeatRequests(paidVisit);
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({
      status: "pending",
      requested_by: CONSULTANTS.banshali.id,
      bill_id: firstBill.id,
    });
    expect(raised[0].reason).toMatch(
      new RegExp(
        `^Ordered again by ${CONSULTANTS.banshali.name} at \\d{2}:\\d{2} — already billed today on ${firstBill.bill_no.replace(/[/]/g, "\\/")}$`,
      ),
    );
    const lines = await query(`SELECT id FROM bill_lines WHERE lab_order_id = $1 AND is_live`, [
      secondOrder,
    ]);
    expect(lines.rows).toEqual([]);
    expect(await orderMoney(secondOrder)).toMatchObject({ payment_status: "pending" });
  });

  test("3. ordering it again while the request waits does not raise a second request", async () => {
    await visitLines.linesForOrder(
      paidVisit,
      { labOrderId: secondOrder, testNames: [ids.hba1cName] },
      doctor,
      db,
    );
    expect(await repeatRequests(paidVisit)).toHaveLength(1);
  });

  test("4. once an admin approves, the desk adds it, it links to the new order and paying it clears the order", async () => {
    const [request] = await repeatRequests(paidVisit);
    await requests.approveRequest(request.id, {}, admin, db);
    const draft = await bills.openDraft(paidVisit, desk, db);
    const added = await bills.addLine(
      draft.id,
      { item_id: ids.hba1c, repeat_request_id: request.id },
      desk,
      db,
    );
    const line = added.lines.find((entry) => entry.repeat_request_id === request.id);
    expect(line).toMatchObject({ lab_order_id: secondOrder });
    await payAndFinalise(draft.id);
    expect(await orderMoney(secondOrder)).toMatchObject({ payment_status: "paid" });
    expect((await repeatRequests(paidVisit))[0].status).toBe("used");
  });

  test("5. a test already done in the morning (from the lab report) and ordered later raises a repeat when the counter opens", async () => {
    const { visit } = await extraVisit(ids, "Morning", { healthray: false });
    const draft = await bills.openDraft(visit, desk, db);
    await bills.addLine(draft.id, { item_id: ids.hba1c, source: "lab_case" }, desk, db);
    const morning = await payAndFinalise(draft.id);
    const later = await order(visit, ids.hba1cName);
    const opened = await visitLines.settleOrdersOnPaidBills(visit, desk, db);
    expect(opened.linked).toEqual([]);
    const raised = await repeatRequests(visit);
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({ status: "pending", bill_id: morning.id });
    const lines = await query(`SELECT id FROM bill_lines WHERE lab_order_id = $1`, [later]);
    expect(lines.rows).toEqual([]);
    expect(await orderMoney(later)).toMatchObject({ payment_status: "pending" });
  });

  test("6. an order placed before the bill is still paid by that bill", async () => {
    const { visit } = await extraVisit(ids, "Adopt", { healthray: false });
    const early = await order(visit, ids.hba1cName);
    const draft = await bills.openDraft(visit, desk, db);
    await bills.addLine(draft.id, { item_id: ids.hba1c }, desk, db);
    await payAndFinalise(draft.id);
    await visitLines.settleOrdersOnPaidBills(visit, desk, db);
    expect(await orderMoney(early)).toMatchObject({ payment_status: "paid" });
    expect(await repeatRequests(visit)).toEqual([]);
  });

  test("7. cancelling the re-ordered test at reception withdraws its waiting repeat request", async () => {
    const { visit } = await extraVisit(ids, "Cancel", { healthray: false });
    const first = await order(visit, ids.hba1cName);
    const billed = await visitLines.linesForOrder(
      visit,
      { labOrderId: first, testNames: [ids.hba1cName] },
      doctor,
      db,
    );
    await payAndFinalise(billed.bill_id);
    const again = await order(visit, ids.hba1cName);
    await visitLines.linesForOrder(
      visit,
      { labOrderId: again, testNames: [ids.hba1cName] },
      doctor,
      db,
    );
    const target = (await visitLines.orderedTestsForVisit(visit, db)).find(
      (entry) => entry.orderId === again,
    );
    expect(target).toMatchObject({ orderedBy: CONSULTANTS.banshali.name });
    await cancelTest(
      {
        target: { orderId: again, testId: target.testId },
        reason: "patient_declined",
        source: "reception",
        stationLabel: "reception",
        actorId: USERS.admin.id,
        actorRole: "reception",
      },
      db,
    );
    expect((await repeatRequests(visit))[0].status).toBe("withdrawn");
    const left = await visitLines.orderedTestsForVisit(visit, db);
    expect(left.some((entry) => entry.orderId === again)).toBe(false);
    expect(await orderMoney(first)).toMatchObject({ payment_status: "paid" });
  });

  test("8. a test paid at the desk before it was ordered is paid for when the order comes", async () => {
    const { visit } = await extraVisit(ids, "Advance", { healthray: false });
    const draft = await bills.openDraft(visit, desk, db);
    await bills.addLine(draft.id, { item_id: ids.hba1c }, desk, db);
    const advance = await payAndFinalise(draft.id);
    const later = await order(visit, ids.hba1cName);
    const result = await visitLines.linesForOrder(
      visit,
      { labOrderId: later, testNames: [ids.hba1cName] },
      doctor,
      db,
    );
    expect(result.repeats).toEqual([]);
    expect(await orderMoney(later)).toMatchObject({ payment_status: "paid" });
    expect(await repeatRequests(visit)).toEqual([]);
    const line = await one(`SELECT bill_id, lab_order_id FROM bill_lines WHERE lab_order_id = $1`, [
      later,
    ]);
    expect(line.bill_id).toBe(advance.id);

    const again = await order(visit, ids.hba1cName);
    await visitLines.settleOrdersOnPaidBills(visit, desk, db);
    expect(await repeatRequests(visit)).toHaveLength(1);
    expect(await orderMoney(again)).toMatchObject({ payment_status: "pending" });
  });

  test("9. a rejected repeat is not raised again when the counter reopens the patient", async () => {
    const { visit } = await extraVisit(ids, "Reject", { healthray: false });
    const draft = await bills.openDraft(visit, desk, db);
    await bills.addLine(draft.id, { item_id: ids.hba1c, source: "lab_case" }, desk, db);
    await payAndFinalise(draft.id);
    await order(visit, ids.hba1cName);
    await visitLines.settleOrdersOnPaidBills(visit, desk, db);
    const [request] = await repeatRequests(visit);
    await requests.rejectRequest(request.id, { note: "by mistake" }, admin, db);
    await visitLines.settleOrdersOnPaidBills(visit, desk, db);
    const after = await repeatRequests(visit);
    expect(after).toHaveLength(1);
    expect(after[0].status).toBe("rejected");
  });
});
