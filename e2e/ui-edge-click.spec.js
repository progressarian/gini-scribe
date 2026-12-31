import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth.mjs";

const EDGE = 0.6;
const HOLD_MS = 200;
const SIDEBAR_PADDING = 8;

const pressAt = async (page, [x, y]) => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(HOLD_MS);
  await page.mouse.up();
};

const edgesOf = ({ x, y, width, height }, outside = 0) => ({
  left: [x + EDGE - outside, y + height / 2],
  right: [x + width - EDGE + outside, y + height / 2],
  top: [x + width / 2, y + EDGE],
  bottom: [x + width / 2, y + height - EDGE],
});

const openPage = async (page, sidebar) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript((mode) => localStorage.setItem("gini_sidebar_mode", mode), sidebar);
  await loginAs(page, "admin");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Pharmacy", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
};

test("a press on any edge of a sidebar menu opens it", async ({ page }) => {
  await openPage(page, "open");
  const menu = page.getByRole("button", { name: "Pharmacy", exact: true });
  let open = (await menu.getAttribute("aria-expanded")) === "true";
  for (const outside of [0, SIDEBAR_PADDING - 1]) {
    for (const [edge, point] of Object.entries(edgesOf(await menu.boundingBox(), outside))) {
      await pressAt(page, point);
      open = !open;
      await expect(menu, `${edge} edge, ${outside}px out`).toHaveAttribute(
        "aria-expanded",
        String(open),
        { timeout: 2000 },
      );
    }
  }
});

test("a press on any edge of the account button opens its menu", async ({ page }) => {
  await openPage(page, "open");
  const account = page.locator(".hdr-user");
  const dialog = page.getByRole("dialog", { name: "Your account" });
  for (const [edge, point] of Object.entries(edgesOf(await account.boundingBox()))) {
    await pressAt(page, point);
    await expect(dialog, `${edge} edge`).toBeVisible({ timeout: 2000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});

test("with the sidebar opening on hover, a first press on an icon's edge works", async ({
  page,
}) => {
  await openPage(page, "hover");
  const account = page.getByRole("complementary").getByRole("button", { name: /^Account:/ });
  const dialog = page.getByRole("dialog", { name: "Your account" });
  const edges = edgesOf(await account.boundingBox(), SIDEBAR_PADDING - 1);
  for (const [edge, point] of Object.entries(edges)) {
    await pressAt(page, point);
    await expect(dialog, `${edge} edge`).toBeVisible({ timeout: 2000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.evaluate(() => document.activeElement?.blur());
    await page.mouse.move(900, 400);
    await expect(page.locator(".side--rail")).toBeVisible();
  }
});
