import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const MACHINES = ["ABI", "VPT", "Fundus", "TMT", "ECG"];
const PICTURES = /\p{Emoji_Presentation}|\uFE0F|[▶⏸✓✕↩🗑]/u;
let ids;

async function machineOrder(testName, status) {
  const { visit } = await extraVisit(ids, `G169${testName}${status}`, { healthray: false });
  const order = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      amount_paid, sample_status, kind)
     VALUES ($1, 'today', 'paid', 500, 500, $2, 'machine') RETURNING id`,
    [visit, status],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, 500)`,
    [order.id, testName],
  );
  await query(`DELETE FROM giniflow_visit_events WHERE visit_id = $1`, [visit]);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
     VALUES ($1, 'checked_in', 'reception', now() - interval '60 minutes'),
            ($1, 'vitals_done', 'vitals', now() - interval '55 minutes')`,
    [visit],
  );
  await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [visit]);
}

test.describe.serial("G169 icons on the machine station", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    for (const name of MACHINES) await machineOrder(name, "paid");
    await machineOrder("Fundus", "processing");
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. every machine has its own icon and the queue shows no emoji", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await loginAs(page, "machine_tech");
    const tiles = page.locator(".mroom__machine");
    await gotoReady(page, "/giniflow/station/machine", () => tiles.first());
    const drawings = new Set();
    for (const name of MACHINES) {
      const icon = tiles.filter({ hasText: name }).locator(".mroom__icon svg");
      await expect(icon).toHaveCount(1);
      drawings.add(await icon.innerHTML());
    }
    expect(drawings.size).toBe(MACHINES.length);
    await expect(page.locator(".mc-card").first()).toBeVisible();
    await expect(page.locator(".mc-machine svg").first()).toBeVisible();
    expect(await page.locator(".mroom .inner").first().innerText()).not.toMatch(PICTURES);
  });

  test("2. the test pane uses icons and Start test still works", async ({ page }) => {
    await loginAs(page, "machine_tech");
    const card = page.locator(".mc-card").filter({ hasText: "ABI" }).filter({ hasText: "G169" });
    await gotoReady(page, "/giniflow/station/machine", () => card.first());
    await card.first().locator(".mc-card__main").click();
    const start = page.getByRole("button", { name: "Start test", exact: true }).last();
    await expect(start.locator("svg")).toHaveCount(1);
    await start.click();
    await expect(page.locator(".toast.show")).toContainText("in progress");
  });

  test("3. the report totals carry the same icons", async ({ page }) => {
    await loginAs(page, "machine_tech");
    const panel = page.getByRole("region", { name: "Machine Room report" });
    await gotoReady(page, "/giniflow/station/machine?view=report", () => panel);
    await expect(panel.getByLabel("Report totals").locator("svg")).toHaveCount(MACHINES.length);
    expect(await panel.innerText()).not.toMatch(PICTURES);
  });

  test("4. the phone layout does not scroll sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "machine_tech");
    await gotoReady(page, "/giniflow/station/machine", () => page.locator(".mc-card").first());
    const wider = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wider).toBeLessThanOrEqual(0);
    const tools = page.locator(".station-bar");
    for (const part of [
      tools.getByLabel(/^Search machine tests/),
      tools.getByRole("group", { name: "Queue date" }),
      tools.getByRole("link", { name: "Stations" }),
    ]) {
      const box = await part.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
  });
});
