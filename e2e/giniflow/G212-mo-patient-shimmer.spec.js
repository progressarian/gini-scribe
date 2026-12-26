import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";

const VISIT = "00000000-0000-4000-8000-000000000212";

test.describe("G212 MO patient shimmer", () => {
  for (const [size, viewport] of Object.entries({
    laptop: { width: 1366, height: 768 },
    phone: { width: 390, height: 844 },
  })) {
    test(`fills the patient side from the top on a ${size}`, async ({ page }, info) => {
      await page.setViewportSize(viewport);
      let release;
      const held = new Promise((resolve) => (release = resolve));
      await page.route(`**/stations/mo/${VISIT}`, async (route) => {
        await held;
        await route.fulfill({ status: 404, json: { error: "Visit not found" } });
      });
      await loginAs(page, "admin");
      await page.goto(`/giniflow/station/mo?visit=${VISIT}`);

      const loading = page.getByRole("status").filter({ hasText: "Loading the patient" });
      await expect(loading).toBeVisible();
      const gaps = await page.locator(".mo-detail").evaluate((pane) => {
        const box = pane.getBoundingClientRect();
        const bar = pane.querySelector(".sd-mobile-bar").getBoundingClientRect();
        const shimmer = pane.querySelector(".mo-pl").getBoundingClientRect();
        return {
          above: shimmer.top - Math.max(box.top, bar.bottom),
          below: box.bottom - shimmer.bottom,
          sideways: pane.scrollWidth - pane.clientWidth,
        };
      });
      expect(gaps.above).toBeLessThanOrEqual(2);
      expect(gaps.below).toBeLessThanOrEqual(2);
      expect(gaps.sideways).toBe(0);
      await page.screenshot({ path: info.outputPath(`${size}.png`) });

      release();
      await expect(loading).toHaveCount(0, { timeout: 25_000 });
      await expect(page.getByText("Unable to load this patient")).toBeVisible();
    });
  }
});
