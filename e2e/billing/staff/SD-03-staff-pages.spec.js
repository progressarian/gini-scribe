import { test, expect } from "@playwright/test";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  db,
  draftWith,
  dropShifts,
  openDeskShift,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const payments = await import("../../../server/services/billing/payments.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");

const tag = newTag();
let ids;
let shift;

test.describe.serial("SD-03 staff & shifts pages", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    shift = await openDeskShift(0);
    const { bill } = await draftWith(ids, "SdPage", [{ item: ids.brace }]);
    const taken = bill.totals.payable;
    await payments.takePayments(
      bill.id,
      { version: bill.version, payments: [{ mode: "cash", amount: taken / 100 }] },
      desk,
      db,
    );
    await shifts.closeShift(
      shift.id,
      { not_counted: true, note: "Left open, counted later" },
      { actorId: USERS.reception_admin.id, ip: "10.9.40.8", role: "reception_admin" },
      db,
    );
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. the staff page is gone: old links open home and the sidebar has no entry", async ({
    page,
  }) => {
    await loginAs(page, "reception_admin");
    for (const path of ["/billing/staff", `/billing/staff/shifts/${shift.id}`]) {
      await page.goto(path);
      await expect(page).not.toHaveURL(/billing\/staff/);
    }
    await page.goto("/billing/dashboard");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: /^Billing/ })
      .click();
    const links = page.getByRole("list", { name: "Billing" });
    await expect(links.getByRole("link", { name: "Billing Reports" })).toBeVisible();
    await expect(links.getByRole("link", { name: "Staff & shifts" })).toHaveCount(0);
  });

  test("2. the handover slip shows what was handed over", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, `/billing/shift-slip/${shift.id}`, () =>
      page.getByRole("heading", { name: /Cash handover/ }),
    );
    await expect(page.getByRole("heading", { name: "Cash handover — shift closed" })).toBeVisible();
    await expect(page.getByText("Not counted").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Print" })).toBeVisible();
  });
});
