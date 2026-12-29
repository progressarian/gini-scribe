import { test, expect } from "@playwright/test";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  db,
  dropShifts,
  finalBill,
  inCash,
  openDeskShift,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const deposits = await import("../../../server/services/billing/deposits.js");
const { creditHistory } = await import("../../../server/services/billing/creditHistory.js");

const tag = newTag();
let ids;
let bill;

const refunds = (page) => page.getByRole("region", { name: "Refunds", exact: true });
const finalForm = (page) => page.getByRole("group", { name: "Discount on this final bill" });

async function reviewDiscount(page, percent) {
  await finalForm(page).getByRole("button", { name: "+ Discount on this final bill" }).click();
  await finalForm(page).getByLabel("Discount %").fill(String(percent));
  await finalForm(page).getByRole("button", { name: "Review discount" }).click();
  return page.getByRole("dialog");
}

test.describe.serial("D09 staff choose where a discount on a paid bill goes", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(5000);
    ({ bill } = await finalBill(ids, "KeepDiscount", [{ item: ids.brace }], { pay: inCash }));
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test.beforeEach(async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(
      page,
      `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
      () => finalForm(page),
      { timeout: 30000 },
    );
  });

  test("1. nothing is chosen for staff, and keeping it raises the deposit", async ({ page }) => {
    const dialog = await reviewDiscount(page, 5);
    const give = dialog.getByRole("button", { name: "Give discount" });
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(dialog.getByText("Choose how the money goes back.")).toBeVisible();
    await expect(give).toBeDisabled();
    await dialog.getByLabel(/Keep in the patient's deposit/).check();
    await give.click();
    await expect(refunds(page)).toContainText("kept in the patient's deposit");
    await refunds(page)
      .getByRole("button", { name: /About credit note/ })
      .first()
      .hover();
    await expect(page.getByRole("tooltip")).toContainText("Bill reduced by");
    const kept = Math.round(bill.totals.payable * 0.05);
    expect((await deposits.getDeposit(bill.patient_id, db)).balance).toBe(kept);
  });

  test("2. a second discount starts unchosen again and can be paid in cash", async ({ page }) => {
    const dialog = await reviewDiscount(page, 10);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await dialog.getByLabel(/Refund in cash now/).check();
    await dialog.getByRole("button", { name: "Give discount" }).click();
    await expect(refunds(page)).toContainText("paid back by cash");
    const table = refunds(page).getByRole("table", { name: "Credit history" });
    await expect(table.locator("tbody tr")).toHaveCount(5);
    const scroller = await table.evaluate(
      ({ parentElement }) => parentElement.scrollWidth - parentElement.clientWidth,
    );
    expect(scroller).toBeLessThanOrEqual(1);
    await refunds(page).screenshot({ path: test.info().outputPath("history.png") });
  });

  test("3. the history takes each credit off the bill and names the deposit balance", async () => {
    const story = await creditHistory(bill.id, db);
    const kept = Math.round(bill.totals.payable * 0.05);
    expect(story.bill_total).toBe(bill.totals.payable);
    expect(story.events.map((event) => [event.kind, event.mode ?? null])).toEqual([
      ["credited", null],
      ["paid", "deposit"],
      ["credited", null],
      ["paid", "cash"],
    ]);
    expect(story.events[1].deposit_balance).toBe(kept);
    expect(story.net).toBe(bill.totals.payable - Math.round(bill.totals.payable * 0.1));
  });
});
