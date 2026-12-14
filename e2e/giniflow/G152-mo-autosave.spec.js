import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
let made;
const name = `P4 MoAuto ${tag}`;

const openStation = async (page) => {
  await loginAs(page, "admin");
  await gotoReady(page, "/giniflow/station/mo", () => page.getByText(name).first());
  await page.getByText(name).first().click();
};

test.describe.serial("G152 the MO station autosaves 10 seconds after a change", () => {
  test.setTimeout(90_000);

  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "MoAuto", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NOW() - interval '5 minutes')`,
      [made.visit],
    );
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. workup entries save on their own without pressing Save", async ({ page }) => {
    await openStation(page);
    const tests = page.locator(".dp-sec").filter({ hasText: "🔬 Tests to order" });
    await tests.getByRole("searchbox", { name: "Search tests" }).fill(`Zz Auto ${tag}`);
    await tests.getByRole("button", { name: "+ Add for this patient" }).click();
    await tests.getByRole("textbox", { name: /Staff note/ }).fill("autosaved note");

    const bar = page.locator(".mo-actions");
    await expect(bar.getByRole("status")).toHaveText("Unsaved changes");

    const started = Date.now();
    await page.waitForResponse(
      (r) => r.url().endsWith("/draft") && r.request().method() === "PUT" && r.ok(),
      { timeout: 20_000 },
    );
    expect(Date.now() - started).toBeGreaterThan(8_000);
    await expect(bar.getByRole("status")).toContainText(/^Saved /);
    await expect(page.locator(".toast")).toHaveCount(0);

    await page.reload();
    await expect(tests.getByRole("textbox", { name: /Staff note/ })).toHaveValue("autosaved note");
  });

  test("2. history saves on its own and the editor stays open", async ({ page }) => {
    await openStation(page);
    const history = page.locator("#s-patient-history");
    await history.getByRole("button", { name: "Add history" }).click();
    await history.getByRole("textbox").fill("Diabetic since 2012");
    await expect(history.getByRole("status")).toHaveText("Not saved yet");

    await expect(history.getByRole("status")).toHaveCount(0, { timeout: 20_000 });
    await expect(history.getByRole("textbox")).toBeEnabled();
    await expect(history.getByRole("textbox")).toHaveValue("Diabetic since 2012");

    const { rows } = await query(
      `SELECT body FROM patient_mo_history_versions WHERE patient_id = $1 ORDER BY id`,
      [made.patient],
    );
    expect(rows.map((r) => r.body)).toEqual(["Diabetic since 2012"]);

    await history.getByRole("textbox").fill("Diabetic since 2012\nStent in 2025");
    await expect(history.getByRole("status")).toHaveCount(0, { timeout: 20_000 });
    const after = await query(
      `SELECT body FROM patient_mo_history_versions WHERE patient_id = $1 ORDER BY id`,
      [made.patient],
    );
    expect(after.rows.map((r) => r.body)).toEqual([
      "Diabetic since 2012",
      "Diabetic since 2012\nStent in 2025",
    ]);
  });
});
