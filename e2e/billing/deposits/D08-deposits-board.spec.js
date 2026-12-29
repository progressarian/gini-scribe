import { test, expect } from "@playwright/test";
import { one } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  db,
  draftWith,
  dropShifts,
  finalBill,
  openDeskShift,
  prepareCategory,
  refundApproved,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const deposits = await import("../../../server/services/billing/deposits.js");
const payments = await import("../../../server/services/billing/payments.js");
const billPdf = await import("../../../server/services/billing/billPdf.js");
const { depositHolders } = await import("../../../server/services/billing/depositHolders.js");

const tag = newTag();
const names = ["Large", "Middle", "Small", "None"].map((name) => `P4 Hold${name} ${tag}`);
const people = {};
let ids;

const board = (page) => page.getByRole("region", { name: "Deposits", exact: true });
const holders = (page) => page.getByRole("table", { name: "Patients with a deposit" });
const openBoard = (page) =>
  gotoReady(page, "/giniflow/station/reception?tab=deposits", () => board(page), {
    timeout: 30000,
  });

test.describe.serial("D08 the Deposits tab lists every patient with a deposit", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(1000);
    for (const [index, name] of names.entries()) {
      people[name] = (
        await one(`INSERT INTO patients (name, file_no) VALUES ($1, $2) RETURNING id`, [
          name,
          `F4H${index}-${tag}`,
        ])
      ).id;
    }
    for (const [index, amount] of [900, 500, 100].entries()) {
      await deposits.receiveDeposit(people[names[index]], { mode: "cash", amount }, desk, db);
    }
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. search, paging and totals cover every match, largest first", async () => {
    const first = await depositHolders({ q: tag }, db, { pageSize: 2 });
    expect(first.rows.map((row) => row.patient.name)).toEqual(names.slice(0, 2));
    expect(first.totals).toEqual({ patients: 3, balance: 150000, held: 0, available: 150000 });
    const second = await depositHolders({ q: tag, page: 2 }, db, { pageSize: 2 });
    expect(second.rows.map((row) => row.balance)).toEqual([10000]);
    expect(second.totals).toEqual(first.totals);
    const past = await depositHolders({ q: tag, page: 9 }, db, { pageSize: 2 });
    expect(past).toMatchObject({ rows: [], totals: { patients: 3 } });
    expect((await depositHolders({ q: `F4H1-${tag}` }, db)).rows).toHaveLength(1);
  });

  test("2. only the billing desk may read the list", async () => {
    expect((await (await apiAs("reception")).get("/api/billing/deposits")).status()).toBe(200);
    expect((await (await apiAs("nurse")).get("/api/billing/deposits")).status()).toBe(403);
    const wrong = await (await apiAs("reception")).get("/api/billing/deposits?page=0");
    expect(wrong.status()).toBe(400);
  });

  test("3. reception finds a holder and opens the deposit", async ({ page }) => {
    await loginAs(page, "reception");
    await openBoard(page);
    await board(page).getByLabel("Search deposits").fill(tag);
    await expect(holders(page).locator("tbody tr")).toHaveCount(3);
    await expect(board(page).getByLabel("Deposit totals")).toContainText("₹1,500");
    await page.screenshot({ path: test.info().outputPath("board.png"), fullPage: true });
    await page.getByRole("button", { name: `View deposit of ${names[0]}` }).click();
    const panel = page.getByRole("region", { name: "Patient deposit" });
    await page.screenshot({ path: test.info().outputPath("panel-closed.png") });
    await panel.getByRole("button", { name: /^History/ }).click();
    await page.screenshot({ path: test.info().outputPath("panel-open.png") });
    await expect(panel.getByRole("table", { name: "Deposit history" })).toContainText(
      "Deposit taken",
    );
    await page.getByRole("button", { name: "All deposits" }).click();
    await expect(holders(page)).toBeVisible();
  });

  test("4. a patient with no deposit can be given one, and joins the list", async ({ page }) => {
    await loginAs(page, "reception");
    await openBoard(page);
    await board(page).getByRole("button", { name: "Add deposit" }).click();
    await board(page).getByPlaceholder("Search by patient name, file no. or phone").fill(names[3]);
    await board(page)
      .getByRole("list", { name: "Matching patients" })
      .getByRole("button", { name: new RegExp(names[3]) })
      .click();
    const form = page.getByRole("form", { name: "Take a deposit" });
    await form.getByLabel(/^Amount/).fill("300");
    await form.getByRole("button", { name: "Take deposit" }).click();
    await form.getByRole("button", { name: "Confirm deposit" }).click();
    await expect(page.getByText(/Deposit of ₹300 taken/)).toBeVisible();
    await page.getByRole("button", { name: "All deposits" }).click();
    await board(page).getByLabel("Search deposits").fill(tag);
    await expect(holders(page).locator("tbody tr")).toHaveCount(4);
  });

  test("5. the tab and Collections fit a phone-width screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await loginAs(page, "reception");
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    await openBoard(page);
    await expect(holders(page)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(1);
    await page.screenshot({ path: test.info().outputPath("board-phone.png"), fullPage: true });
    const totals = page.getByLabel("Collection totals");
    await gotoReady(page, "/giniflow/station/reception?tab=shift", () => totals);
    await expect(totals).toContainText("Deposits taken");
    expect(await overflow()).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.screenshot({ path: test.info().outputPath("collections.png") });
  });

  test("6. a bill with no deposit offers Add deposit in its header", async ({ page }) => {
    const { bill } = await draftWith(ids, "HoldHeader", [{ item: ids.brace }]);
    await loginAs(page, "reception");
    const add = page.getByRole("button", { name: "Add deposit", exact: true });
    await gotoReady(
      page,
      `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
      () => add,
      { timeout: 30000 },
    );
    await add.click();
    await expect(page.getByRole("form", { name: "Take a deposit" })).toBeVisible();
    await page
      .getByRole("region", { name: "Patient deposit" })
      .screenshot({ path: test.info().outputPath("panel-bill.png") });
  });

  test("7. the printed bill keeps the balance it left, even after the deposit changes", async () => {
    const { bill } = await draftWith(ids, "HoldPrint", [{ item: ids.brace }]);
    const paid = bill.totals.payable / 100;
    await deposits.receiveDeposit(bill.patient_id, { mode: "cash", amount: paid + 123 }, desk, db);
    await payments.takePayments(
      bill.id,
      { version: bill.version, payments: [{ mode: "deposit", amount: paid }] },
      desk,
      db,
    );
    const html = async (id) => billPdf.buildBillHtml(await billPdf.billView(id, db));
    const first = await html(bill.id);
    expect(first).toContain("Deposit Balance Left");
    expect(first).toContain("123.00");
    await deposits.receiveDeposit(bill.patient_id, { mode: "cash", amount: 1000 }, desk, db);
    expect((await billPdf.billView(bill.id, db)).deposit.balance_after).toBe(12300);
    expect(await html(bill.id)).toContain("123.00");
  });

  test("8. a credit note kept as deposit prints that, not a refund", async () => {
    const { bill } = await finalBill(ids, "HoldNote", [{ item: ids.brace }], {
      pay: (draft) => [{ mode: "cash", amount: draft.totals.payable / 100 }],
    });
    const { credit_note: note } = await refundApproved(bill.id, "whole", {
      decide: { approved_mode: "deposit", mode_reason: "Keep for the next visit" },
    });
    const view = await billPdf.billView(note.id, db);
    expect(view.deposit).toEqual({
      moved: note.totals.payable,
      balance_after: note.totals.payable,
    });
    const printed = billPdf.buildBillHtml(view);
    expect(printed).toContain("Kept as Deposit");
    expect(printed).not.toContain("Deposit Balance Left");
    expect(billPdf.buildBillHtml(await billPdf.billView(bill.id, db))).not.toContain(
      "Deposit Balance Left",
    );
  });
});
