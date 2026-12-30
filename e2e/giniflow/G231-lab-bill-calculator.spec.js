import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { newTag } from "../billing/phase4/p4-bills-fixture.mjs";
import { setUpLab, tearDownLab } from "../billing/counter/labEstimateFixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;

const COLLECTION = "/giniflow/station/lab/collection";
const PROCESSING = "/giniflow/station/lab/processing";
const tab = (page) => page.getByRole("tab", { name: "Bill calculator" });
const total = (page) =>
  page.getByRole("table", { name: "Estimate totals" }).getByRole("row", { name: /^Total/ });

const openWithTests = async (page, role = "lab", url = COLLECTION) => {
  await loginAs(page, role);
  await gotoReady(page, url, () => tab(page));
  await tab(page).click();
  await page.getByRole("textbox", { name: "Search lab tests" }).fill(tag);
  await page.getByRole("button", { name: `Add CBC ${tag}` }).click();
  await page.getByRole("button", { name: `Add HbA1c ${tag}` }).click();
};

test.describe.serial("G231 lab bill calculator", () => {
  test.beforeAll(async () => {
    ids = await setUpLab(tag);
  });

  test.afterAll(async () => {
    await tearDownLab(ids);
  });

  for (const [role, url] of [
    ["lab", COLLECTION],
    ["lab_admin", PROCESSING],
    ["admin", PROCESSING],
  ]) {
    test(`${role} sees the cost with home collection by default`, async ({ page }) => {
      await openWithTests(page, role, url);
      await expect(page.getByRole("radio", { name: "Home collection" })).toBeChecked();
      await expect(total(page)).toContainText("₹585");
      await page.getByRole("radio", { name: "At the hospital" }).check();
      await expect(total(page)).toContainText("₹650");
    });
  }

  test("coupons, custom discount, tab switch and clear", async ({ page }) => {
    await openWithTests(page);
    await page.getByRole("radio", { name: "At the hospital" }).check();
    await page.getByRole("button", { name: `Apply ${ids.coupon}` }).click();
    await expect(total(page)).toContainText("₹570");

    await page.getByRole("button", { name: "+ Custom discount" }).click();
    await page.getByRole("textbox", { name: "Discount %" }).fill("10");
    await expect(total(page)).toContainText("₹513");

    await page.getByRole("tab", { name: "Home collection" }).click();
    await tab(page).click();
    await expect(total(page)).toContainText("₹513");

    await page.getByRole("button", { name: `Remove ${ids.coupon}` }).click();
    await expect(total(page)).toContainText("₹585");
    await page.getByRole("button", { name: `Remove CBC ${tag}` }).click();
    await expect(total(page)).toContainText("₹225");

    await page.getByRole("textbox", { name: "Coupon code" }).fill("NOPE");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByText("There's no discount with the code NOPE")).toBeVisible();

    await page.getByRole("button", { name: "Clear all" }).click();
    await expect(page.getByText("No tests added yet.")).toBeVisible();
    await expect(page.getByRole("radio", { name: "Home collection" })).toBeChecked();
    await expect(total(page)).toContainText("₹0");
  });

  test("fits a laptop and a phone", async ({ page }) => {
    await openWithTests(page);
    await expect(total(page)).toContainText("₹585");
    for (const [name, width, height] of [
      ["laptop", 1366, 768],
      ["phone", 390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, name).toBeLessThanOrEqual(0);
      const [age, gender] = await Promise.all([
        page.getByRole("textbox", { name: "Age (optional)" }).boundingBox(),
        page.getByLabel("Gender (optional)").boundingBox(),
      ]);
      const apart = age.x + age.width <= gender.x || age.y + age.height <= gender.y;
      expect(apart, `${name}: age and gender overlap`).toBe(true);
      if (process.env.SHOTS) {
        await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
        await total(page).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${process.env.SHOTS}/${name}-total.png` });
      }
    }
  });
});
