import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const PAGE = "/settings/services";
const nav = (page) => page.getByRole("navigation", { name: "Main navigation" });
const panel = (page) => page.locator(".side__panel");
const app = (page) => page.locator(".app");
const widthOf = async (locator) => Math.round((await locator.boundingBox()).width);
const leftOf = async (locator) => Math.round((await locator.boundingBox()).x);

const openPage = async (page, { mode, role = "admin", width = 1280, path = PAGE } = {}) => {
  await page.setViewportSize({ width, height: 720 });
  await loginAs(page, role);
  if (mode) {
    await page.addInitScript((value) => {
      if (!localStorage.getItem("gini_sidebar_mode"))
        localStorage.setItem("gini_sidebar_mode", value);
    }, mode);
  }
  await gotoReady(page, path, () => app(page).locator(".header"));
};

const chooseMode = async (page, label) => {
  await page.getByRole("button", { name: /^Sidebar: / }).click();
  await page.getByRole("menuitemradio", { name: label, exact: true }).click();
};

test.describe("App sidebar", () => {
  test("1. open, closed and hover can be chosen and the choice survives a reload", async ({
    page,
  }, info) => {
    await openPage(page, { mode: "open" });
    await expect.poll(() => widthOf(panel(page))).toBe(232);
    await expect.poll(() => leftOf(app(page))).toBe(232);
    await expect(nav(page).getByText(/\p{Extended_Pictographic}/u)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("open.png") });

    await chooseMode(page, "Closed");
    await expect.poll(() => widthOf(panel(page))).toBe(56);
    await expect.poll(() => leftOf(app(page))).toBe(56);
    await page.reload();
    await expect(nav(page)).toBeVisible();
    await expect.poll(() => widthOf(panel(page))).toBe(56);
    await page.screenshot({ path: info.outputPath("closed.png") });

    await chooseMode(page, "Open on hover");
    await page.mouse.move(900, 400);
    await expect.poll(() => widthOf(panel(page))).toBe(56);
    await panel(page).hover();
    await expect.poll(() => widthOf(panel(page))).toBe(232);
    expect(await leftOf(app(page))).toBe(56);
    await page.screenshot({ path: info.outputPath("hover.png") });
    await page.mouse.move(900, 400);
    await expect.poll(() => widthOf(panel(page))).toBe(56);
  });

  test("2. a closed sidebar names its icons and opens group pages beside them", async ({
    page,
  }, info) => {
    await openPage(page, { mode: "closed" });
    await nav(page).getByRole("link", { name: "Find", exact: true }).hover();
    await expect(page.locator(".side__tip")).toHaveText("Find");
    await nav(page)
      .getByRole("button", { name: /^Billing/ })
      .hover();
    const flyout = page.getByRole("menu", { name: "Billing" });
    await expect(flyout).toBeVisible();
    expect(await leftOf(flyout)).toBeGreaterThanOrEqual(56);
    await page.screenshot({ path: info.outputPath("flyout.png") });
    await flyout.getByRole("menuitem", { name: "Memberships" }).click();
    await expect(page).toHaveURL(/\/billing\/memberships$/);
    await expect(flyout).toHaveCount(0);
  });

  test("3. the keyboard opens the hover sidebar and its groups", async ({ page }) => {
    await openPage(page, { mode: "hover" });
    await expect.poll(() => widthOf(panel(page))).toBe(56);
    const group = nav(page).getByRole("button", { name: /^GHM/ });
    await group.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(group).toBeFocused();
    await expect.poll(() => widthOf(panel(page))).toBe(232);
    await page.keyboard.press("Enter");
    await expect(nav(page).getByRole("link", { name: "GHM Ops" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(nav(page).getByRole("link", { name: "OBT Dashboard" })).toBeFocused();
  });

  test("4. an open sidebar shows the current page inside its group", async ({ page }) => {
    await openPage(page, { mode: "open", path: "/billing/memberships" });
    await expect(nav(page).getByRole("link", { name: "Memberships" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await nav(page)
      .getByRole("button", { name: /^Billing/ })
      .click();
    await expect(nav(page).getByRole("link", { name: "Memberships" })).toHaveCount(0);
  });

  test("5. a phone gets a drawer that closes on Escape and after choosing a page", async ({
    page,
  }, info) => {
    await openPage(page, { width: 390 });
    await expect(nav(page)).toHaveCount(0);
    expect(await leftOf(app(page))).toBe(0);
    const menu = page.getByRole("button", { name: "Open menu" });
    await menu.click();
    await expect(nav(page)).toBeVisible();
    await page.screenshot({ path: info.outputPath("drawer.png") });
    await page.keyboard.press("Escape");
    await expect(nav(page)).toHaveCount(0);
    await expect(menu).toBeFocused();
    await menu.click();
    await nav(page).getByRole("link", { name: "Find", exact: true }).click();
    await expect(page).toHaveURL(/\/find/);
    await expect(nav(page)).toHaveCount(0);
  });

  test("7. logout in the sidebar works when closed and from the phone drawer", async ({
    page,
  }, info) => {
    const logout = panel(page).getByRole("button", { name: "Logout" });
    await page.route("**/api/auth/logout", (route) => route.fulfill({ json: {} }));
    await openPage(page, { mode: "closed" });
    await logout.hover();
    await expect(page.locator(".side__tip")).toHaveText("Logout");
    await page.screenshot({ path: info.outputPath("logout.png") });
    await logout.click();
    await expect(page).toHaveURL(/\/login/);

    await openPage(page, { width: 390 });
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.screenshot({ path: info.outputPath("logout-phone.png") });
    await logout.click();
    await expect(page).toHaveURL(/\/login/);
  });

  test("6. full-height floor screens fit beside the sidebar", async ({ page }, info) => {
    for (const mode of ["open", "closed"]) {
      await openPage(page, { path: "/giniflow/manager" });
      await page.evaluate((value) => localStorage.setItem("gini_sidebar_mode", value), mode);
      await page.reload();
      await expect(nav(page)).toBeVisible();
      await expect(page.locator(".gf")).toBeVisible();
      await expect(page.locator(".ld-label")).toHaveCount(0);
      const over = () =>
        page.evaluate(() => {
          const root = document.documentElement;
          return Math.max(
            root.scrollWidth - root.clientWidth,
            root.scrollHeight - root.clientHeight,
          );
        });
      await expect.poll(over).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath(`floor-${mode}.png`) });
    }
  });
});
