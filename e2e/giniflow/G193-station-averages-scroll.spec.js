import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

test("G193 the station averages stay on one row and scroll sideways", async ({ page }) => {
  await loginAs(page, "admin");
  const row = page.getByRole("region", { name: "Average time at each station today" });
  await gotoReady(page, "/giniflow/manager", () => row);
  const total = row.getByTitle("Total journey target");

  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 768 });
    const tops = await row
      .locator(".pf")
      .evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().top)));
    expect(tops.length).toBeGreaterThan(6);
    expect(new Set(tops).size).toBe(1);
    await row.evaluate((el) => el.scrollTo({ left: 0 }));
    await expect(total).not.toBeInViewport();
    await page.screenshot({ path: `e2e/.artifacts/station-averages-${width}.png` });

    await row.hover();
    await page.mouse.wheel(3000, 0);
    await expect(total).toBeInViewport({ ratio: 1 });
    const pageSpill = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(pageSpill).toBeLessThanOrEqual(0);
  }

  await page.setViewportSize({ width: 2200, height: 900 });
  await expect(total).toBeInViewport({ ratio: 1 });
  expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
