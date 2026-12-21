import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";

const inputTops = (form) =>
  form
    .locator("input:not([type=checkbox])")
    .evaluateAll((inputs) => inputs.map((input) => input.getBoundingClientRect().top));

test("LL05 the label layout page lines up on desktop and phone", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/settings/lab/labels");
  await expect(page.getByRole("heading", { name: "Label layout" })).toBeVisible();
  const form = page.getByRole("form", { name: "Label layout" });
  await expect(form.getByRole("checkbox")).toHaveCount(17);
  const [width, height, font, prefix, barcode] = await inputTops(form);
  expect([height, font]).toEqual([width, width]);
  expect(barcode).toBe(prefix);

  await page.getByRole("button", { name: "Show preview" }).click();
  await expect(page.getByTitle("Label preview")).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "e2e/.artifacts/LL05-1280.png", fullPage: true });

  const save = form.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await form.getByRole("checkbox", { name: "Consultant" }).click();
  await expect(form.getByText("The settings changed.")).toBeVisible();
  await expect(form.getByText("You have unsaved changes.")).toBeVisible();
  await expect(save).toBeEnabled();

  await page.setViewportSize({ width: 390, height: 800 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
  await page.screenshot({ path: "e2e/.artifacts/LL05-390.png", fullPage: true });
});
