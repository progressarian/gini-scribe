import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const SHOTS = process.env.HOME_SHOTS;
const WITH_STATION_BAR = [
  "/",
  "/find",
  "/refills",
  "/billing/dashboard",
  "/billing/reports",
  "/giniflow/station/reception",
  "/giniflow/station/lab",
  "/giniflow/station/vitals",
  "/giniflow/manager",
  "/pharmacy/stock",
  "/obt-dashboard",
  "/admin/blocklist",
];
const WITH_PAGE_BAR = [
  "/ghm",
  "/settings/services",
  "/settings/medicine-order",
  "/giniflow/stations",
  "/crm/home",
  "/messages",
];

const account = (page) => page.locator(".hdr-user");
const search = (page) => page.locator(".hdr-search");
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/hdr-${name}.png` });
};
const nameOf = (path) => path.replaceAll("/", "_");

async function expectOneHeader(page, path) {
  await expect(account(page), path).toHaveCount(1);
  await expect(search(page), path).toHaveCount(path === "/find" ? 0 : 1);
  await expect(page.locator(".hdr-actions .notif-bell"), path).toBeVisible();
  const { width } = page.viewportSize();
  await expect(async () => {
    const box = await account(page).boundingBox();
    expect(box, path).not.toBeNull();
    expect(box.x, path).toBeGreaterThan(width / 2);
    expect(box.x + box.width, path).toBeLessThanOrEqual(width);
    expect(box.y, path).toBeGreaterThanOrEqual(0);
    expect(box.y, path).toBeLessThan(60);
  }).toPass({ timeout: 5000 });
}

test.describe("V15 one header on every page", () => {
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [390, 844],
  ]) {
    test(`1. pages with their own header carry search and account at ${width}px`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await loginAs(page, "admin");
      for (const path of WITH_STATION_BAR) {
        await gotoReady(page, path, () => page.locator(".station-bar .hdr-user"));
        await expect(page.locator(".app > .header"), path).toHaveCount(0);
        await expectOneHeader(page, path);
        await shot(page, `${width}${nameOf(path)}`);
      }
    });

    test(`2. every other page gets the shared header at ${width}px`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await loginAs(page, "admin");
      for (const path of WITH_PAGE_BAR) {
        await gotoReady(page, path, () => page.locator(".app > .header .hdr-user"));
        await page.waitForLoadState("networkidle").catch(() => null);
        await expectOneHeader(page, path);
        await shot(page, `${width}${nameOf(path)}`);
      }
    });
  }

  test("3. search opens the patient finder and logout signs out", async ({ page }) => {
    await page.route("**/api/auth/logout", (route) => route.fulfill({ json: {} }));
    await loginAs(page, "admin");
    await gotoReady(page, "/refills", () => search(page));
    await search(page).click();
    await expect(page).toHaveURL(/\/find$/);
    await account(page).click();
    await page.locator(".hdr-account").getByRole("button", { name: "Logout" }).click();
    await expect(page).toHaveURL(/\/login/);
  });

  test("4. a role that cannot open the finder gets the account menu without search", async ({
    page,
  }) => {
    await loginAs(page, "nurse");
    await gotoReady(page, "/", () => account(page));
    await expect(search(page)).toHaveCount(0);
  });

  test("5. a loaded patient adds no bar, and the old patient page goes home", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/ghm", () => account(page));
    await page.evaluate(async () => {
      const { default: store } = await import("/src/stores/patientStore.js");
      const { patient } = store.getState();
      store.setState({ patient: { ...patient, name: "E2E Loaded", age: 40, sex: "Male" } });
    });
    await expect(page.getByRole("link", { name: "Visit", exact: true }).first()).toBeAttached();
    await expect(page.getByRole("region", { name: "Loaded patient" })).toHaveCount(0);
    await page.goto("/dashboard");
    await expect(page).toHaveURL((url) => url.pathname === "/");
  });

  test("6. a failed consultation save is announced", async ({ page }) => {
    await page.route("**/api/consultations", (route) => route.fulfill({ status: 500, json: {} }));
    await loginAs(page, "admin");
    await gotoReady(page, "/ghm", () => account(page));
    await page.evaluate(async () => {
      const { default: patients } = await import("/src/stores/patientStore.js");
      const { default: ui } = await import("/src/stores/uiStore.js");
      const { patient } = patients.getState();
      patients.setState({ patient: { ...patient, name: "E2E Loaded" }, dbPatientId: 1 });
      await ui.getState().saveConsultation();
    });
    await expect(page.getByText("The consultation could not be saved.")).toBeVisible();
  });
});
