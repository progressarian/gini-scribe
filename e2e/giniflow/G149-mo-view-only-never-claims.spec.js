import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;

test.describe.serial("G149 viewing another SD's patient never claims them", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. a patient put back while an admin watches stays unclaimed", async ({ page }) => {
    test.setTimeout(90_000);
    const owner = CONSULTANTS.banshali.id;
    const made = await extraVisit(ids, "MoWatch", { healthray: false });
    await query(
      `UPDATE giniflow_visits SET current_status = 'with_sd', assigned_sd_id = $2 WHERE id = $1`,
      [made.visit, owner],
    );
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, actor_id, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NULL, NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NULL, NOW() - interval '10 minutes'),
              ($1, 'with_sd', 'mo_sd', $2, NOW() - interval '5 minutes')`,
      [made.visit, owner],
    );

    const starts = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes(`/stations/mo/${made.visit}/start`)) {
        starts.push(r.url());
      }
    });

    await loginAs(page, "admin");
    await gotoReady(page, `/giniflow/station/mo?visit=${made.visit}`, () =>
      page.getByText("View only").first(),
    );
    await expect(page.locator(".mo-viewonly-note")).toBeVisible();

    await query(
      `UPDATE giniflow_visits SET current_status = 'sd_pending', assigned_sd_id = NULL
        WHERE id = $1`,
      [made.visit],
    );
    const refreshed = page.waitForResponse((r) => r.url().includes("/stations/mo/queue") && r.ok());
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await refreshed;
    await expect(page.locator(".mo-viewonly-note")).toHaveCount(0);
    await page.waitForTimeout(1500);

    expect(starts).toEqual([]);
    const { rows } = await query(
      `SELECT current_status, assigned_sd_id FROM giniflow_visits WHERE id = $1`,
      [made.visit],
    );
    expect(rows[0]).toEqual({ current_status: "sd_pending", assigned_sd_id: null });
  });
});
