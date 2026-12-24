import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

test("consultant: the menu offers only GF Stations and Settings", async ({ page }) => {
  await loginAs(page, "rahul");
  for (const path of ["/giniflow/stations", "/settings"]) {
    await gotoReady(page, path, () => page.locator(".tabs"));
    await expect(page).toHaveURL(new RegExp(path));
    await expect(page.locator(".tabs").getByRole("link")).toHaveText([/GF Stations/, /Settings/]);
  }
});
