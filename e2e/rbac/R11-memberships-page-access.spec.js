import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { CAPABILITIES, hasCapability } from "../../shared/permissions.js";

const REGISTER = "/api/billing/membership-register";

test.describe("R11 lab staff have no Memberships page", () => {
  test("a lab login is turned away and its Billing menu has no Memberships", async ({ page }) => {
    await loginAs(page, "lab");
    await page.goto("/billing/memberships");
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Memberships" })).toHaveCount(0);
    await expect(page.locator('a[href="/billing/memberships"]')).toHaveCount(0);
  });

  test("the server refuses the list to lab staff, who can still bill with a card", async () => {
    const lab = await apiAs("lab");
    expect((await lab.get(REGISTER)).status()).toBe(403);
    expect((await lab.get("/api/billing/memberships/plans")).status()).toBe(200);
    await lab.dispose();
    for (const role of ["lab_admin", "reception", "coordinator"]) {
      const api = await apiAs(role);
      expect((await api.get(REGISTER)).status(), role).toBe(200);
      await api.dispose();
    }
  });

  test("technicians lose the page and keep the billing desk", () => {
    expect(hasCapability("tech", CAPABILITIES.BILLING_MEMBERSHIP_REGISTER)).toBe(false);
    expect(hasCapability("tech", CAPABILITIES.BILLING_DESK)).toBe(true);
  });
});
