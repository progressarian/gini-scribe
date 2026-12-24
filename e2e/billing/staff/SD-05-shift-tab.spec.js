import { test, expect } from "@playwright/test";
import { one, query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { chooseOption } from "../../helpers/pickers.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { fromPaise } from "../../../src/components/billing/format.js";
import { desk, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  db,
  draftWith,
  dropShifts,
  openDeskShift,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const payments = await import("../../../server/services/billing/payments.js");

const tag = newTag();
const URL = "/giniflow/station/reception?tab=shift";
let ids;
let shift;
let bill;

const panel = (page) => page.getByRole("region", { name: "Shift", exact: true });
const list = (page) => panel(page).getByRole("table", { name: "Patient collections" });
const patientRow = (page) =>
  list(page)
    .getByRole("row")
    .filter({ hasText: `Split ${tag}` });
const pill = (page, name) =>
  panel(page).getByRole("group", { name: "Dates" }).getByRole("button", { name, exact: true });
const search = (page) => panel(page).getByLabel("Search collections");

test.describe.serial("SD-05 shift tab", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    shift = await openDeskShift(1000);
    ({ bill } = await draftWith(ids, "Split", [{ item: ids.brace }]));
    await payments.takePayments(
      bill.id,
      {
        version: bill.version,
        payments: [
          { mode: "cash", amount: 100 },
          { mode: "card", amount: 50, reference: `CARD-${tag}` },
          {
            mode: "upi",
            amount: bill.totals.payable / 100 - 150,
            reference: `UPI-${tag}`,
            upi_app: "icici",
          },
        ],
      },
      desk,
      db,
    );
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. today's patients are listed with each method, and a row opens to its receipts and items", async ({
    page,
  }) => {
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    await expect(pill(page, "Today")).toHaveAttribute("aria-pressed", "true");
    await expect(panel(page).getByLabel("Receptionist")).toHaveCount(0);
    await expect(patientRow(page)).toContainText("₹100");
    await expect(patientRow(page)).toContainText("₹50");
    await expect(patientRow(page)).toContainText(fromPaise(bill.totals.payable));

    const toggle = patientRow(page).getByRole("button", { name: /Show payments of/ });
    await toggle.focus();
    await page.keyboard.press("Enter");
    const receipts = panel(page).getByRole("table", { name: /^Receipts of/ });
    await expect(receipts).toContainText(`CARD-${tag}`);
    await expect(receipts).toContainText("ICICI Bank");
    await expect(receipts).toContainText(USERS.reception.name);
    await expect(panel(page).getByRole("table", { name: /^Items on bill/ })).toContainText(
      bill.lines[0].bill_name,
    );
    await expect(panel(page)).not.toContainText("HealthRay");
    if (process.env.SHOTS) {
      await page.setViewportSize({ width: 1366, height: 1900 });
      await panel(page).screenshot({ path: `${process.env.SHOTS}/panel.png` });
      await page.setViewportSize({ width: 820, height: 2200 });
      await panel(page).screenshot({ path: `${process.env.SHOTS}/tablet.png` });
    }
  });

  test("2. pills, custom dates, search and method narrow the list and live in the URL", async ({
    page,
  }) => {
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    await pill(page, "Yesterday").click();
    await expect(page).toHaveURL(/shift_range=yesterday/);
    await expect(patientRow(page)).toHaveCount(0);
    await pill(page, "This month").click();
    await expect(patientRow(page)).toBeVisible();
    await pill(page, "Custom").click();
    await expect(panel(page).getByLabel("From", { exact: true })).toBeVisible();
    await expect(panel(page).getByLabel("To", { exact: true })).toBeVisible();
    await pill(page, "Today").click();

    await search(page).fill(`UPI-${tag}`);
    await expect(page).toHaveURL(/shift_q=UPI/);
    await expect(patientRow(page)).toBeVisible();
    await search(page).fill("no-such-patient-zz");
    await expect(panel(page)).toContainText("No patients match these filters");
    await panel(page).getByRole("button", { name: "Clear search and method" }).click();
    await expect(patientRow(page)).toBeVisible();
    await expect(search(page)).toHaveValue("");
    await chooseOption(panel(page).getByLabel("Method"), "Refunds");
    await expect(patientRow(page)).toHaveCount(0);
  });

  test("3. admin sees every receptionist and can pick one", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, URL, () => list(page));
    await expect(panel(page).getByText("Your shift: match and close")).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: "Go to your shift" })).toHaveCount(0);
    await expect(panel(page).getByRole("table", { name: /shifts/i })).toHaveCount(0);
    const people = panel(page).getByRole("table", { name: "By receptionist" });
    await expect(people).toContainText(USERS.reception.name);
    if (process.env.SHOTS) {
      await page.setViewportSize({ width: 1366, height: 1600 });
      await panel(page).screenshot({ path: `${process.env.SHOTS}/admin.png` });
    }
    await people.getByRole("button", { name: `Show only ${USERS.reception.name}` }).click();
    await expect(page).toHaveURL(new RegExp(`shift_staff=${USERS.reception.id}`));
    await expect(people).toHaveCount(0);
    await expect(patientRow(page)).toBeVisible();
    await expect(panel(page).getByText("Your shift: match and close")).toHaveCount(0);
  });

  test("4. an old shift offers its own dates in the list", async ({ page }) => {
    await query(`UPDATE cash_shifts SET opened_at = opened_at - INTERVAL '2 days' WHERE id = $1`, [
      shift.id,
    ]);
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    await panel(page)
      .getByRole("button", { name: /Show this shift's dates/ })
      .click();
    await expect(page).toHaveURL(/shift_range=custom&shift_from=/);
    await expect(patientRow(page)).toBeVisible();
  });

  test("5. closing needs card and UPI totals and saves each difference", async ({ page }) => {
    const upi = bill.totals.payable / 100 - 150;
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    const close = panel(page).getByRole("button", { name: "Close shift" });
    const match = panel(page).getByRole("table", { name: "Match the money" });
    await panel(page).getByLabel("Counted cash").fill("1100");
    await expect(close).toBeDisabled();
    await panel(page).getByLabel("Card machine total").fill("50");
    await expect(close).toBeDisabled();
    await panel(page)
      .getByLabel("UPI app total")
      .fill(String(upi - 20));
    await expect(match.getByRole("row").filter({ hasText: "UPI" })).toContainText("₹20 short");
    await expect(match.getByRole("row").filter({ hasText: "Card" })).toContainText("Matches");
    if (process.env.SHOTS) {
      await match.screenshot({ path: `${process.env.SHOTS}/match.png` });
    }
    await close.click();
    await expect(page.getByRole("dialog")).toContainText("₹20 short");
    await page.getByRole("button", { name: "Close the shift" }).click();
    await expect(panel(page).getByRole("status").filter({ hasText: "Shift closed" })).toContainText(
      "UPI: ₹20 short",
    );
    const row = await one(
      `SELECT difference, expected_card, counted_card, expected_upi, counted_upi
         FROM cash_shifts WHERE id = $1`,
      [shift.id],
    );
    expect(Number(row.difference)).toBe(0);
    expect(Number(row.counted_card) - Number(row.expected_card)).toBe(0);
    expect(Number(row.counted_upi) - Number(row.expected_upi)).toBe(-20);
    await expect(panel(page).getByRole("table", { name: "Your earlier shifts" })).toContainText(
      "₹20 short",
    );

    await gotoReady(page, `/billing/shift-slip/${shift.id}`, () =>
      page.getByRole("heading", { name: "Card and UPI matching" }),
    );
    await expect(page.getByRole("row", { name: /UPI difference/ })).toContainText("₹20 short");
  });
});
