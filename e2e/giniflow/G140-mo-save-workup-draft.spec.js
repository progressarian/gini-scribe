import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;

test.describe.serial("G140 the MO saves a half-finished workup and returns to it", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. Save keeps the entries over a reload without ordering or sending them", async ({
    page,
  }) => {
    const made = await extraVisit(ids, "MoDraft", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NOW() - interval '5 minutes')`,
      [made.visit],
    );

    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 MoDraft ${tag}`).first(),
    );
    await page.getByText(`P4 MoDraft ${tag}`).first().click();

    const tests = page.locator(".dp-sec").filter({ hasText: "🔬 Tests to order" });
    const custom = `Zz Draft ${tag}`;
    await tests.getByRole("searchbox", { name: "Search tests" }).fill(custom);
    await tests.getByRole("button", { name: "+ Add for this patient" }).click();
    await tests.getByRole("button", { name: /^Tomorrow/ }).click();
    await tests.getByRole("textbox", { name: /Staff note/ }).fill("fasting sample");

    await page.locator(".mo-plan").fill("Half a plan");
    await page.getByPlaceholder("Medicine", { exact: true }).fill("Metformin");
    await page.getByPlaceholder("Why").fill("awaiting reports");

    const bar = page.locator(".mo-actions");
    await expect(bar.getByRole("status")).toHaveText("Unsaved changes");
    await bar.getByRole("button", { name: "💾 Save" }).click();
    await expect(page.locator(".toast")).toContainText("Saved");
    await expect(bar.getByRole("status")).toContainText(/^Saved /);

    const { rows } = await query(
      `SELECT (SELECT COUNT(*)::int FROM giniflow_lab_orders WHERE visit_id = $1) AS orders,
              (SELECT COUNT(*)::int FROM giniflow_rx_proposals WHERE visit_id = $1) AS proposals`,
      [made.visit],
    );
    expect(rows[0]).toEqual({ orders: 0, proposals: 0 });

    await page.reload();

    await expect(page.locator(".mo-plan")).toHaveValue("Half a plan");
    await expect(page.getByPlaceholder("Medicine", { exact: true })).toHaveValue("Metformin");
    await expect(page.getByPlaceholder("Why")).toHaveValue("awaiting reports");
    await expect(tests.locator(".tst-bar")).toContainText("1 tests");
    await expect(tests.locator(".tst-custom")).toContainText(custom);
    await expect(tests.getByRole("textbox", { name: /Staff note/ })).toHaveValue("fasting sample");
    await expect(tests.getByRole("button", { name: /^Tomorrow/ })).toHaveClass(/on/);
    await expect(bar.getByRole("status")).toContainText(/^Saved /);
  });

  test("2. once ordered, the saved picks do not come back", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 MoDraft ${tag}`).first(),
    );
    await page.getByText(`P4 MoDraft ${tag}`).first().click();

    const tests = page.locator(".dp-sec").filter({ hasText: "🔬 Tests to order" });
    const cleared = page.waitForResponse(
      (r) => r.url().endsWith("/draft") && r.request().method() === "PUT" && r.ok(),
    );
    await tests.getByRole("button", { name: "Confirm →" }).click();
    await cleared;
    await page.reload();

    await expect(page.getByPlaceholder("Medicine", { exact: true })).toHaveValue("Metformin");
    await expect(tests.locator(".tst-bar")).toHaveCount(0);
  });

  test("3. Save also stores an edited parameter table", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 MoDraft ${tag}`).first(),
    );
    await page.getByText(`P4 MoDraft ${tag}`).first().click();

    const table = page.locator("#s-rx-parameters");
    const first = table.getByRole("button", { name: "Edit rows" });
    await first.click();
    const input = table.locator(".rxp-inp").first();
    await input.fill("123");
    await page.locator(".mo-actions").getByRole("button", { name: "💾 Save" }).click();
    await expect(table.getByRole("button", { name: "Saved" })).toBeVisible();
    await page.reload();
    await table.getByRole("button", { name: "Edit rows" }).click();
    await expect(table.locator(".rxp-inp").first()).toHaveValue("123");
  });
});
