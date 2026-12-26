import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const REMOVED = ["echo", "xray"];

test.describe("R10 lab admin has no Echo or X-Ray station", () => {
  test("the stations screen lists the lab and machine rooms only", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await gotoReady(page, "/giniflow/stations", () => page.getByText("Machine Tests").first());
    await expect(page.getByText("Lab 2 — Processing").first()).toBeVisible();
    await expect(page.getByText("Echo Station")).toHaveCount(0);
    await expect(page.getByText("X-Ray Station")).toHaveCount(0);
  });

  test("the server refuses both queues and still serves the machine room", async () => {
    const api = await apiAs("lab_admin");
    for (const station of REMOVED) {
      expect((await api.get(`/api/giniflow/machines/${station}`)).status()).toBe(403);
    }
    expect((await api.get("/api/giniflow/machines")).status()).toBe(200);
    await api.dispose();
  });
});
