import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const read = (page) =>
  page.locator(".station-bar").evaluate((bar) => {
    const box = (selector) => bar.querySelector(selector).getBoundingClientRect();
    const title = box(".station-bar-title");
    const sub = box(".station-bar-sub");
    const tools = box(".station-bar-tools");
    const search = box(".sbox__input");
    const date = box(".sd-filter");
    return {
      clear: search.right <= date.left || search.bottom <= date.top,
      height: Math.round(bar.getBoundingClientRect().height),
      sideways: bar.scrollWidth - bar.clientWidth,
      labels: getComputedStyle(bar.querySelector(".hdr-label")).display !== "none",
      subBelow: sub.top >= title.bottom - 1,
      toolsBeside: tools.top < title.bottom,
    };
  });

test.describe("G216 station header fits its space", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1700, height: 800 });
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/rx", () => page.getByText(/at the desk ·/));
  });

  test("1. labels and one line with room, then icons, then a second line", async ({
    page,
  }, info) => {
    const bar = page.locator(".station-bar");
    await expect.poll(() => read(page)).toMatchObject({ labels: true, subBelow: false });
    await bar.screenshot({ path: info.outputPath("1700.png") });

    await page.setViewportSize({ width: 1500, height: 800 });
    await expect
      .poll(() => read(page))
      .toMatchObject({
        labels: false,
        subBelow: false,
        toolsBeside: true,
        sideways: 0,
        clear: true,
      });
    expect((await read(page)).height).toBeLessThanOrEqual(46);
    await bar.screenshot({ path: info.outputPath("1500.png") });

    for (const width of [1366, 1280, 1200]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(() => read(page), { message: `${width}px` })
        .toMatchObject({
          labels: false,
          subBelow: true,
          toolsBeside: true,
          sideways: 0,
          clear: true,
        });
      expect((await read(page)).height, `${width}px`).toBeLessThanOrEqual(56);
      await bar.screenshot({ path: info.outputPath(`${width}.png`) });
    }

    await page.setViewportSize({ width: 390, height: 800 });
    await expect
      .poll(() => read(page))
      .toMatchObject({ labels: false, subBelow: true, sideways: 0, clear: true });
    await bar.screenshot({ path: info.outputPath("390.png") });

    await page.setViewportSize({ width: 1700, height: 800 });
    await expect.poll(() => read(page)).toMatchObject({ labels: true, subBelow: false });
  });

  test("3. a long staff name does not push the header onto another row", async ({ page }, info) => {
    await page.locator(".hdr-actions .hdr-user__name").evaluate((el) => {
      el.textContent = "Dr. Venkatanarasimharajuvaripeta Subramaniam";
    });
    for (const width of [1366, 1280, 1200]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(() => read(page), { message: `${width}px` })
        .toMatchObject({ labels: false, toolsBeside: true, sideways: 0, clear: true });
      expect((await read(page)).height, `${width}px`).toBeLessThanOrEqual(56);
      await page.locator(".station-bar").screenshot({ path: info.outputPath(`${width}.png`) });
    }
  });

  test("2. the icon still names itself and opens the patient search", async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    const search = page.getByRole("link", { name: "Search patient" });
    await expect(search).toHaveAttribute("title", "Search patient");
    await search.click();
    await expect(page).toHaveURL(/\/find$/);
  });
});
