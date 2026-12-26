import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const SUMMARY = "**/api/giniflow/stations/summary";
const cards = (page) => page.locator(".role-grid").getByRole("link");
const open = (page) =>
  gotoReady(page, "/giniflow/stations", () => page.getByText(/^Choose your station/));

test.describe("G210 stations launcher", () => {
  test("1. admin sees every station with an icon and a count, and a card opens its station", async ({
    page,
  }, info) => {
    await loginAs(page, "admin");
    await open(page);
    await expect(cards(page).first()).toBeVisible();
    const total = await cards(page).count();
    expect(total).toBeGreaterThan(10);
    await expect(cards(page).locator(".rc-ico svg")).toHaveCount(total);
    await expect(page.locator(".gf-land").getByText(/\p{Extended_Pictographic}/u)).toHaveCount(0);
    await expect(page.locator(".rc-loading")).toHaveCount(0);
    await expect(cards(page).locator(".rc-count--red", { hasText: /^0 / })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("stations.png") });
    await page.setViewportSize({ width: 390, height: 800 });
    const over = await page
      .locator(".gf-land")
      .evaluate((el) => Math.max(el.scrollWidth - el.clientWidth, 0));
    expect(over).toBe(0);
    await page.screenshot({ path: info.outputPath("stations-phone.png") });
    await cards(page).filter({ hasText: "Vitals Station" }).click();
    await expect(page).toHaveURL(/\/giniflow\/station\/vitals$/);
  });

  test("2. a consultant sees only their own stations", async ({ page }) => {
    await loginAs(page, "rahul");
    await open(page);
    await expect(cards(page).filter({ hasText: "Consultant" })).toHaveCount(1);
    await expect(cards(page).filter({ hasText: "Pharmacy" })).toHaveCount(0);
  });

  test("3. a bottleneck is named, and a failed count still leaves the station open", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await page.route(SUMMARY, (route) =>
      route.fulfill({ json: { stations: {}, bottleneck: { station: "lab", label: "Lab" } } }),
    );
    await open(page);
    await expect(page.locator(".land-alert")).toHaveText("Bottleneck right now: Lab");
    await page.unroute(SUMMARY);
    await page.route(SUMMARY, (route) => route.fulfill({ status: 500, json: { error: "x" } }));
    await page.reload();
    await expect(page.getByText("Count unavailable").first()).toBeVisible({ timeout: 30000 });
    await expect(cards(page).first()).toHaveAttribute("href", /\/giniflow\//);
  });
});
