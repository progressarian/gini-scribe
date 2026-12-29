import { test, expect } from "@playwright/test";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { chooseOption } from "../../helpers/pickers.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { fromPaise } from "../../../src/components/billing/format.js";
import { desk, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import { db, draftWith, dropShifts, prepareCategory } from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const payments = await import("../../../server/services/billing/payments.js");
const deposits = await import("../../../server/services/billing/deposits.js");

const tag = newTag();
const URL = "/giniflow/station/reception?tab=shift";
let ids;
let bill;

const panel = (page) => page.getByRole("region", { name: "Collections", exact: true });
const list = (page) => panel(page).getByRole("table", { name: "Patient collections" });
const patientRow = (page) =>
  list(page)
    .getByRole("row")
    .filter({ hasText: `Split ${tag}` });
const pill = (page, name) =>
  panel(page).getByRole("group", { name: "Dates" }).getByRole("button", { name, exact: true });
const search = (page) => panel(page).getByLabel("Search collections");

test.describe.serial("SD-05 collections tab", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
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
  });

  test("4. reception sees no shift to open, match or close", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    await expect(patientRow(page)).toBeVisible();
    await expect(page.getByRole("tab", { name: "Shift", exact: true })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Collections", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(panel(page)).not.toContainText(/shift/i);
  });

  test("5. the list downloads as Excel, and an empty list has nothing to download", async ({
    page,
  }) => {
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    const button = panel(page).getByRole("button", { name: "Download Excel" });
    const started = page.waitForEvent("download");
    await button.click();
    expect((await started).suggestedFilename()).toMatch(/^collections-.*\.xlsx$/);
    await expect(page.getByText(/^Downloaded collections-/)).toBeVisible();
    if (process.env.SHOTS) {
      await panel(page).screenshot({ path: `${process.env.SHOTS}/download.png` });
    }
    await search(page).fill("no-such-patient-zz");
    await expect(panel(page)).toContainText("No patients match these filters");
    await expect(button).toBeDisabled();
  });

  test("6. a bill number opens that bill", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    await patientRow(page)
      .getByRole("link", { name: /^Open bill/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`tab=bill.*bill=${bill.id}`));
    await expect(page.getByText(bill.lines[0].bill_name).first()).toBeVisible();
  });

  test("7. a deposit taken and a bill paid from it show in their own columns", async ({ page }) => {
    const { bill: paid } = await draftWith(ids, "Deposit", [{ item: ids.brace }]);
    await deposits.receiveDeposit(paid.patient_id, { mode: "cash", amount: 7000 }, desk, db);
    await payments.takePayments(
      paid.id,
      { version: paid.version, payments: [{ mode: "deposit", amount: paid.totals.payable / 100 }] },
      desk,
      db,
    );
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    const heads = await list(page).getByRole("columnheader").allTextContents();
    const row = list(page)
      .getByRole("row")
      .filter({ hasText: `Deposit ${tag}` });
    const cell = (name) => row.getByRole("cell").nth(heads.indexOf(name));
    await expect(cell("Deposit taken")).toHaveText("₹7,000");
    await expect(cell("Paid from deposit")).toHaveText(fromPaise(paid.totals.payable));
    await expect(cell("Net")).toHaveText("₹7,000");
    await row.getByRole("button", { name: /Show payments of/ }).click();
    await expect(panel(page).getByRole("table", { name: /^Receipts of/ })).toContainText(
      "Paid from deposit (not new money)",
    );
    if (process.env.SHOTS) {
      await page.setViewportSize({ width: 1366, height: 1500 });
      await panel(page).screenshot({ path: `${process.env.SHOTS}/deposit.png` });
    }
  });

  test("8. a bill number stays on one line on a small screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await loginAs(page, "reception");
    await gotoReady(page, URL, () => list(page));
    const link = patientRow(page).getByRole("link", { name: /^Open bill/ });
    expect((await link.boundingBox()).height).toBeLessThan(30);
    if (process.env.SHOTS) {
      await list(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOTS}/phone.png` });
    }
  });
});
