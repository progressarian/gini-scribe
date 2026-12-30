import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { CAPABILITIES, hasCapability } from "../../shared/permissions.js";

const REGISTER = "/api/billing/membership-register";

test.describe("R11 lab staff have the Memberships page", () => {
  test("a lab login opens the Memberships page", async ({ page }) => {
    await loginAs(page, "lab");
    await page.goto("/billing/memberships");
    await expect(page.getByRole("heading", { name: "Memberships" }).first()).toBeVisible();
  });

  test("the server gives the list to every role on the full billing counter", async () => {
    const lab = await apiAs("lab");
    expect((await lab.get("/api/billing/memberships/plans")).status()).toBe(200);
    await lab.dispose();
    for (const role of ["lab", "lab_admin", "reception", "coordinator"]) {
      const api = await apiAs(role);
      expect((await api.get(REGISTER)).status(), role).toBe(200);
      await api.dispose();
    }
  });

  test("technicians have the page and the billing desk", () => {
    expect(hasCapability("tech", CAPABILITIES.BILLING_MEMBERSHIP_REGISTER)).toBe(true);
    expect(hasCapability("tech", CAPABILITIES.BILLING_DESK)).toBe(true);
  });
});
