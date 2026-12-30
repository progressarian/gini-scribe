import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const COLLECTION = "/giniflow/station/lab/collection";
const PROCESSING = "/giniflow/station/lab/processing";
const queueTab = (page) => page.getByRole("tab", { name: "Today's queue" });
const pharmacyTab = (page) => page.getByRole("tab", { name: "Pharmacy bills" });

test.describe("G233 pharmacy bills stay off the lab processing room", () => {
  for (const role of ["lab_admin", "admin"]) {
    test(`${role} has no Pharmacy bills tab in the processing room`, async ({ page }) => {
      await loginAs(page, role);
      await gotoReady(page, PROCESSING, () => queueTab(page));
      await expect(pharmacyTab(page)).toHaveCount(0);
    });

    test(`${role} lands on the queue when the processing link asks for pharmacy bills`, async ({
      page,
    }) => {
      await loginAs(page, role);
      await gotoReady(page, `${PROCESSING}?view=pharmacy`, () => queueTab(page));
      await expect(queueTab(page)).toHaveAttribute("aria-selected", "true");
      await expect(pharmacyTab(page)).toHaveCount(0);
    });
  }

  test("lab admin still has Pharmacy bills in the collection room", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await gotoReady(page, COLLECTION, () => queueTab(page));
    await expect(pharmacyTab(page)).toBeVisible();
  });
});
