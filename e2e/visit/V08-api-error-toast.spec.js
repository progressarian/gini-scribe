import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";

const call = (page, path, config = {}) =>
  page.evaluate(
    async ({ path, config }) => {
      const { default: api } = await import("/src/services/api.js");
      await api.get(path, config).catch(() => null);
    },
    { path, config },
  );

const alerts = (page) => page.locator(".toast-container [role='alert']");

test.describe("V08 a failed API call is shown to the user", () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/");
    await page.waitForLoadState("networkidle");
  });

  test("1. a server error is shown without the raw database message", async ({ page }) => {
    await page.route("**/api/e2e-probe/server", (route) =>
      route.fulfill({
        status: 500,
        json: {
          error: "column a.home_collection_date does not exist",
          code: "42703",
          context: "Home collection plan",
        },
      }),
    );
    await call(page, "/api/e2e-probe/server");
    const toast = alerts(page).filter({ hasText: "Home collection plan" });
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("a fault in the app");
    await expect(toast).not.toContainText("administrator");
    await expect(alerts(page)).not.toContainText("does not exist");
    await expect(alerts(page)).not.toContainText("42703");
  });

  test("1b. a server error the server explained is shown as written", async ({ page }) => {
    const message = "The server took too long to finish this.";
    await page.route("**/api/e2e-probe/explained", (route) =>
      route.fulfill({ status: 503, json: { error: message, explained: true, context: "Probe" } }),
    );
    await call(page, "/api/e2e-probe/explained");
    await expect(alerts(page).filter({ hasText: `Probe: ${message}` })).toBeVisible();
  });

  test("2. a refusal shows the server's own message, once per burst", async ({ page }) => {
    const message = "This patient isn't assigned to you. Ask the coordinator to assign them.";
    await page.route("**/api/e2e-probe/refused", (route) =>
      route.fulfill({ status: 403, json: { error: message, code: "not_assisted_patient" } }),
    );
    await call(page, "/api/e2e-probe/refused");
    await call(page, "/api/e2e-probe/refused");
    await expect(alerts(page).filter({ hasText: message })).toHaveCount(1);
  });

  test("3. a dropped connection says the server can't be reached", async ({ page }) => {
    await page.route("**/api/e2e-probe/offline", (route) => route.abort("connectionrefused"));
    await call(page, "/api/e2e-probe/offline");
    await expect(alerts(page).filter({ hasText: "Can't reach the server" })).toBeVisible();
  });

  test("4. a request marked silentError shows nothing", async ({ page }) => {
    await page.route("**/api/e2e-probe/quiet", (route) =>
      route.fulfill({ status: 404, json: { error: "E2E quiet probe not found" } }),
    );
    await call(page, "/api/e2e-probe/quiet", { silentError: true });
    await page.waitForTimeout(500);
    await expect(alerts(page).filter({ hasText: "E2E quiet probe" })).toHaveCount(0);
  });
});
