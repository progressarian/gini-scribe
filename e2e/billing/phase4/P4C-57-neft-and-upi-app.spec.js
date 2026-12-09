import { test, expect } from "@playwright/test";
import { one } from "../../helpers/db.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { DEFAULT_UPI_APP } from "../../../shared/billingVocab.js";
import { desk, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";
import {
  db,
  draftWith,
  dropShifts,
  openDeskShift,
  payOn,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const payments = await import("../../../server/services/billing/payments.js");
const deposits = await import("../../../server/services/billing/deposits.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");
const reports = await import("../../../server/services/billing/reports.js");
const { correctPaymentMode } =
  await import("../../../server/services/billing/paymentCorrection.js");

const tag = newTag();
let ids;

const rupees = (bill) => bill.totals.payable / 100;
const half = (bill) => Math.floor(rupees(bill) / 2);
const paymentRow = (id) => one(`SELECT mode, upi_app, reference FROM payments WHERE id = $1`, [id]);

async function recordedEarlierAsNeft(bill, reference) {
  await payOn(bill.id, [{ mode: "card", amount: rupees(bill), reference }]);
  const [taken] = await payments.listPayments(bill.id, db);
  await db.query(`UPDATE payments SET mode = 'neft', upi_app = NULL WHERE id = $1`, [taken.id]);
  return taken.id;
}

async function billFor(label) {
  const { bill } = await draftWith(ids, label, [{ item: ids.brace }]);
  return bill;
}

test.describe.serial("P4C-57 NEFT / cheque and the UPI app at the counter", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(0);
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. a UPI payment is kept on its app, and falls back to ICICI when none is given", async () => {
    const bill = await billFor("UpiApp");
    await payOn(bill.id, [{ mode: "upi", amount: 100, reference: `U1-${tag}` }]);
    await payOn(bill.id, [
      { mode: "upi", upi_app: "nosuchapp", amount: 100, reference: `U2-${tag}` },
    ]);
    await payOn(bill.id, [
      { mode: "upi", upi_app: "bharatpe", amount: 100, reference: `U3-${tag}` },
    ]);
    const taken = await payments.listPayments(bill.id, db);
    const appOf = (reference) => taken.find((row) => row.reference === reference)?.upi_app;
    expect(appOf(`U1-${tag}`)).toBe(DEFAULT_UPI_APP);
    expect(appOf(`U2-${tag}`)).toBe(DEFAULT_UPI_APP);
    expect(appOf(`U3-${tag}`)).toBe("bharatpe");
  });

  test("2. the app is ignored for a card payment", async () => {
    const bill = await billFor("CardNoApp");
    await payOn(bill.id, [
      { mode: "card", upi_app: "paytm", amount: half(bill), reference: `C-${tag}` },
    ]);
    const [taken] = await payments.listPayments(bill.id, db);
    expect(taken).toMatchObject({ mode: "card", upi_app: null });
  });

  test("3. NEFT / cheque is no longer taken, but a NEFT payment recorded earlier still counts in the shift, not the drawer", async () => {
    const refused = await billFor("NeftRefused");
    await expect(
      payOn(refused.id, [{ mode: "neft", amount: rupees(refused), reference: `UTR-${tag}` }]),
    ).rejects.toMatchObject({ status: 400, message: /A payment must be taken as one of/ });
    expect(await payments.listPayments(refused.id, db)).toHaveLength(0);

    const bill = await billFor("Neft");
    const before = await shifts.currentShift(desk, db);
    const id = await recordedEarlierAsNeft(bill, `UTR-${tag}`);
    expect(await paymentRow(id)).toEqual({ mode: "neft", upi_app: null, reference: `UTR-${tag}` });

    const shift = await shifts.currentShift(desk, db);
    expect(shift.collected.neft ?? 0).toBe((before.collected.neft ?? 0) + rupees(bill));
    expect(shift.expected_cash).toBe(before.expected_cash);
  });

  test("4. a UPI deposit falls back to ICICI, and a deposit can't be taken by NEFT", async () => {
    const bill = await billFor("DepositModes");
    const receive = (body) => deposits.receiveDeposit(bill.patient_id, body, desk, db);
    const noApp = await receive({ mode: "upi", amount: 500, reference: `DU-${tag}` });
    expect(await paymentRow(noApp.payment_id)).toEqual({
      mode: "upi",
      upi_app: DEFAULT_UPI_APP,
      reference: `DU-${tag}`,
    });
    const byPaytm = await receive({
      mode: "upi",
      upi_app: "paytm",
      amount: 700,
      reference: `DP-${tag}`,
    });
    expect((await paymentRow(byPaytm.payment_id)).upi_app).toBe("paytm");
    await expect(
      receive({ mode: "neft", amount: 700, reference: `CHQ-${tag}` }),
    ).rejects.toMatchObject({ status: 400, message: /A deposit is taken as one of/ });
    expect((await deposits.getDeposit(bill.patient_id, db)).balance).toBe(120000);
  });

  test("5. correcting to UPI keeps the app or falls back to ICICI; NEFT is refused; leaving UPI clears the app", async () => {
    const bill = await billFor("CorrectApp");
    await payOn(bill.id, [{ mode: "cash", amount: half(bill) }]);
    const [cash] = await payments.listPayments(bill.id, db);
    const correct = (body) =>
      correctPaymentMode(cash.id, { reason: "Entered as the wrong mode", ...body }, desk, db);

    await correct({ mode: "upi", reference: `CU-${tag}` });
    expect(await paymentRow(cash.id)).toEqual({
      mode: "upi",
      upi_app: DEFAULT_UPI_APP,
      reference: `CU-${tag}`,
    });

    await correct({ mode: "upi", upi_app: "paytm", reference: `CU-${tag}` });
    expect((await paymentRow(cash.id)).upi_app).toBe("paytm");

    await expect(correct({ mode: "neft", reference: `CN-${tag}` })).rejects.toMatchObject({
      status: 400,
      message: /Choose the mode it was really paid by/,
    });

    await correct({ mode: "card", reference: `CC-${tag}` });
    expect(await paymentRow(cash.id)).toEqual({
      mode: "card",
      upi_app: null,
      reference: `CC-${tag}`,
    });
  });

  test("6. money paid by NEFT goes back by NEFT when refunded the way it was paid", async () => {
    const bill = await billFor("NeftBack");
    await recordedEarlierAsNeft(bill, `NB-${tag}`);
    const legs = await payments.refundShares(db, bill.id, 1000);
    expect(legs).toEqual([{ mode: "neft", amount: 1000 }]);
  });

  test("7. the database refuses an app on a payment that isn't UPI", async () => {
    const bill = await billFor("DbCheck");
    await payOn(bill.id, [{ mode: "card", amount: half(bill), reference: `DB-${tag}` }]);
    const [card] = await payments.listPayments(bill.id, db);
    await expect(
      db.query(`UPDATE payments SET upi_app = 'paytm' WHERE id = $1`, [card.id]),
    ).rejects.toMatchObject({ constraint: "payments_upi_app_check" });
  });

  test("8. the Collections report names NEFT / cheque", async () => {
    const today = (await one(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).d;
    const report = await reports.runReport("collections", { from: today, to: today }, db);
    const modes = report.sections.find((part) => part.key === "modes");
    expect(modes.rows.map((row) => row.label)).toContain("NEFT / Cheque");
  });
});
