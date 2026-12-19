import { test, expect } from "@playwright/test";
import { anonymousApi } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

test("API answers carry the browser security headers", async () => {
  const api = await anonymousApi();
  const plain = (await api.get("/api/doctors")).headers();
  expect(plain["x-content-type-options"]).toBe("nosniff");
  expect(plain["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(plain["x-powered-by"]).toBeUndefined();
  expect(plain["strict-transport-security"]).toBeUndefined();
  const secure = await api.get("/api/doctors", { headers: { "x-forwarded-proto": "https" } });
  expect(secure.headers()["strict-transport-security"]).toContain("max-age=31536000");
});

test("the login page opens the privacy notice, which fits a phone", async ({ page }) => {
  await gotoReady(page, "/login", () => page.getByRole("link", { name: "Privacy notice" }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/privacy.html");
  await expect(page.getByRole("heading", { name: "Privacy Notice", level: 1 })).toBeVisible();
  await expect(page.getByText("Grievance Officer").first()).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "e2e/.artifacts/privacy-notice-phone.png" });
  await page.goto("/privacy-pa.html");
  await page.screenshot({ path: "e2e/.artifacts/privacy-pa-phone.png" });
  for (const path of [
    "/privacy.html",
    "/privacy-hi.html",
    "/privacy-pa.html",
    "/terms.html",
    "/delete-account.html",
  ]) {
    const html = await (await page.request.get(path)).text();
    expect(html).toContain("support@ginihealth.in");
    expect(html).not.toContain("rsaini@");
  }
});
