import { test, expect } from "@playwright/test";
import ExcelJS from "exceljs";
import { one, query } from "../../helpers/db.mjs";
import { tokensFor } from "../../helpers/auth.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { API_URL } from "../../setup/testEnv.mjs";
import { desk, discountCode, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  admin,
  db,
  draftWith,
  dropShifts,
  finalBill,
  openDeskShift,
  prepareCategory,
  refundApproved,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const payments = await import("../../../server/services/billing/payments.js");
const deposits = await import("../../../server/services/billing/deposits.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");
const board = await import("../../../server/services/billing/staffDashboard.js");
const { correctPaymentMode } =
  await import("../../../server/services/billing/paymentCorrection.js");
const { shiftCollections } = await import("../../../server/services/billing/shiftCollections.js");
const { collectionsWorkbook } =
  await import("../../../server/services/billing/shiftCollectionsExport.js");

const tag = newTag();
const ME = USERS.reception.id;
let ids;
let shift;
let before;
const made = {};

const view = (extra = {}, ctx = desk) =>
  shiftCollections({ from: ids.day, to: ids.day, ...extra }, ctx, db, { today: ids.day });

const rowFor = async (patientId, extra) =>
  (await view(extra)).patients.rows.find((row) => row.patient_id === patientId);

const readBook = async (buffer) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook;
};

const sheetRows = (workbook, name) => {
  const [headers, ...rows] = workbook
    .getWorksheet(name)
    .getSheetValues()
    .slice(1)
    .filter((row) => row?.length)
    .map((row) => row.slice(1));
  return rows.map((row) => Object.fromEntries(headers.map((header, i) => [header, row[i]])));
};

const sumOf = (rows, key) => Math.round(rows.reduce((sum, row) => sum + row[key], 0) * 100);

const get = async (query, role) =>
  fetch(`${API_URL}/api/billing/shifts/collections${query}`, {
    headers: { authorization: `Bearer ${(await tokensFor(role)).access}` },
  });

