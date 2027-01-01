import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const POPUP_MAX_WIDTH = 500;
const SCREEN_MARGIN = 32;

const overflowing = (dialog) =>
  dialog.evaluate((el) => {
    const edge = el.getBoundingClientRect();
    return [...el.querySelectorAll("h2, label, input, button")]
      .filter((child) => {
        const box = child.getBoundingClientRect();
        return box.left < edge.left || box.right > edge.right;
      })
      .map((child) => child.textContent || child.id);
  });

for (const [label, viewport] of [
  ["laptop", { width: 1366, height: 768 }],
  ["phone", { width: 390, height: 800 }],
]) {
  test(`LC19 the add test popup opens full width on a ${label}`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await loginAs(page, "admin");
    const add = page.getByRole("button", { name: "+ Add test", exact: true });
    await gotoReady(page, "/settings/tests", () => add);
    await add.click();
    const dialog = page.getByRole("dialog", { name: "Add a test", exact: true });
    await expect(dialog.getByLabel("Test name", { exact: true })).toBeFocused();
    await page.screenshot({ path: info.outputPath("popup.png") });
    const { width } = await dialog.boundingBox();
    expect(width).toBeCloseTo(Math.min(POPUP_MAX_WIDTH, viewport.width - SCREEN_MARGIN), 0);
    expect(await overflowing(dialog)).toEqual([]);
    await dialog.getByRole("button", { name: "Station Lab", exact: true }).click();
    await page.getByRole("option", { name: "Machine", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Station Machine" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
}
