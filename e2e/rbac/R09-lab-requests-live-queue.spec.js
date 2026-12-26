import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const tiles = (page) => page.getByRole("group", { name: "Filter the requests" });

for (const role of ["reception_admin", "reception", "lab"]) {
  test(`${role} sees the approvals without a refused call`, async ({ page }) => {
    const refused = [];
    page.on("response", (response) => {
      if (response.status() === 403) refused.push(new URL(response.url()).pathname);
    });
    await loginAs(page, role);
    await gotoReady(page, "/lab-requests", () => tiles(page));
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(page.getByText("Live lab queue")).toHaveCount(0);
    expect(refused).toEqual([]);
  });
}

test("admin can still open the live lab queue", async ({ page }) => {
  await loginAs(page, "admin");
  await gotoReady(page, "/lab-requests", () => tiles(page));
  const queue = page.waitForResponse((r) => r.url().includes("/api/flow/queue/lab_tech"));
  await page.getByText("Live lab queue").click();
  expect((await queue).status()).toBe(200);
});
