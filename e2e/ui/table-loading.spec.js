import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { dropSheet, seedSheet, WINDOW } from "../billing/patient-sheet/patient-sheet-seed.mjs";

const badge = (page) => page.locator(".tload");

async function holdRequests(page, pattern) {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  await page.route(pattern, async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

const refocus = (page) =>
  page.evaluate(() => window.dispatchEvent(new Event("visibilitychange", { bubbles: true })));

async function expectTopRight(page, scroller) {
  const [label, area] = await Promise.all([
    page.locator(".tload__badge").boundingBox(),
    scroller.boundingBox(),
  ]);
  const right = area.x + area.width;
  expect(label.x + label.width).toBeLessThanOrEqual(right);
  expect(right - (label.x + label.width)).toBeLessThan(40);
  expect(label.y - area.y).toBeGreaterThanOrEqual(0);
  expect(label.y - area.y).toBeLessThan(20);
}

test.describe.serial("Loading badge on tables", () => {
  let seed;
  test.beforeAll(async () => {
    test.setTimeout(180000);
    seed = await seedSheet();
  });
  test.afterAll(async () => {
    if (seed) await dropSheet(seed);
  });

  for (const width of [1366, 390]) {
    test(`a filter change shows the badge until the rows arrive at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 800 });
      await loginAs(page, "admin");
      const table = page.getByRole("table", { name: "OPD master sheet" });
      await gotoReady(
        page,
        `/billing/patient-sheet?from=${WINDOW.from}&to=${WINDOW.to}&q=${seed.tag}`,
        () => table,
      );
      await expect(badge(page)).toHaveCount(0);
      const region = page.getByRole("region", { name: "OPD master sheet table" });
      const offset = async () => (await table.boundingBox()).y - (await region.boundingBox()).y;
      const before = await offset();
      const release = await holdRequests(page, "**/api/billing/patient-sheet?**");
      await page.getByRole("button", { name: /^Filters/ }).click();
      await page.getByRole("button", { name: "Payment mode", exact: true }).click();
      await page.getByRole("option", { name: "UPI", exact: true }).click();
      await page.keyboard.press("Escape");
      await expect(badge(page)).toHaveText("Loading…");
      await expect(badge(page)).toHaveCSS("opacity", "1");
      await expectTopRight(page, region);
      await region.evaluate((el) => el.scrollTo({ left: 900 }));
      await expectTopRight(page, region);
      expect(await offset()).toBe(before);
      await page.screenshot({ path: info.outputPath("loading.png") });
      release();
      await expect(badge(page)).toHaveCount(0);
      await expect(table.locator("tbody tr")).toHaveCount(1);
    });
  }

  for (const [path, api, name] of [
    ["/settings/tests", "**/api/giniflow/test-catalog", null],
    ["/settings/services", "**/api/billing/master/items?**", "Items"],
    ["/settings/price-list", "**/api/billing/master/price-list?**", null],
  ]) {
    test(`${path} shows the badge while it reads again`, async ({ page }) => {
      await loginAs(page, "admin");
      const table = name ? page.getByRole("table", { name }) : page.getByRole("table").first();
      await gotoReady(page, path, () => table);
      await expect(badge(page)).toHaveCount(0);
      const release = await holdRequests(page, api);
      await refocus(page);
      await expect(badge(page)).toHaveText("Loading…");
      await expectTopRight(page, page.locator(".fset__scroll").filter({ has: table }));
      release();
      await expect(badge(page)).toHaveCount(0);
    });
  }
});
