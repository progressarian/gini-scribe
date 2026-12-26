import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";

const PURPLE = "rgb(124, 58, 237)";

const PAGES = [
  { path: "/flow/consultants", api: "**/api/flow/visits**", label: "Loading consultants…" },
  {
    path: "/giniflow/station/referrals",
    api: "**/api/giniflow/**referral**",
    label: "Loading referrals…",
  },
  { path: "/messages", api: "**/api/conversations**", label: "Loading conversations…" },
  {
    path: "/settings/services",
    api: "**/api/billing/master/groups**",
    label: "Loading services…",
  },
  {
    path: "/settings/tests",
    api: "**/api/**catalog**",
    label: "Loading the catalogue…",
  },
];

async function hold(page, pattern) {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(pattern, async (route) => {
    await held;
    await route.fallback();
  });
  return release;
}

const shimmer = (page, label) => page.getByRole("status").filter({ hasText: label });

test.describe("V16 page loading shimmer", () => {
  for (const { path, api, label } of PAGES) {
    test(`${path} shimmers until its data arrives`, async ({ page }, info) => {
      await loginAs(page, "admin");
      const release = await hold(page, api);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto(path);
      const loading = shimmer(page, label);
      await expect(loading).toBeVisible();
      await expect(loading.locator(".shimmer").first()).toBeVisible();
      expect((await loading.boundingBox()).width).toBeGreaterThan(150);
      await page.screenshot({ path: info.outputPath("loading-desktop.png") });
      await page.setViewportSize({ width: 390, height: 800 });
      await page.screenshot({ path: info.outputPath("loading-phone.png") });
      release();
      await expect(loading).toHaveCount(0);
    });
  }

  test("home tiles shimmer, then show a dash when the numbers fail", async ({ page }, info) => {
    await loginAs(page, "admin");
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/api/home-stats**", async (route) => {
      await held;
      await route.fulfill({ status: 500, json: { error: "boom" } });
    });
    await page.goto("/");
    const tile = page.getByRole("group", { name: "Total appointments" });
    await expect(tile.locator(".shimmer")).toBeVisible();
    await page.screenshot({ path: info.outputPath("home-loading.png") });
    release();
    await expect(tile).toContainText("Not loaded yet", { timeout: 20_000 });
    await expect(tile.locator(".shimmer")).toHaveCount(0);
  });

  test("a failed load shows the error, not an endless shimmer", async ({ page }) => {
    await loginAs(page, "admin");
    await page.route("**/api/billing/master/groups**", (route) =>
      route.fulfill({ status: 500, json: { error: "boom" } }),
    );
    await page.goto("/settings/services");
    await expect(page.getByText("Could not load the services.")).toBeVisible({ timeout: 20_000 });
    await expect(shimmer(page, "Loading services…")).toHaveCount(0);
  });

  test("a hard refresh shimmers while the login is checked", async ({ page }) => {
    await loginAs(page, "admin");
    const release = await hold(page, "**/api/auth/**");
    await page.goto("/messages");
    await expect(shimmer(page, "Loading the page…")).toBeVisible();
    release();
    await expect(shimmer(page, "Loading the page…")).toHaveCount(0);
  });

  test("the top bar is purple", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/");
    await expect(page.getByRole("group", { name: "Total appointments" })).toBeVisible();
    const color = await page.evaluate(() => {
      const bar = document.createElement("div");
      bar.className = "savingbar";
      document.body.append(bar);
      return getComputedStyle(bar, "::before").backgroundColor;
    });
    expect(color).toBe(PURPLE);
  });
});
