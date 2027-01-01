import { test, expect } from "@playwright/test";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { DAY1, WINDOW, dropSheet, seedSheet } from "./patient-sheet-seed.mjs";

let seed;
const table = (page) => page.getByRole("table", { name: "OPD master sheet" });
const link = (extra = "") =>
  `/billing/patient-sheet?from=${WINDOW.from}&to=${WINDOW.to}&q=${seed.tag}${extra}`;
const open = (page, extra) => gotoReady(page, link(extra), () => table(page));

test.describe.serial("PS-02 OPD master sheet page", () => {
  test.beforeAll(async () => {
    test.setTimeout(180000);
    seed = await seedSheet();
  });
  test.afterAll(async () => {
    if (seed) await dropSheet(seed);
  });

  test("1. shows the rows, the groups and the grand total", async ({ page }, info) => {
    await loginAs(page, "admin");
    await open(page);
    await expect(table(page).locator("tbody tr")).toHaveCount(3);
    await expect(table(page).locator("tfoot")).toContainText("Grand Total");
    await expect(table(page).locator("tfoot")).toContainText("3 patient visits");
    await page.locator(".tabs").hover();
    await expect(page.getByRole("link", { name: /OPD master sheet/ })).toBeVisible();
    await page.mouse.move(900, 400);
    await page.screenshot({ path: info.outputPath("sheet.png") });
    const region = page.getByRole("region", { name: "OPD master sheet table" });
    await region.evaluate((el) => el.scrollTo({ left: 1500 }));
    const box = await region.boundingBox();
    const bill = await table(page).locator("tbody tr").first().locator("td").first().boundingBox();
    expect(Math.abs(bill.x - box.x)).toBeLessThan(3);
    await page.screenshot({ path: info.outputPath("scrolled.png") });
  });

  test("2. a pinned column moves left, survives a reload, and unpins", async ({ page }) => {
    await loginAs(page, "admin");
    await open(page);
    await table(page).getByRole("button", { name: "Pin Net Revenue column", exact: true }).click();
    const third = () => table(page).locator("thead th").nth(2);
    await expect(third()).toContainText("Net Revenue");
    await page.reload();
    await expect(third()).toContainText("Net Revenue");
    await table(page).getByRole("button", { name: "Unpin Net Revenue column" }).click();
    await expect(third()).not.toContainText("Net Revenue");
  });

  test("3. filters, empty state and reset", async ({ page }) => {
    await loginAs(page, "admin");
    await open(page);
    await page.getByRole("button", { name: /^Filters/ }).click();
    await page
      .getByRole("button", { name: "Payment mode" })
      .or(page.getByLabel("Payment mode"))
      .first()
      .click();
    await page.getByRole("option", { name: "UPI", exact: true }).click();
    await expect(page).toHaveURL(/mode=upi/);
    await expect(table(page).locator("tbody tr")).toHaveCount(1);
    await gotoReady(page, link("&visit_type=follow_up"), () =>
      page.getByText("No patient visits match these filters"),
    );
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(page).toHaveURL(/\/billing\/patient-sheet$/);
  });

  test("3b. a filter takes several choices and keeps them after a reload", async ({
    page,
  }, info) => {
    await loginAs(page, "admin");
    await open(page);
    await page.getByRole("button", { name: /^Filters/ }).click();
    const mode = page.getByRole("button", { name: "Payment mode", exact: true });
    const option = (name) => page.getByRole("option", { name, exact: true });
    await mode.click();
    await option("UPI").click();
    await option("Card").click();
    await expect(option("UPI")).toHaveAttribute("aria-selected", "true");
    await expect(option("Card")).toHaveAttribute("aria-selected", "true");
    await expect(option("Any mode")).toHaveAttribute("aria-selected", "false");
    await expect(mode).toHaveText("2 selected");
    await expect(mode).toHaveAttribute("title", "Card, UPI");
    await expect(table(page).locator("tbody tr")).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("several.png") });
    await page.reload();
    await expect(page.getByRole("button", { name: "Filters (1)" })).toBeVisible();
    await expect(table(page).locator("tbody tr")).toHaveCount(1);
    await page.getByRole("button", { name: "Filters (1)" }).click();
    await expect(mode).toHaveText("2 selected");
    await mode.click();
    await option("Card").click();
    await expect(mode).toHaveText("UPI");
    await option("Any mode").click();
    await expect(mode).toHaveText("Any mode");
    await expect(table(page).locator("tbody tr")).toHaveCount(3);
  });

  test("3c. removing a category drops only its own sub-categories", async ({ page }) => {
    await loginAs(page, "admin");
    await page.route("**/api/billing/patient-sheet?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.options = {
        ...body.options,
        categories: ["a", "b"].map((value) => ({ value, label: `Cat ${value}` })),
        sub_categories: ["a", "b"].map((parent) => ({
          value: `${parent}1`,
          label: `Sub ${parent}`,
          parent,
        })),
      };
      await route.fulfill({ response, json: body });
    });
    await gotoReady(page, link("&category=a,b&sub_category=a1,b1"), () =>
      page.getByText("No patient visits match these filters"),
    );
    await page.getByRole("button", { name: "Filters (2)" }).click();
    await page.getByRole("button", { name: "Category", exact: true }).click();
    await page.getByRole("option", { name: "Cat a", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sub-category", exact: true })).toHaveText(
      "Sub b",
    );
    await expect(page).toHaveURL(/[?&]category=b&sub_category=b1/);
  });

  test("4. a failed load offers a retry, and a bad range is explained", async ({ page }) => {
    await loginAs(page, "admin");
    await page.route("**/api/billing/patient-sheet?**", (route) =>
      route.fulfill({ status: 400, json: { error: "Try later" } }),
    );
    await gotoReady(page, link(), () => page.getByText("Unable to load the OPD master sheet"));
    await page.unroute("**/api/billing/patient-sheet?**");
    await page.getByRole("button", { name: /try again/i }).click();
    await expect(table(page)).toBeVisible();
    await gotoReady(page, `/billing/patient-sheet?from=${DAY1}&to=2020-01-01`, () =>
      page.getByText("The end date must be on or after the start date"),
    );
  });

  test("5. downloads the Excel file", async ({ page }) => {
    await loginAs(page, "admin");
    await open(page);
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download Excel" }).click(),
    ]);
    expect(file.suggestedFilename()).toMatch(/^opd-master-sheet.*\.xlsx$/);
  });

  test("6. a phone has no sideways page scroll", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "admin");
    await open(page);
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over).toBeLessThanOrEqual(1);
  });

  test("7. reception cannot open it", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/billing/patient-sheet", () => page.locator(".tabs"));
    await expect(page).not.toHaveURL(/patient-sheet/);
    await expect(table(page)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /OPD master sheet/ })).toHaveCount(0);
  });
});
