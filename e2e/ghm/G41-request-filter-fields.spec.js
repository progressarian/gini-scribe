import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";

const PURPLE = "rgb(124, 58, 237)";

for (const [size, viewport] of Object.entries({
  desktop: { width: 1366, height: 768 },
  phone: { width: 390, height: 800 },
})) {
  test(`G41 the request filter fields match the app style on ${size}`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await loginAs(page, "admin");
    await page.goto("/desk-requests?tab=services");
    await page.getByRole("button", { name: /^Filters/ }).click();
    const popup = page.getByRole("dialog", { name: "Filter requests" });
    const status = popup.getByRole("button", { name: "Status" });
    await expect(status).toHaveText("New requests");
    expect((await status.boundingBox()).height).toBe(36);
    await page.screenshot({ path: info.outputPath("fields.png") });
    await status.click();
    await expect(status).toHaveCSS("border-top-color", PURPLE);
    await expect(page.getByRole("option", { name: "New requests" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.screenshot({ path: info.outputPath("options.png") });
    await page.getByRole("option", { name: "Booked" }).click();
    await expect(status).toHaveText("Booked");
    await popup.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByRole("list", { name: "Filters in use" })).toContainText("Booked");
  });
}

test("the billing request status list has the same soft purple style", async ({ page }, info) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await loginAs(page, "admin");
  await page.goto("/desk-requests");
  const bar = page.getByRole("search", { name: "Filter requests" }).first();
  await bar.getByRole("button", { name: /^Filters/ }).click();
  await bar.getByRole("button", { name: /^Status/ }).click();
  await page.getByRole("option", { name: "Waiting" }).click();
  await bar.getByRole("button", { name: /^Status/ }).click();
  const waiting = page.getByRole("option", { name: "Waiting" });
  await expect(waiting).toHaveAttribute("aria-selected", "true");
  await expect(waiting).not.toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(waiting).toHaveCSS("border-top-left-radius", "7px");
  await page.screenshot({ path: info.outputPath("billing-options.png") });
});
