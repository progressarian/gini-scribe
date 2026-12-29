import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { USERS } from "../fixtures/data.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

const tag = newTag();
let ids;
let first;
let second;

async function arrived(label) {
  const { visit } = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE giniflow_visits SET current_status = 'checked_in' WHERE id = $1`, [visit]);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
     VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes')`,
    [visit],
  );
  return visit;
}

const state = (visit) =>
  one(
    `SELECT current_status AS status, paused_at IS NOT NULL AS paused, paused_by
       FROM giniflow_visits WHERE id = $1`,
    [visit],
  );

const paneTitle = (page) => page.locator(".sdh-name");

test.describe.serial("G185 the vitals station can pause and resume a patient", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    first = await arrived("Alpha");
    second = await arrived("Bravo");
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test.beforeEach(async ({ page }) => {
    await loginAs(page, "nurse");
    await gotoReady(page, "/giniflow/station/vitals", () =>
      page.getByRole("heading", { name: "Vitals Station" }),
    );
    await page.getByLabel(/^Search patients/).fill(tag);
  });

  test("1. a waiting patient is stopped and restarted without being called in", async ({
    page,
  }) => {
    await page
      .locator(".squeue")
      .getByRole("button", { name: `Stop P4 Alpha ${tag}` })
      .click();
    const restart = page
      .locator(".squeue")
      .getByRole("button", { name: `Restart P4 Alpha ${tag}` });
    await expect(restart).toBeVisible();
    expect(await state(first)).toEqual({
      status: "checked_in",
      paused: true,
      paused_by: USERS.nurse.id,
    });
    await page.screenshot({ path: test.info().outputPath("on-break.png") });
    await restart.click();
    await expect.poll(async () => (await state(first)).paused).toBe(false);
    expect((await state(first)).status).toBe("checked_in");
  });

  test("2. pausing the patient at the station frees it for the next one", async ({ page }) => {
    const row = (name) => page.locator(".sq-item, .sq-done").filter({ hasText: `P4 ${name}` });
    await row("Alpha").click();
    await expect.poll(async () => (await state(first)).status).toBe("with_vitals");
    await expect(paneTitle(page)).toHaveText(`P4 Alpha ${tag}`);
    await page.screenshot({ path: test.info().outputPath("at-station.png") });
    await page
      .locator(".sdh-acts")
      .getByRole("button", { name: `Pause P4 Alpha ${tag}` })
      .click();
    await expect.poll(async () => (await state(first)).paused).toBe(true);

    await row("Bravo").click();
    await expect.poll(async () => (await state(second)).status).toBe("with_vitals");

    const resume = page.locator(".squeue").getByRole("button", { name: `Resume P4 Alpha ${tag}` });
    await resume.click();
    await expect(page.getByText(/P4 Bravo .* is already at your station/)).toBeVisible();
    expect((await state(first)).paused).toBe(true);

    await page.getByRole("button", { name: "Back to queue" }).click();
    await expect.poll(async () => (await state(second)).status).toBe("vitals_pending");
    await resume.click();
    await expect.poll(async () => (await state(first)).paused).toBe(false);
    expect((await state(first)).status).toBe("with_vitals");
    await expect(paneTitle(page)).toHaveText(`P4 Alpha ${tag}`);
  });

  test("3. a role without the vitals station still cannot pause", async () => {
    const api = await apiAs("lab");
    const response = await api.post(`/api/giniflow/visits/${first}/pause`, { data: {} });
    expect(response.status()).toBe(403);
    await api.dispose();
  });
});
