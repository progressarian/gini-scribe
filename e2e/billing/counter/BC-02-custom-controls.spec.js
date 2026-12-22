import { test, expect } from "@playwright/test";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { chooseOption } from "../../helpers/pickers.mjs";
import { newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  draftWith,
  dropShifts,
  finalBill,
  inCash,
  openDeskShift,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

const tag = newTag();
const RECEPTION = "/giniflow/station/reception";
let ids;

const region = (page, name) => page.getByRole("region", { name, exact: true });
const native = (page) => page.locator('.bc-layout select, .bc-layout input[type="date"]');

test.describe.serial("BC-02 the Bill tab uses the shared dropdown and date picker", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(0);
    ids.draft = await draftWith(ids, "CtlDraft", [{ item: ids.brace }]);
    ids.final = await finalBill(ids, "CtlFinal", [{ item: ids.brace }], { pay: inCash });
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. a draft bill shows no browser-drawn select or date field, and lists keep their groups", async ({
    page,
  }, info) => {
    await loginAs(page, "reception");
    await gotoReady(page, `${RECEPTION}?tab=bill&visit=${ids.draft.visit}`, () =>
      region(page, "Totals and payment"),
    );
    await expect(page.locator(".bc-layout .bc-dd").first()).toBeVisible();
    await expect(native(page)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("draft.png") });
    await page.getByRole("button", { name: /^Consultant/ }).click();
    await expect(page.getByRole("listbox").getByRole("group").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath("consultants.png") });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    const mode = region(page, "Totals and payment").getByLabel("Mode");
    await chooseOption(mode, "UPI");
    await expect(mode).toHaveText("UPI");
    await page.getByLabel("Counter date", { exact: true }).click();
    await expect(page.getByRole("button", { name: "Previous month" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("calendar.png") });
  });

  test("2. in the refund dialog a list closes on an outside press or Escape and the dialog stays", async ({
    page,
  }, info) => {
    const { bill } = ids.final;
    await loginAs(page, "reception");
    await gotoReady(page, `${RECEPTION}?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`, () =>
      region(page, "Bill actions"),
    );
    await region(page, "Bill actions").getByRole("button", { name: "Refund…" }).click();
    const dialog = page.getByRole("dialog");
    const reason = dialog.getByLabel("Reason", { exact: true });
    await reason.click();
    await expect(page.getByRole("option", { name: "Patient declined" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("refund.png") });
    await dialog.getByText("An admin must approve the refund", { exact: false }).click();
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await reason.click();
    await expect(page.getByRole("option").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("select")).toHaveCount(0);
  });

  test("3. the refunds tab and the add-membership form use the date picker", async ({
    page,
  }, info) => {
    await loginAs(page, "admin");
    await page.goto(`${RECEPTION}?tab=refunds`);
    await expect(page.getByLabel("Rejected or paid back from")).toBeVisible();
    await expect(native(page)).toHaveCount(0);
    await page.goto("/billing/memberships");
    await page.getByRole("button", { name: "Add membership" }).click();
    const form = page.getByRole("form", { name: "Add membership card" });
    await expect(form.getByLabel("Member since")).toBeVisible();
    await expect(form.locator('select, input[type="date"]')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("membership.png") });
  });
});
