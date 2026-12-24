import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const URL = "/settings/medicine-order?tab=categories";

const resetOrder = async () => {
  const api = await apiAs("admin");
  const response = await api.delete("/api/settings/rx-order");
  expect(response.ok()).toBeTruthy();
  await api.dispose();
};

const openPage = async (page) => {
  await loginAs(page, "admin");
  await gotoReady(page, URL, () => page.getByRole("heading", { name: "Medicine order", level: 1 }));
  await expect(rows(page).first()).toBeVisible();
};

const rows = (page) => page.getByRole("tabpanel").locator(".mord__row");
const saveButton = (page) => page.getByRole("button", { name: "Save order" });

test.describe.serial("G195 medicine order settings", () => {
  test.beforeEach(resetOrder);
  test.afterAll(resetOrder);

  test("reorders categories and keeps the order after saving", async ({ page }, info) => {
    await openPage(page);
    await expect(saveButton(page)).toBeDisabled();
    await expect(saveButton(page)).toBeInViewport({ ratio: 1 });
    await expect(rows(page).nth(0)).toContainText("Diabetes");
    await page.screenshot({ path: info.outputPath("categories.png") });

    await page.getByRole("button", { name: "Move Diabetes down" }).click();
    await expect(rows(page).nth(1)).toContainText("Diabetes");
    await saveButton(page).click();
    await expect(page.getByText("Medicine order saved.")).toBeVisible();
    await page.reload();
    await expect(rows(page).nth(1)).toContainText("Diabetes");
  });

  test("finds a category by keyword and locks moving while searching", async ({ page }) => {
    await openPage(page);
    await page.getByLabel("Search categories").fill("rosuvastatin");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("Lipids");
    await expect(page.getByRole("button", { name: "Move Lipids up" })).toBeDisabled();
    await page.getByLabel("Search categories").fill("zzzz");
    await expect(page.getByText("No category matches that search")).toBeVisible();
    await page.getByRole("tabpanel").getByRole("button", { name: "Clear search" }).click();
    await expect(page.getByRole("button", { name: "Move Lipids up" })).toBeEnabled();
  });

  test("a new category needs a name before saving", async ({ page }, info) => {
    await openPage(page);
    await page.getByRole("button", { name: "Add category" }).click();
    await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
    await expect(page.getByText("Fix the highlighted fields to save.")).toBeVisible();
    await expect(saveButton(page)).toBeDisabled();
    await page.getByLabel("Name", { exact: true }).fill("Skin care");
    await page.getByLabel("Keywords (comma separated)").fill("Clotrimazole, ketoconazole");
    await page.screenshot({ path: info.outputPath("editing.png") });
    await saveButton(page).click();
    await expect(page.getByText("Medicine order saved.")).toBeVisible();
    await expect(rows(page).last()).toContainText("clotrimazole, ketoconazole");
  });

  test("edits a drug class and discards it", async ({ page }, info) => {
    await openPage(page);
    await page.getByRole("tab", { name: /Drug classes/ }).click();
    await page.getByRole("button", { name: "Edit Metformin" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Biguanide");
    await page.screenshot({ path: info.outputPath("classes.png") });
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(rows(page).filter({ hasText: "Metformin" })).toHaveCount(1);
    await expect(saveButton(page)).toBeDisabled();
  });

  test("pins a medicine", async ({ page }, info) => {
    await openPage(page);
    await page.getByRole("tab", { name: /Pinned medicines/ }).click();
    await expect(page.getByText("No medicines pinned")).toBeVisible();
    await page.getByLabel("Find a medicine to pin").fill("Glycomet");
    await page.getByRole("button", { name: /as typed/ }).click();
    await page.screenshot({ path: info.outputPath("pins.png") });
    await saveButton(page).click();
    await expect(page.getByText("Medicine order saved.")).toBeVisible();
    await expect(page.getByRole("cell", { name: "Glycomet", exact: true })).toBeVisible();
  });

  test("stays inside the screen on a phone", async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openPage(page);
    const box = await page.locator(".mord").boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath("phone.png") });
    await rows(page).last().scrollIntoViewIfNeeded();
    await expect(rows(page).last()).toBeInViewport();
  });
});
