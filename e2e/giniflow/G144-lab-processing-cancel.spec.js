import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { db, dropShifts, openDeskShift, prepareCategory } from "../billing/phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
await import("../../server/services/giniflow/board.js");
const bills = await import("../../server/services/billing/bills.js");
const payments = await import("../../server/services/billing/payments.js");
const visitLines = await import("../../server/services/billing/visitLines.js");
const billing = await import("../../server/services/billing/billingRequests.js");
const refundBoard = await import("../../server/services/billing/refundBoard.js");
const requests = await import("../../server/services/giniflow/cancelRequests.js");
const { billSuppressor } = await import("../../server/services/giniflow/testCancel.js");
const lab = await import("../../server/services/giniflow/labStation.js");

const tag = newTag();
const labCtx = { actorId: USERS.lab_admin.id, role: "lab_admin", ip: "10.9.144.1" };
const admin = { actorId: USERS.admin.id, role: "admin", ip: "10.9.144.2", canDecide: true };
const reception = { actorId: USERS.reception.id, role: "reception", ip: "10.9.144.3" };
let ids;
let seq = 0;
let autoAddBefore;

const checkIn = async (visit) => {
  await query(`UPDATE giniflow_visits SET current_status = 'checked_in' WHERE id = $1`, [visit]);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role) VALUES ($1, 'checked_in', 'system')`,
    [visit],
  );
};

async function orderOn(visit, tests) {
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
  const raised = await visitLines.linesForOrder(
    visit,
    { labOrderId: order.id, testNames: tests.map((t) => t.name) },
    desk,
    db,
  );
  return { order: order.id, bill: raised.bill_id };
}

async function settle(billId, { finalise = true } = {}) {
  const ready = await bills.setCategory(billId, { category: ids.pensioner }, desk, db);
  await payments.takePayments(
    ready.id,
    { version: ready.version, payments: [{ mode: "cash", amount: ready.totals.payable / 100 }] },
    desk,
    db,
  );
  if (!finalise) return;
  const fresh = await bills.readBill(ready.id, db);
  await bills.finaliseBill(ready.id, { version: fresh.version }, desk, db);
}

async function paidOrder(label, { tests, status = "sample_collected", finalise = true } = {}) {
  const made = await extraVisit(ids, label);
  const wanted = tests ?? [{ name: ids.hba1cName, price: 250 }];
  await checkIn(made.visit);
  const o = await orderOn(made.visit, wanted);
  await settle(o.bill, { finalise });
  await query(`UPDATE giniflow_lab_orders SET sample_status = $2 WHERE id = $1`, [o.order, status]);
  return { ...made, ...o, name: `P4 ${label} ${ids.tag}` };
}

async function insertCase(made, caseNo, tests) {
  seq += 1;
  await query(
    `INSERT INTO lab_cases (case_no, patient_case_no, case_uid, lab_case_id, patient_id,
                            appointment_id, test_names, case_date, case_status, raw_list_json)
     VALUES ($1, $1, $1, $2, $3, $4, $5, $6::date, 'Registered', '{}'::jsonb)`,
    [caseNo, 944000 + seq, made.patient, made.appointment, tests, ids.day],
  );
}

const caseAction = (caseNo, action) =>
  query(
    `INSERT INTO giniflow_lab_case_actions (case_no, action, actor_role, actor_id)
     VALUES ($1, $2, 'lab', $3)`,
    [caseNo, action, USERS.lab_admin.id],
  );

async function billedCase(label, { tests, items, finalise = true, action = "sample_taken" } = {}) {
  const made = await extraVisit(ids, label);
  const caseNo = `G144-${label}-${tag}`;
  await insertCase(made, caseNo, tests ?? [ids.hba1cName, ids.lipidName]);
  const draft = await bills.openDraft(made.visit, desk, db);
  const billId = draft.bill?.id ?? draft.id;
  for (const item of items ?? [ids.hba1c, ids.lipid]) {
    await bills.addLine(billId, { item_id: item, source: "lab_case" }, desk, db);
  }
  await settle(billId, { finalise });
  if (action) await caseAction(caseNo, action);
  await checkIn(made.visit);
  return { ...made, caseNo, bill: billId, name: `P4 ${label} ${tag}` };
}

async function post(role, path, data) {
  const api = await apiAs(role);
  const response = await api.post(path, { data });
  const body = await response.json();
  await api.dispose();
  return { status: response.status(), body };
}

const cancelOrder = (o, { role = "lab_admin", room = "processing", ...extra } = {}) =>
  post(role, `/api/giniflow/stations/lab/${o.order}/cancel-test`, {
    reason: "patient_declined",
    ...(room ? { room } : {}),
    ...extra,
  });

const cancelCase = (made, { room = "processing", testName, caseNos } = {}) =>
  post("lab_admin", `/api/giniflow/stations/lab/case/cancel-test`, {
    reason: "patient_declined",
    caseNos: caseNos ?? [made.caseNo],
    patientId: made.patient,
    date: ids.day,
    ...(testName ? { testName } : {}),
    ...(room ? { room } : {}),
  });

const orderExists = async (id) =>
  Boolean(await one(`SELECT 1 AS here FROM giniflow_lab_orders WHERE id = $1`, [id]));

const caseCancelled = async (caseNo) =>
  Boolean(
    await one(
      `SELECT 1 AS here FROM giniflow_lab_case_actions WHERE case_no = $1 AND action = 'cancelled'`,
      [caseNo],
    ),
  );

const refundsOn = async (billId) =>
  (
    await query(
      `SELECT id, status, reason, refund_lines FROM billing_requests
        WHERE kind = 'refund' AND bill_id = $1 ORDER BY created_at`,
      [billId],
    )
  ).rows;

const refundedItems = async (refund) =>
  (
    await query(`SELECT service_item_id FROM bill_lines WHERE id = ANY($1::uuid[])`, [
      (refund.refund_lines || []).map((l) => l.line_id),
    ])
  ).rows
    .map((r) => r.service_item_id)
    .sort();

const queueOrder = async (room, orderId) => {
  const data = await lab.getLabQueue(ids.day, null, db, { room });
  return Object.values(data)
    .filter(Array.isArray)
    .flat()
    .find((row) => row.orderId === orderId);
};

const queueCase = async (room, caseNo) => {
  const data = await lab.getLabQueue(ids.day, null, db, { room });
  return (data.healthray || [])
    .flatMap((row) => row.caseList || [])
    .find((c) => c.caseNo === caseNo);
};

test.describe.serial("G144 lab processing room: cancel directly and refund at reception", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(0);
    autoAddBefore = (await one(`SELECT auto_add_lab_case_tests FROM billing_settings`))
      .auto_add_lab_case_tests;
    await query(`UPDATE billing_settings SET auto_add_lab_case_tests = TRUE`);
    ids.lipidName = `P4 Lipid ${tag}`;
    const catalog = await one(
      `INSERT INTO giniflow_test_catalog (test_name, price, category) VALUES ($1, 350, 'lab')
       RETURNING id`,
      [ids.lipidName],
    );
    ids.lipid = (
      await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, test_catalog_id)
         VALUES ($1, $2, $3, 350, 'test', $4) RETURNING id`,
        [`P4-LP-${tag}`, `Lipid ${tag}`, ids.subgroup, catalog.id],
      )
    ).id;
  });

  test.afterAll(async () => {
    await query(`UPDATE billing_settings SET auto_add_lab_case_tests = $1`, [autoAddBefore]);
    await query(
      `DELETE FROM billing_requests WHERE kind = 'test_cancel'
          AND visit_id IN (SELECT v.id FROM giniflow_visits v JOIN patients p ON p.id = v.patient_id
                            WHERE p.name LIKE $1)`,
      [`%${tag}`],
    );
    await query(`DELETE FROM giniflow_lab_case_actions WHERE case_no LIKE $1`, [`G144-%-${tag}%`]);
    await query(`DELETE FROM lab_cases WHERE case_no LIKE $1`, [`G144-%-${tag}%`]);
    await tearDown(ids);
    await query(`DELETE FROM giniflow_test_catalog WHERE test_name = $1`, [`P4 Lipid ${tag}`]);
    await dropShifts();
  });

  test("1. every bench status cancels at once and raises the refund", async () => {
    for (const status of ["sample_collected", "sample_sent", "sample_received", "processing"]) {
      const o = await paidOrder(`Bench${status.replace(/_/g, "")}`, { status });
      expect((await queueOrder("processing", o.order))?.canCancel, status).toBe(true);
      const { status: code, body } = await cancelOrder(o);
      expect(code, body.error).toBe(200);
      expect(body.refunds[0]).toMatchObject({ status: "raised", due: 25000 });
      expect(await orderExists(o.order)).toBe(false);
      const [refund] = await refundsOn(o.bill);
      expect(refund.status).toBe("pending");
      expect(refund.reason).toContain(
        `Cancelled at the lab processing station by ${USERS.lab_admin.name}`,
      );
    }
  });

  test("2. results, a report, a drawing sample or a waiting request refuse the cancel", async () => {
    for (const status of ["results_ready", "uploaded"]) {
      const o = await paidOrder(`Out${status.replace(/_/g, "")}`, { status });
      const { status: code, body } = await cancelOrder(o);
      expect(code).toBe(409);
      expect(body.error).toBe("The results are already out — it cannot be cancelled");
      expect(await orderExists(o.order)).toBe(true);
    }
    const drawing = await paidOrder("OutDrawing", { status: "drawing" });
    expect((await cancelOrder(drawing)).body.error).toBe(
      "The sample is being drawn — cancel the start first",
    );
    const reported = await paidOrder("OutReport", { status: "processing" });
    await query(`UPDATE giniflow_lab_orders SET report_file_url = 'x.pdf' WHERE id = $1`, [
      reported.order,
    ]);
    expect((await cancelOrder(reported)).status).toBe(409);
    expect((await queueOrder("processing", reported.order))?.canCancel).toBe(false);

    const held = await paidOrder("OutHeld");
    await requests.raiseCancelRequest(
      { target: { orderId: held.order }, reason_code: "duplicate" },
      labCtx,
      db,
    );
    const refused = await cancelOrder(held);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("Cancellation requested — waiting for admin");
    expect((await queueOrder("processing", held.order))?.canCancel).toBe(false);
  });

  test("3. only the processing room may do it; collection behaves as before", async () => {
    const o = await paidOrder("RoomGate");
    expect((await cancelOrder(o, { role: "lab" })).status).toBe(403);
    for (const options of [
      { role: "lab", room: null },
      { role: "lab", room: "collection" },
      { room: "collection" },
      { room: null },
    ]) {
      const { status, body } = await cancelOrder(o, options);
      expect(status, JSON.stringify(options)).toBe(409);
      expect(body.error).toBe("The sample is already taken — it cannot be cancelled");
    }
    expect((await queueOrder("collection", o.order))?.canCancel).toBe(false);
    expect(await orderExists(o.order)).toBe(true);
    expect(await refundsOn(o.bill)).toEqual([]);
  });

  test("4. a paid draft is made final and refunded", async () => {
    const o = await paidOrder("Draft", { finalise: false });
    const { status, body } = await cancelOrder(o);
    expect(status, body.error).toBe(200);
    expect(body.refunds[0].status).toBe("raised");
    expect((await bills.readBill(o.bill, db)).status).toBe("final");
  });

  test("5. admin approves and the refund reaches reception to pay", async () => {
    const o = await paidOrder("Payout");
    const { body } = await cancelOrder(o);
    const approved = await billing.approveRequest(body.refunds[0].request_id, {}, admin, db);
    const board = await refundBoard.refundBoard({ q: `P4 Payout ${tag}` }, db);
    expect(board.groups.to_pay.map((row) => row.request_id)).toEqual([approved.id]);
    const note = approved.credit_note;
    await payments.payOut(
      note.id,
      { version: note.version, payments: [{ mode: "cash", amount: 250 }] },
      reception,
      db,
    );
    const after = await refundBoard.refundBoard({ q: `P4 Payout ${tag}` }, db);
    expect(after.groups.paid.map((row) => row.request_id)).toEqual([approved.id]);
  });

  test("6. a collected HealthRay case cancels whole and asks every line back", async () => {
    const made = await billedCase("Whole");
    expect((await queueCase("processing", made.caseNo))?.canCancel).toBe(true);
    expect((await queueCase("collection", made.caseNo))?.canCancel).toBe(false);
    const before = await cancelCase(made, { room: "collection" });
    expect(before.status).toBe(409);
    const { status, body } = await cancelCase(made);
    expect(status, body.error).toBe(200);
    expect(body.refunds[0]).toMatchObject({ status: "raised", due: 60000 });
    expect(await caseCancelled(made.caseNo)).toBe(true);
    const [refund] = await refundsOn(made.bill);
    expect(await refundedItems(refund)).toEqual([ids.hba1c, ids.lipid].sort());
    const skip = await billSuppressor(db, made.visit);
    expect(skip({ kind: "lab", testName: ids.hba1cName, line: null })).toBe(true);
    expect(await queueCase("processing", made.caseNo)).toBeUndefined();
  });

  test("7. one test, then the last test, each raise their own refund", async () => {
    const made = await billedCase("Parts");
    const first = await cancelCase(made, { testName: ids.hba1cName });
    expect(first.status, first.body.error).toBe(200);
    expect(first.body.wholeCase).toBe(false);
    const [asked] = await refundsOn(made.bill);
    expect(await refundedItems(asked)).toEqual([ids.hba1c]);
    await billing.approveRequest(asked.id, {}, admin, db);
    const last = await cancelCase(made, { testName: ids.lipidName });
    expect(last.status, last.body.error).toBe(200);
    expect(last.body.wholeCase).toBe(true);
    expect(last.body.refunds[0]).toMatchObject({ status: "raised", due: 35000 });
    const all = await refundsOn(made.bill);
    expect(await refundedItems(all[1])).toEqual([ids.lipid]);
  });

  test("8. a paid draft case is made final and refunded", async () => {
    const made = await billedCase("CaseDraft", { finalise: false });
    const { status, body } = await cancelCase(made);
    expect(status, body.error).toBe(200);
    expect(body.refunds[0].status).toBe("raised");
    expect((await bills.readBill(made.bill, db)).status).toBe("final");
    expect(await caseCancelled(made.caseNo)).toBe(true);
  });

  test("9. a case with a result, a waiting request or a drawing start is refused", async () => {
    const ready = await billedCase("Ready");
    await caseAction(ready.caseNo, "results_ready");
    const pdf = await billedCase("Pdf");
    await query(`UPDATE lab_cases SET pdf_storage_path = 'g144/x.pdf' WHERE case_no = $1`, [
      pdf.caseNo,
    ]);
    for (const made of [ready, pdf]) {
      const { status, body } = await cancelCase(made);
      expect(status).toBe(409);
      expect(body.error).toBe(`Case ${made.caseNo} already has results — it cannot be cancelled`);
      expect((await cancelCase(made, { testName: ids.hba1cName })).status).toBe(409);
      expect(await refundsOn(made.bill)).toEqual([]);
    }
    const drawing = await billedCase("Drawing", { action: "drawing_started" });
    expect((await cancelCase(drawing)).body.error).toBe(
      `The sample on case ${drawing.caseNo} is being drawn — cancel the start first`,
    );
    const held = await billedCase("CaseHeld");
    await requests.raiseCancelRequest(
      {
        target: { caseNo: held.caseNo, patientId: held.patient, date: ids.day },
        reason_code: "duplicate",
      },
      labCtx,
      db,
    );
    expect((await cancelCase(held)).body.error).toBe("Cancellation requested — waiting for admin");
    expect((await queueCase("processing", held.caseNo))?.canCancel).toBe(false);
    expect(await caseCancelled(held.caseNo)).toBe(false);
  });

  test("10. a test still on another live case keeps its bill line", async () => {
    const made = await billedCase("Twice");
    const other = `${made.caseNo}-B`;
    await insertCase(made, other, [ids.hba1cName]);
    const { status, body } = await cancelCase(made);
    expect(status, body.error).toBe(200);
    const [refund] = await refundsOn(made.bill);
    expect(await refundedItems(refund)).toEqual([ids.lipid]);
    expect(await caseCancelled(other)).toBe(false);
  });

  test("11. an order cancelled with its HealthRay case raises one refund", async () => {
    const o = await paidOrder("WithCase", {
      tests: [
        { name: ids.hba1cName, price: 250 },
        { name: ids.lipidName, price: 350 },
      ],
    });
    const caseNo = `G144-WithCase-${tag}`;
    await insertCase(o, caseNo, [ids.hba1cName, ids.lipidName]);
    await caseAction(caseNo, "sample_taken");
    const row = await queueOrder("processing", o.order);
    expect(row.cancellableCases.map((c) => c.caseNo)).toEqual([caseNo]);
    const { status, body } = await cancelOrder(o, { caseNos: [caseNo] });
    expect(status, body.error).toBe(200);
    expect(body.cases).toEqual([caseNo]);
    expect(body.refunds).toHaveLength(1);
    expect(body.refunds[0]).toMatchObject({ status: "raised", due: 60000 });
    expect(await refundsOn(o.bill)).toHaveLength(1);
    expect(await queueCase("processing", caseNo)).toBeUndefined();
  });

  test("12. cancelling the last pending order marks the results ready", async () => {
    const made = await extraVisit(ids, "Partial");
    await checkIn(made.visit);
    const done = await orderOn(made.visit, [{ name: ids.hba1cName, price: 250 }]);
    const pending = await orderOn(made.visit, [{ name: ids.lipidName, price: 350 }]);
    await settle(pending.bill);
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'uploaded' WHERE id = $1`, [
      done.order,
    ]);
    await query(
      `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role)
       VALUES ($1, 'sample', 'uploaded', 'lab')`,
      [done.order],
    );
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'processing' WHERE id = $1`, [
      pending.order,
    ]);
    await query(`UPDATE giniflow_visits SET results_status = 'partial' WHERE id = $1`, [
      made.visit,
    ]);
    const { status, body } = await cancelOrder(pending);
    expect(status, body.error).toBe(200);
    const visit = await one(`SELECT results_status FROM giniflow_visits WHERE id = $1`, [
      made.visit,
    ]);
    expect(visit.results_status).toBe("ready");
  });

  test("13. the processing page offers Cancel and shows the refund; collection does not", async ({
    page,
  }) => {
    const o = await paidOrder("Screen");
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab/collection");
    await page
      .getByRole("searchbox")
      .or(page.getByPlaceholder(/search/i))
      .first()
      .fill(o.name);
    await page.getByText(o.name).first().click();
    await expect(page.getByRole("button", { name: "Request urgent cancellation" })).toBeVisible();
    await expect(page.getByRole("button", { name: /✕ Cancel / })).toHaveCount(0);

    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(o.name).first().click();
    await expect(page.getByRole("button", { name: "Request urgent cancellation" })).toHaveCount(0);
    await page.getByRole("button", { name: `✕ Cancel ${ids.hba1cName}` }).click();
    const form = page.getByRole("form", { name: `Cancel ${ids.hba1cName}` });
    await expect(form).toContainText("₹250 to refund");
    await form.getByLabel("Reason").selectOption("patient_declined");
    await form.getByRole("button", { name: `Cancel ${ids.hba1cName}` }).click();
    await expect(page.getByText(/Refund request raised for ₹250/)).toBeVisible();
    expect(await orderExists(o.order)).toBe(false);
  });

  test("14. the processing page cancels a HealthRay case and shows the refund", async ({
    page,
  }) => {
    const made = await billedCase("CaseScreen");
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(made.name).first().click();
    await expect(page.getByRole("button", { name: "Request urgent cancellation" })).toHaveCount(0);
    await page.getByRole("button", { name: `✕ Cancel case ${made.caseNo}` }).click();
    const form = page.getByRole("form", { name: `Cancel case ${made.caseNo}` });
    await form.getByLabel("Reason").selectOption("patient_declined");
    await form.getByRole("button", { name: `Cancel case ${made.caseNo}` }).click();
    await expect(page.getByText(/Refund request raised for ₹600/)).toBeVisible();
    expect(await caseCancelled(made.caseNo)).toBe(true);
  });
});
