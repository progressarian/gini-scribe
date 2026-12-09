import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;

test.describe.serial("G147 the MO plan is optional", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. an MO hands a patient to the doctor without writing a plan", async ({ page }) => {
    const made = await extraVisit(ids, "NoPlan", {
      healthray: false,
      doctorId: CONSULTANTS.rahul.id,
    });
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
    await gotoReady(page, "/giniflow/station/mo", () => page.getByText(`P4 NoPlan ${tag}`).first());
    await page.getByText(`P4 NoPlan ${tag}`).first().click();

    await expect(page.locator(".mo-plan")).toHaveValue("");
    await expect(page.getByText("Plan (optional)")).toBeVisible();
    const bar = page.locator(".mo-actions");
    await expect(bar).not.toContainText("Write a plan");
    const handOver = bar.getByRole("button", { name: "Ready for the doctor" });
    await expect(handOver).toBeEnabled();
    await page.screenshot({ path: "e2e/.artifacts/G147-no-plan.png", fullPage: true });
    await handOver.click();

    await expect
      .poll(async () => {
        const { rows } = await query(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [
          made.visit,
        ]);
        return rows[0].current_status;
      })
      .toBe("ready_for_doctor");
  });
});