test.describe.serial("SD-04 shift collections", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    before = await view();
    shift = await openDeskShift(1000);
  });

  test.afterAll(async () => {
    await query(`DELETE FROM pharmacy_payments WHERE receipt_no LIKE $1`, [`PH-${tag}%`]);
    await tearDown(ids);
    await dropShifts();
  });

  test("1. a split payment is one patient row with each method in its own column", async () => {
    const { bill } = await draftWith(ids, "ScSplit", [{ item: ids.brace }]);
    const total = bill.totals.payable / 100;
    await payments.takePayments(
      bill.id,
      {
        version: bill.version,
        payments: [
          { mode: "cash", amount: 100 },
          { mode: "card", amount: 50, reference: `CARD-${tag}` },
          { mode: "upi", amount: total - 150, reference: `UPI-${tag}`, upi_app: "icici" },
        ],
      },
      desk,
      db,
    );
    made.split = bill;
    const row = await rowFor(bill.patient_id);
    expect(row.cash).toBe(10000);
    expect(row.card).toBe(5000);
    expect(row.upi).toBe(bill.totals.payable - 15000);
    expect(row.net).toBe(bill.totals.payable);
    expect(row.receipts).toHaveLength(3);
    expect(row.bills).toHaveLength(1);
    expect(row.bills[0].payable).toBe(bill.totals.payable);
    expect(row.bills[0].due).toBe(0);
    expect(row.bills[0].items.map((item) => item.name)).toContain(bill.lines[0].bill_name);
  });

  test("2. a refund is taken off the net and shown on its own", async () => {
    const { bill } = await finalBill(ids, "ScRefund", [{ item: ids.brace }], {
      pay: (draft) => [{ mode: "cash", amount: draft.totals.payable / 100 }],
    });
    const note = (await refundApproved(bill.id, "whole")).credit_note;
    made.refunded = note.totals.payable;
    await payments.payOut(
      note.id,
      { version: note.version, payments: [{ mode: "cash", amount: made.refunded / 100 }] },
      desk,
      db,
    );
    expect(made.refunded).toBeGreaterThan(0);
    const row = await rowFor(bill.patient_id);
    expect(row.cash).toBe(bill.totals.payable);
    expect(row.refunded).toBe(made.refunded);
    expect(row.net).toBe(bill.totals.payable - made.refunded);
  });

  test("3. a voided deposit is listed but not counted, and deposit money used is not new money", async () => {
    const { bill } = await draftWith(ids, "ScDeposit", [{ item: ids.brace }]);
    const patient = bill.patient_id;
    await deposits.receiveDeposit(patient, { mode: "cash", amount: 5000 }, desk, db);
    await deposits.receiveDeposit(
      patient,
      { mode: "card", amount: 300, reference: `DEP-${tag}` },
      desk,
      db,
    );
    const entry = (await deposits.getDeposit(patient, db, desk)).entries[0];
    await deposits.voidDeposit(entry.id, { reason: "Entered twice by mistake" }, admin, db);
    await payments.takePayments(
      bill.id,
      { version: bill.version, payments: [{ mode: "deposit", amount: bill.totals.payable / 100 }] },
      desk,
      db,
    );
    const row = await rowFor(patient);
    expect(row.cash).toBe(500000);
    expect(row.card).toBe(0);
    expect(row.net).toBe(500000);
    expect(row.from_deposit).toBe(bill.totals.payable);
    expect(row.receipts.filter((receipt) => receipt.voided)).toHaveLength(1);
    expect(row.deposits_taken).toBe(500000);
    expect(row.kept_as_deposit).toBe(0);
    const voided = await view({ kind: "voided" });
    expect(voided.patients.rows.map((r) => r.patient_id)).toContain(patient);
  });

  test("3b. deposits have their own figures, and none of them changes the net", async () => {
    const start = (await view({}, admin)).total;
    const { bill } = await finalBill(ids, "ScKept", [{ item: ids.brace }], {
      pay: (draft) => [{ mode: "cash", amount: draft.totals.payable / 100 }],
    });
    const kept = (
      await refundApproved(bill.id, "whole", {
        decide: { approved_mode: "deposit", mode_reason: "Keep for the next visit" },
      })
    ).credit_note.totals.payable;
    await deposits.receiveDeposit(bill.patient_id, { mode: "cash", amount: 250 }, desk, db);
    const row = (await view({ kind: "deposit", q: "ScKept" }, admin)).patients.rows.find(
      (entry) => entry.patient_id === bill.patient_id,
    );
    expect(row).toMatchObject({ deposits_taken: 25000, kept_as_deposit: kept, refunded: 0 });
    expect(row.net).toBe(bill.totals.payable + 25000);
    const all = await view({}, admin);
    const { total } = all;
    expect(total.deposits_taken - start.deposits_taken).toBe(25000);
    expect(total.kept_as_deposit - start.kept_as_deposit).toBe(kept);
    expect(total.deposits_used).toBe(start.deposits_used);
    expect(total.net - start.net).toBe(bill.totals.payable + 25000);
    const me = all.by_staff.find((person) => person.id === ME);
    for (const figure of ["deposits_taken", "deposits_used", "kept_as_deposit"]) {
      expect(me[figure]).toBe((await view()).total[figure]);
      expect(all.by_staff.reduce((sum, person) => sum + person[figure], 0)).toBe(all.total[figure]);
    }
    const book = await readBook(
      (await collectionsWorkbook({ from: ids.day, to: ids.day }, admin, db, { today: ids.day }))
        .buffer,
    );
    const lines = sheetRows(book, "Patients").filter((line) => line.Date !== "Total");
    expect(sumOf(lines, "Deposits taken (in Net)")).toBe(total.deposits_taken);
    expect(sumOf(lines, "Kept as deposit (not paid out)")).toBe(total.kept_as_deposit);
  });

  test("4. pharmacy money taken on the shift counts in the list and in the expected card total", async () => {
    const cardBefore = (await shifts.getShift(shift.id, db)).tally.card.expected;
    await query(
      `INSERT INTO pharmacy_payments (patient_id, mode, amount, reference, receipt_no, received_by, shift_id)
       VALUES ($1, 'card', 70, 'PHCARD', $2, $3, $4)`,
      [made.split.patient_id, `PH-${tag}`, ME, shift.id],
    );
    const row = await rowFor(made.split.patient_id);
    expect(row.card).toBe(12000);
    expect(row.has_pharmacy).toBe(true);
    const after = (await shifts.getShift(shift.id, db)).tally.card.expected;
    expect(after - cardBefore).toBe(70);
  });

  test("5. totals equal the staff dashboard plus pharmacy, and stay put while searching", async () => {
    const data = await view();
    const staff = await board.staffDashboard({ from: ids.day, to: ids.day, staff: ME }, db, {
      today: ids.day,
    });
    const pharmacy = await one(
      `SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0) AS net
         FROM pharmacy_payments WHERE received_by = $1 AND mode <> 'deposit'
          AND (received_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date`,
      [ME, ids.day],
    );
    const outside = (staff.total.money.healthray ?? 0) + (staff.total.money.prepaid ?? 0);
    expect(data.total.net).toBe(
      staff.total.collected - outside + Math.round(Number(pharmacy.net) * 100),
    );
    expect(data.patients.totals.net).toBe(data.total.net);
    expect(data.total.net).toBeGreaterThan(before.total.net);

    const found = await view({ q: `CARD-${tag}` });
    expect(found.patients.rows.map((row) => row.patient_id)).toEqual([made.split.patient_id]);
    expect(found.patients.totals.net).toBe(made.split.totals.payable + 7000);
    expect(found.total.net).toBe(data.total.net);
    expect((await view({ q: "%_nobody_%" })).patients.total).toBe(0);
  });

  test("6. a day starts and ends at midnight in India", async () => {
    await query(
      `INSERT INTO pharmacy_payments (patient_id, mode, amount, receipt_no, received_by, received_at)
       VALUES ($1, 'cash', 11, $2, $4, '2026-01-05T18:29:59Z'), ($1, 'cash', 13, $3, $4, '2026-01-05T18:30:00Z')`,
      [made.split.patient_id, `PH-${tag}-A`, `PH-${tag}-B`, ME],
    );
    const fifth = await view({ from: "2026-01-05", to: "2026-01-05" });
    const sixth = await view({ from: "2026-01-06", to: "2026-01-06" });
    const both = await view({ from: "2026-01-05", to: "2026-01-06" });
    expect(fifth.total.net).toBe(1100);
    expect(sixth.total.net).toBe(1300);
    expect(both.patients.rows.map((row) => row.day)).toEqual(["2026-01-06", "2026-01-05"]);
  });

  test("7. closing saves card and UPI differences, and a later correction moves them", async () => {
    const open = await shifts.getShift(shift.id, db);
    const closed = await shifts.closeShift(
      shift.id,
      {
        counted_cash: open.expected_cash,
        counted_card: open.tally.card.expected,
        counted_upi: open.tally.upi.expected - 20,
      },
      desk,
      db,
    );
    expect(closed.tally.card.difference).toBe(0);
    expect(closed.tally.upi.difference).toBe(-20);
    expect(closed.handover.tally.upi.difference).toBe(-2000);

    const paid = await one(
      `SELECT id, amount FROM payments WHERE bill_id = $1 AND mode = 'card' AND direction = 'in'`,
      [made.split.id],
    );
    await correctPaymentMode(
      paid.id,
      { mode: "upi", reference: `FIX-${tag}`, upi_app: "icici", reason: "Paid by UPI, not card" },
      admin,
      db,
    );
    const fixed = await shifts.getShift(shift.id, db);
    expect(fixed.tally.card.difference).toBe(50);
    expect(fixed.tally.upi.difference).toBe(-70);
    expect(fixed.expected_cash).toBe(closed.expected_cash);
    expect(fixed.handover.tally.card.difference).toBe(0);
  });

  test("8. a shift closed without card and UPI counts reads as not matched", async () => {
    const next = await openDeskShift(0);
    const closed = await shifts.closeShift(next.id, { counted_cash: 0 }, desk, db);
    expect(closed.tally).toEqual({
      card: { expected: 0, counted: null, difference: null },
      upi: { expected: 0, counted: null, difference: null },
    });
  });

  test("9. reception sees only its own login; admin sees everyone or one person", async () => {
    const own = await get(`?from=${ids.day}&to=${ids.day}`, "reception");
    expect(own.status).toBe(200);
    const mine = await own.json();
    expect(mine.sees_all).toBe(false);
    expect(mine.filters.staff).toBe(ME);
    expect(mine.staff_choices).toEqual([]);
    expect(mine.by_staff).toEqual([]);

    expect((await get(`?staff=${USERS.admin.id}`, "reception")).status).toBe(403);
    expect((await get(`?staff=${ME}`, "reception")).status).toBe(200);
    expect((await get(`?from=2026-02-31`, "reception")).status).toBe(400);
    expect((await get("", "auditor")).status).toBe(403);

    const all = await (await get(`?from=${ids.day}&to=${ids.day}`, "admin")).json();
    expect(all.sees_all).toBe(true);
    expect(all.by_staff.map((person) => person.id)).toContain(ME);
    expect(all.by_staff.reduce((sum, person) => sum + person.net, 0)).toBe(all.total.net);
    const one = await (await get(`?from=${ids.day}&to=${ids.day}&staff=${ME}`, "admin")).json();
    expect(one.total.net).toBe(mine.total.net);
  });

  test("10. the Excel file holds the same money as the screen, on every page", async () => {
    const options = { today: ids.day };
    const range = { from: ids.day, to: ids.day };
    const data = await view();
    const file = await collectionsWorkbook({ ...range, page: 2 }, desk, db, options);
    expect(file.fileName).toBe(`collections-${ids.day}-to-${ids.day}.xlsx`);
    const book = await readBook(file.buffer);
    expect(book.worksheets.map((ws) => ws.name)).toEqual([
      "Patients",
      "Receipts",
      "About this file",
    ]);
    const all = sheetRows(book, "Patients");
    const patients = all.slice(0, -1);
    expect(patients).toHaveLength(data.patients.total);
    expect(all.at(-1).Date).toBe("Total");
    expect(Math.round(all.at(-1).Net * 100)).toBe(data.total.net);
    expect(sumOf(patients, "Net")).toBe(data.total.net);

    const receipts = sheetRows(book, "Receipts");
    const counted = receipts.filter(
      (row) => !row.Status && !["From deposit", "Kept as deposit"].includes(row.Method),
    );
    expect(sumOf(counted, "Amount")).toBe(data.total.net);
    expect(receipts.some((row) => /^Voided/.test(row.Status))).toBe(true);
    expect(receipts.some((row) => row.Amount < 0)).toBe(true);
    expect(receipts.some((row) => row.Counter === "Pharmacy")).toBe(true);

    const found = await readBook(
      (await collectionsWorkbook({ ...range, q: `FIX-${tag}` }, desk, db, options)).buffer,
    );
    expect(sheetRows(found, "Patients")).toHaveLength(2);
    await expect(
      collectionsWorkbook(range, desk, db, { ...options, limit: 1 }),
    ).rejects.toMatchObject({ status: 400, message: /Choose fewer days/ });
  });

  test("11. the Excel file names each discount and counts a bill paid twice only once", async () => {
    const options = { today: ids.day };
    const range = { from: "2026-01-05", to: ids.day };
    const code = `SC10-${tag}`;
    await discountCode(ids, code);
    const { bill: coded } = await draftWith(ids, "ScCode", [{ item: ids.brace }], {
      codes: [code],
    });
    const bill = await bills.setBillDiscount(
      coded.id,
      { kind: "flat", value: 20, version: coded.version },
      desk,
      db,
    );
    expect(coded.totals.discount).toBeGreaterThan(0);
    const ready = await bills.readBill(bill.id ?? coded.id, db);
    expect(ready.totals.discount).toBe(coded.totals.discount + 2000);
    const pay = async (amount) =>
      payments.takePayments(
        ready.id,
        {
          version: (await bills.readBill(ready.id, db)).version,
          payments: [{ mode: "cash", amount }],
        },
        desk,
        db,
      );
    const rowsNow = async (filters = range) => {
      const file = await collectionsWorkbook({ ...filters, q: `ScCode` }, desk, db, options);
      return sheetRows(await readBook(file.buffer), "Patients");
    };
    await pay(10);
    const [row, total] = await rowsNow();
    expect(row["Discount code / name"]).toContain(code);
    expect(row["Discount code / name"]).toContain("Manual discount (₹20.00)");
    expect(Math.round(row.Discount * 100)).toBe(ready.totals.discount);
    expect(total.Discount).toBe(row.Discount);

    await query(`UPDATE payments SET received_at = '2026-01-05T06:00:00Z' WHERE bill_id = $1`, [
      ready.id,
    ]);
    await pay(5);
    const [later, first, both] = await rowsNow();
    expect(later["Discount code / name"]).toBe("Counted on an earlier day");
    expect(later.Discount).toBe(0);
    expect(Math.round(first.Discount * 100)).toBe(ready.totals.discount);
    expect(both.Discount).toBe(first.Discount);
    const [today] = await rowsNow({ from: ids.day, to: ids.day });
    expect(Math.round(today.Discount * 100)).toBe(ready.totals.discount);
  });

  test("12. the download follows the same access rules as the screen", async () => {
    const range = `from=${ids.day}&to=${ids.day}`;
    const own = await get(`/export?${range}`, "reception");
    expect(own.status).toBe(200);
    expect(own.headers.get("content-type")).toContain("spreadsheetml");
    expect(own.headers.get("content-disposition")).toContain("collections-");
    const mine = await readBook(Buffer.from(await own.arrayBuffer()));
    expect(mine.getWorksheet("By receptionist")).toBeUndefined();
    expect((await get(`/export?staff=${USERS.admin.id}`, "reception")).status).toBe(403);
    expect((await get("/export", "auditor")).status).toBe(403);
    const all = await readBook(
      Buffer.from(await (await get(`/export?${range}`, "admin")).arrayBuffer()),
    );
    expect(sheetRows(all, "By receptionist").map((row) => row.Receptionist)).toContain(
      USERS.reception.name,
    );
    await expect
      .poll(() =>
        one(
          `SELECT COUNT(*)::int AS n FROM audit_log
            WHERE action = 'billing_collections_export' AND doctor_id = $1`,
          [ME],
        ).then((row) => row.n),
      )
      .toBeGreaterThan(0);
  });
});
