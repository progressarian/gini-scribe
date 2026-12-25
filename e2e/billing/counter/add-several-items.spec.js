import { test, expect } from "@playwright/test";
import { query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { openAddItems } from "../../helpers/addItems.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";

const tag = newTag();
let ids;

test.describe.serial("adding several items in a row at the counter", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("the next item can be added while the first is still saving", async ({ page }) => {
    const made = await extraVisit(ids, `several-${tag}`, { visitType: "Follow Up" });
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    let sent = 0;
    await page.route("**/api/billing/bills/*/lines", async (route) => {
      sent += 1;
      if (sent === 1) await held;
      await route.continue();
    });
    await loginAs(page, "reception");
    await gotoReady(page, `/giniflow/station/reception?tab=bill&visit=${made.visit}`, () =>
      page.getByRole("region", { name: "Add items" }),
    );
    await openAddItems(page);
    const box = page.getByRole("region", { name: "Add items" });
    await box.getByRole("searchbox", { name: "Search items" }).fill(tag);
    const row = (name) => box.getByRole("listitem").filter({ hasText: `${name} ${tag}` });
    const first = row("Dressing").getByRole("button");
    const second = row("Consultation Follow Up").getByRole("button", { name: "Add", exact: true });
    await first.click();
    await expect(first).toHaveText("Adding…");
    await expect(first).toBeDisabled();
    await expect(second).toBeEnabled();
    await second.click();
    release();
    const table = page.getByRole("table", { name: "Bill lines" });
    await expect(table).toContainText(`Dressing ${tag}`);
    await expect(table).toContainText(`Consultation Follow Up ${tag}`);
    const { rows } = await query(
      `SELECT service_item_id FROM bill_lines WHERE visit_id = $1 AND is_live`,
      [made.visit],
    );
    expect(rows.map((r) => r.service_item_id).sort()).toEqual([ids.dressing, ids.consultFu].sort());
  });
});
