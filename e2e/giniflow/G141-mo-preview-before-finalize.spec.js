import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;

test.describe.serial("G141 the MO previews the prescription before finalizing", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. the draft opens with what is still pending and writes nothing", async ({ page }) => {
    const made = await extraVisit(ids, "MoPreview", { healthray: false });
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
      page.getByText(`P4 MoPreview ${tag}`).first(),
    );
    await page.getByText(`P4 MoPreview ${tag}`).first().click();

    await page.getByPlaceholder("Medicine", { exact: true }).fill("Metformin");
    await page.locator(".mo-plan").fill("Review sugars");

    const bar = page.locator(".mo-actions");
    await bar.getByRole("button", { name: "👁 Preview prescription" }).click();

    const dialog = page.getByRole("dialog", { name: /^Draft prescription/ });
    await expect(dialog).toBeVisible({ timeout: 45_000 });
    const pending = dialog.getByRole("region", { name: "Pending before finalizing" });
    await expect(pending).toContainText("Draft — not finalized.");
    await expect(pending).toContainText("Set the next visit");
    await expect(pending).toContainText("Metformin typed but not sent");
    await expect(pending).toContainText("No medicines on this prescription");
    await expect(pending).not.toContainText("Write the plan");
    await expect(dialog.locator(".pdf-js-page").first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: "e2e/.artifacts/G141-preview.png" });

    const { rows } = await query(
      `SELECT (SELECT COUNT(*)::int FROM consultations c
                 JOIN giniflow_visits v ON v.patient_id = c.patient_id
                WHERE v.id = $1) AS consultations,
              (SELECT current_status FROM giniflow_visits WHERE id = $1) AS status`,
      [made.visit],
    );
    expect(rows[0]).toEqual({ consultations: 0, status: "with_sd" });

    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
  });
});
