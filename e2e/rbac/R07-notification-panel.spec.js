import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const LIST = /\/api\/notifications(\?|$)/;
const row = (id, severity, read, extra = {}) => ({
  id: String(id),
  severity,
  read,
  title: `Notice ${id}`,
  body: "No contact for over 5 minutes. Check the lab PC is on and online.",
  link: null,
  updated_at: new Date().toISOString(),
  ...extra,
});

const openPanel = async (page, body) => {
  await loginAs(page, "admin");
  await page.route(LIST, (route) => route.fulfill({ json: body }));
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await gotoReady(page, "/giniflow/stations", () => bell);
  await bell.click();
  return page.getByRole("dialog", { name: "Notifications" });
};

test.describe("Notification panel", () => {
  test("1. shows severity, unread state and the number that are new", async ({ page }, info) => {
    const panel = await openPanel(page, {
      unread: 2,
      rows: [
        row(1, "critical", false, { title: "labpc1 is not talking to Scribe", link: "/settings" }),
        row(2, "warning", false),
        row(3, "info", true),
      ],
    });
    await expect(panel.getByText("2 new")).toBeVisible();
    await expect(panel.locator(".notif-item__sev")).toHaveText(["Urgent", "Attention", "Info"]);
    await expect(panel.locator(".notif-item__icon svg")).toHaveCount(3);
    await expect(panel.locator(".is-unread")).toHaveCount(2);
    await page.screenshot({ path: info.outputPath("panel.png") });
    await page.setViewportSize({ width: 390, height: 720 });
    await page.screenshot({ path: info.outputPath("panel-phone.png") });
    const box = await panel.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  });

  test("2. nothing to show says so and cannot be marked read", async ({ page }) => {
    const panel = await openPanel(page, { unread: 0, rows: [] });
    await expect(panel.getByText("Nothing needs your attention.")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Mark all read" })).toBeDisabled();
  });
});
