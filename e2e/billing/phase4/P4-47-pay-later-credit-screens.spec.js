import { test, expect } from "@playwright/test";
import { getPool } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { closePdfViewer, expectPdfInViewer } from "../../helpers/pdfViewer.mjs";
import { chooseOption } from "../../helpers/pickers.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { fromPaise } from "../../../src/components/billing/format.js";
import { desk, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";
import {
  admin,
  draftWith,
  dropShifts,
  openDeskShift,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const settings = await import("../../../server/services/billing/billingSettings.js");

const db = getPool();
const tag = newTag();
const RECEPTION = "/giniflow/station/reception";
let ids;
let visit;
let bill;
let payLaterWas;

const pad = (page) => page.getByRole("region", { name: "Totals and payment" });
const limitBox = (page) => pad(page).getByLabel("Pay later limit");
const patientRow = (scope) => scope.getByRole("row").filter({ hasText: `Credit ${tag}` });
const shot = async (page, name) => {
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
  }
};

test.describe.serial("P4-47 pay later credit on the screens", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    payLaterWas = (await settings.getSettings(db)).allow_pay_later;
    await settings.updateSettings({ allow_pay_later: true }, admin, db);
    await openDeskShift(0);
    ({ visit, bill } = await draftWith(ids, "Credit", [{ item: ids.brace }]));
  });

  test.afterAll(async () => {
    await settings.updateSettings({ allow_pay_later: payLaterWas, pay_later_limit: "" }, admin, db);
    await tearDown(ids);
    await dropShifts();
  });

  test("1. an admin sets the limit in billing settings", async ({ page }) => {
    await loginAs(page, "admin");
    const field = page.getByLabel("Pay later limit per patient (₹)");
    await gotoReady(page, "/settings/billing", () => field);
    await field.fill("100");
    await shot(page, "1-settings");
    await page
      .locator("form")
      .filter({ has: field })
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await expect.poll(async () => (await settings.getSettings(db)).pay_later_limit).toBe(100);
  });

  test("2. the counter blocks a bill over the limit and asks the admin", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, `${RECEPTION}?tab=bill&visit=${visit}`, () => pad(page));
    await pad(page).getByRole("checkbox", { name: "Pay later" }).check();
    await expect(limitBox(page)).toContainText("over the limit");
    await expect(pad(page).getByRole("button", { name: "Finalise & print" })).toBeDisabled();
    await shot(page, "2-over-limit");
    await limitBox(page).getByRole("button", { name: "Ask admin for more" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel(/New limit for this patient/)).toHaveValue(
      String(bill.totals.payable / 100),
    );
    await dialog.getByLabel(/^Reason/).fill("Pays at the end of the month");
    await shot(page, "3-ask");
    await dialog.getByRole("button", { name: "Send to admin" }).click();
    await expect(limitBox(page)).toContainText("Waiting for an admin");
  });

  test("2b. a saved bill that is not final shows as due, not as pay later credit", async ({
    page,
  }) => {
    const draft = await bills.readBill(bill.id, db);
    await bills.saveDraft(bill.id, desk, db);
    await loginAs(page, "reception");
    const list = page.getByRole("table", { name: "Patient collections" });
    await gotoReady(page, `${RECEPTION}?tab=shift`, () => list);
    await expect(patientRow(list).getByRole("cell").nth(8)).toHaveText("—");
    await expect(patientRow(list).getByRole("cell").nth(9)).toHaveText(
      fromPaise(bill.totals.payable),
    );
    await shot(page, "3b-collections-due");
    const table = page.getByRole("table", { name: "Due today" });
    await gotoReady(page, `${RECEPTION}?tab=dues`, () => table);
    await expect(patientRow(table)).toContainText("Not finalised");
    await shot(page, "3c-dues-due");
  });

  test("3. the admin approves it from Billing requests", async ({ page }) => {
    await loginAs(page, "admin");
    const table = page.getByRole("table", { name: "Billing requests" });
    await gotoReady(page, "/desk-requests", () => patientRow(table));
    await expect(patientRow(table)).toContainText("Pay later limit");
    await shot(page, "4-inbox");
    await patientRow(table)
      .getByRole("button", { name: /^Approve pay later limit/ })
      .click();
    await shot(page, "5-approve");
    await page.getByRole("dialog").getByRole("button", { name: "Approve limit" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("4. the bill now goes on pay later and shows as due, not collected", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, `${RECEPTION}?tab=bill&visit=${visit}`, () => pad(page));
    await pad(page).getByRole("checkbox", { name: "Pay later" }).check();
    await pad(page).getByRole("button", { name: "Finalise & print" }).click();
    await expectPdfInViewer(page, `/api/billing/bills/${bill.id}/bill.pdf`);
    await closePdfViewer(page);
    await expect(pad(page).getByRole("rowheader", { name: "Pay later credit" })).toBeVisible();
    await shot(page, "6-final");
    const list = page.getByRole("table", { name: "Patient collections" });
    await gotoReady(page, `${RECEPTION}?tab=shift`, () => list);
    await expect(patientRow(list).getByRole("cell").nth(8)).toHaveText(
      fromPaise(bill.totals.payable),
    );
    await expect(patientRow(list).getByRole("cell").nth(9)).toHaveText("—");
    await patientRow(list)
      .getByRole("button", { name: /Show payments of/ })
      .click();
    await expect(page.getByText("Nothing collected yet.")).toBeVisible();
    await shot(page, "7-collections-due");
  });

  test("5. the patient is found in all dues and pays", async ({ page }) => {
    await loginAs(page, "reception");
    const credit = page.getByRole("button", { name: "Pay later credit" });
    await gotoReady(page, `${RECEPTION}?tab=dues`, () => credit);
    await page.getByRole("button", { name: "All days" }).click();
    await page.getByLabel("Search dues").fill(`Credit ${tag}`);
    await expect(page.getByText("No bills match this search.")).toBeVisible();
    await credit.click();
    const table = page.getByRole("table", { name: "Pay later credit on all days" });
    await expect(patientRow(table)).toHaveCount(1);
    await expect(table.getByRole("row")).toHaveCount(2);
    await shot(page, "8-dues");
    await patientRow(table)
      .getByRole("button", { name: /Take payment/ })
      .click();
    await chooseOption(pad(page).getByLabel("Mode").first(), "Cash");
    await pad(page)
      .getByLabel("Amount Received")
      .fill(String(bill.totals.payable / 100));
    await pad(page)
      .getByRole("button", { name: /^Take payment/ })
      .click();
    await expect(pad(page).getByText("Pay later received")).toBeVisible();
    expect((await bills.readBill(bill.id, db)).totals.paid).toBe(bill.totals.payable);
    await shot(page, "9-paid");
    const list = page.getByRole("table", { name: "Patient collections" });
    await gotoReady(page, `${RECEPTION}?tab=shift`, () => list);
    await expect(patientRow(list).getByRole("cell").nth(7)).toHaveText(
      fromPaise(bill.totals.payable),
    );
    await expect(patientRow(list).getByRole("cell").nth(8)).toHaveText("—");
    await shot(page, "10-collections-received");
  });

  test("6. the dashboard shows both columns, and the admin can remove the extra limit", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    const table = page.getByRole("table", { name: /wise summary$/ });
    await gotoReady(page, "/billing/dashboard", () => table);
    await expect(table.getByRole("columnheader", { name: "Pay later credit" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Pay later received" })).toBeVisible();
    await shot(page, "11-dashboard");
    const inbox = page.getByRole("table", { name: "Billing requests" });
    await gotoReady(page, "/desk-requests", () =>
      page.getByRole("heading", { name: "Billing requests" }),
    );
    await patientRow(inbox)
      .getByRole("button", { name: /^Remove extra limit/ })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Reason/).fill("Paid in full");
    await dialog.getByRole("button", { name: "Remove extra limit" }).click();
    await expect(patientRow(inbox)).toContainText("Withdrawn");
    await shot(page, "12-removed");
  });
});
