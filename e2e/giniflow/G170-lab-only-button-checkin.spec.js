import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;

test.describe.serial("G170 Lab only button checks a patient in", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("the lab steps are saved without naming any test", async ({ page }) => {
    const made = await extraVisit(ids, "LabOnlyBtn", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'booked' WHERE id = $1`, [made.visit]);
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    await page
      .locator(".ar-row")
      .filter({ hasText: `P4 LabOnlyBtn ${tag}` })
      .getByRole("button", { name: "✓ Arrived" })
      .click();
    const panel = page.getByRole("dialog", { name: "Check in" });
    await panel.getByRole("button", { name: /^Lab only/ }).click();
    await expect(panel.getByText("Tests are taken from the bill")).toBeVisible();
    await expect(panel.getByText("+ which tests?")).toHaveCount(0);
    await expect(panel.getByText("No tests named — nothing will reach the lab")).toHaveCount(0);

    const answer = page.waitForResponse((r) =>
      r.url().includes(`/stations/reception/${made.visit}/checkin`),
    );
    const arrive = panel.getByRole("button", { name: /^Check in/ }).first();
    await expect(arrive).toBeEnabled({ timeout: 15000 });
    await arrive.click();
    const response = await answer;
    expect(response.status(), await response.text()).toBe(200);

    const { rows } = await query(
      `SELECT step_catalog_id, source FROM giniflow_visit_steps
        WHERE visit_id = $1 ORDER BY step_order`,
      [made.visit],
    );
    const leg = ["blood_sample", "lab_processing_2", "report_upload"];
    expect(rows.filter((r) => leg.includes(r.step_catalog_id))).toEqual(
      leg.map((id) => ({ step_catalog_id: id, source: "auto" })),
    );
  });
});
