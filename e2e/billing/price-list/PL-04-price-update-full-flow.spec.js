import { test, expect } from "@playwright/test";
import { getPool, query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { fieldName, pickOption, pickDate } from "../../helpers/pickers.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { daysUntil, financialYearEnd } from "../../../shared/financialYear.js";
import {
  autoConsultation,
  desk,
  extraVisit,
  newTag,
  setUp,
  tearDown,
} from "../phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const rates = await import("../../../server/services/billing/categoryRates.js");
const alerts = await import("../../../server/services/billing/rateEndingAlerts.js");

const db = getPool();
const tag = newTag();
const FAR_END = "2035-03-31";
let ids;
let autoBefore;
let yearEnd;
let oldBill;

const shiftDays = (isoDate, days) => {
  const day = new Date(`${isoDate}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};

const dressingName = () => `Dressing ${tag}`;
const parentLabel = () => `P4 CGHS ${tag}`;
const paidLabel = () => `${parentLabel()} › Paid`;
const grid = (page) => page.getByRole("table", { name: "Price list" });
const cell = (page, category, item) =>
  grid(page).getByLabel(`${category} price for ${item}`, { exact: true });

async function billFor(label, category) {
  const { visit } = await extraVisit(ids, label, { healthray: false });
  let bill = await bills.openDraft(visit, desk, db);
  bill = await bills.setCategory(bill.id, { category }, desk, db);
  return bills.addLine(bill.id, { item_id: ids.dressing }, desk, db);
}

async function payAndFinalise(bill) {
  await query(
    `INSERT INTO payments (bill_id, mode, amount, received_by) VALUES ($1, 'cash', $2, $3)`,
    [bill.id, (bill.totals.payable / 100).toFixed(2), desk.actorId],
  );
  return bills.finaliseBill(bill.id, { version: bill.version }, desk, db);
}

const openAlerts = (endDate) =>
  query(
    `SELECT title, link FROM notifications
      WHERE dedupe_key LIKE $1 AND resolved_at IS NULL`,
    [`${alerts.RATE_ENDING_KEY}${endDate}%`],
  ).then((r) => r.rows);

async function openPriceList(page, role = "admin") {
  await loginAs(page, role);
  await gotoReady(page, "/settings/price-list", () =>
    page.getByRole("button", { name: fieldName("Show") }),
  );
  await pickOption(page, "Show", "Procedures");
  await page.getByLabel("Search", { exact: true }).fill(`Dressing ${tag}`);
  await expect(grid(page).getByRole("row")).toHaveCount(2);
}

test.describe.serial("PL-04 price update, end to end", () => {
  test.describe.configure({ retries: 0 });

  test.beforeAll(async () => {
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
    yearEnd = financialYearEnd(ids.day);
    await query(`DELETE FROM notifications WHERE dedupe_key LIKE $1`, [
      `${alerts.RATE_ENDING_KEY}${yearEnd}%`,
    ]);
  });

  test.afterAll(async () => {
    await query(`DELETE FROM notifications WHERE dedupe_key LIKE $1`, [
      `${alerts.RATE_ENDING_KEY}%`,
    ]);
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await query(`DELETE FROM category_item_rates WHERE service_item_id = $1`, [ids.dressing]);
    await tearDown(ids);
  });

  test("1. before any change, a CGHS Paid bill charges the base price", async () => {
    oldBill = await payAndFinalise(await billFor("Before", ids.paid));
    expect(oldBill.status).toBe("final");
    expect(oldBill.totals.payable).toBe(50000);
  });

  test("2. admin changes the CGHS price on the Price list page and saves", async ({ page }) => {
    await openPriceList(page);
    await expect(cell(page, parentLabel(), dressingName())).toHaveAttribute("placeholder", "₹500");
    await cell(page, parentLabel(), dressingName()).fill("420");
    await page.getByRole("button", { name: "Save 1 change", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved 1 price" })).toBeVisible();
    await expect(cell(page, paidLabel(), dressingName())).toHaveAttribute("placeholder", "₹420");
    const { rows } = await query(
      `SELECT rate::text, valid_from::text, valid_to::text FROM category_item_rates
        WHERE scheme_code = $1 AND service_item_id = $2`,
      [ids.parent, ids.dressing],
    );
    expect(rows).toEqual([{ rate: "420.00", valid_from: ids.day, valid_to: yearEnd }]);
  });

  test("3. the next bill uses the new price; the finalised bill keeps the old one", async () => {
    const next = await billFor("After", ids.paid);
    expect(next.totals.payable).toBe(42000);
    const general = await billFor("General", null);
    expect(general.totals.payable).toBe(50000);
    const before = await bills.readBill(oldBill.id, db);
    expect(before.totals.payable).toBe(50000);
  });

  test("4. a week before the year ends, admin gets a bell notification that opens the page", async ({
    page,
  }) => {
    const weekBefore = shiftDays(yearEnd, -7);
    expect(daysUntil(weekBefore, yearEnd)).toBe(7);
    const result = await alerts.runRateEndingSweep(db, weekBefore);
    expect(result).toMatchObject({ stage: 7, raised: true });
    expect(await openAlerts(yearEnd)).toEqual([
      { title: "Category prices end in 1 week", link: "/settings/price-list" },
    ]);

    await loginAs(page, "admin");
    await gotoReady(page, "/settings/category-rates", () =>
      page.getByRole("button", { name: /^Notifications/ }),
    );
    const bell = page.getByRole("button", { name: /^Notifications, \d+ unread$/ });
    await expect(bell).toBeVisible({ timeout: 20000 });
    await bell.click();
    const panel = page.getByRole("dialog", { name: "Notifications" });
    const alert = panel.getByRole("button", { name: /Category prices end in 1 week/ });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Attention");
    await expect(alert).toContainText(/ends? on 31 Mar \d{4}/);
    await alert.click();
    await expect(page).toHaveURL(/\/settings\/price-list$/);
    await expect(page.getByRole("heading", { level: 2, name: "Price list" })).toBeVisible();
  });

  test("5. reception admin does not get the admin notification", async ({ page }) => {
    await loginAs(page, "reception_admin");
    await gotoReady(page, "/settings/category-rates", () =>
      page.getByRole("button", { name: /^Notifications/ }),
    );
    await page.getByRole("button", { name: /^Notifications/ }).click();
    await expect(
      page
        .getByRole("dialog", { name: "Notifications" })
        .getByRole("button", { name: /Category prices end/ }),
    ).toHaveCount(0);
  });

  test("6. the day before and on the day, the notification turns urgent", async () => {
    await alerts.runRateEndingSweep(db, shiftDays(yearEnd, -1));
    expect(await openAlerts(yearEnd)).toEqual([
      { title: "Category prices end in 1 day", link: "/settings/price-list" },
    ]);
    await alerts.runRateEndingSweep(db, yearEnd);
    const { rows } = await query(
      `SELECT title, severity FROM notifications
        WHERE dedupe_key LIKE $1 AND resolved_at IS NULL`,
      [`${alerts.RATE_ENDING_KEY}${yearEnd}%`],
    );
    expect(rows).toEqual([{ title: "Category prices end today", severity: "critical" }]);
  });

  test("7. Carry prices forward copies the ending prices into the next year", async ({ page }) => {
    await rates.saveRate(
      {
        scheme_code: ids.pensioner,
        service_item_id: ids.dressing,
        rate: 300,
        valid_from: "2034-04-01",
        valid_to: FAR_END,
      },
      desk,
      db,
    );
    await page.route("**/api/billing/master/price-list?*", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.ending = {
        end_date: FAR_END,
        days_left: 5,
        next: { from: "2035-04-01", to: "2036-03-31" },
        rates: 1,
        categories: 1,
      };
      await route.fulfill({ response, json: body });
    });
    await openPriceList(page);
    const banner = page.getByRole("status").filter({ hasText: "in 5 days" });
    await expect(banner).toContainText("1 price across 1 category ends in 5 days");
    await banner.getByRole("button", { name: "Carry prices forward", exact: true }).click();
    await page.getByRole("button", { name: "Carry forward", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: /Carried \d+ prices? into 1 Apr 2035/ }),
    ).toBeVisible();
    const { rows } = await query(
      `SELECT rate::text, valid_from::text, valid_to::text FROM category_item_rates
        WHERE scheme_code = $1 AND service_item_id = $2 ORDER BY valid_from`,
      [ids.pensioner, ids.dressing],
    );
    expect(rows).toEqual([
      { rate: "300.00", valid_from: "2034-04-01", valid_to: FAR_END },
      { rate: "300.00", valid_from: "2035-04-01", valid_to: "2036-03-31" },
    ]);
  });
});
