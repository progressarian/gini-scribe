import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { one, query } from "../helpers/db.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

const tag = newTag();
const TESTS = Array.from({ length: 8 }, (_, i) => `G222 Test ${i + 1} ${tag}`);
const TARGET = TESTS[5];
const NAME = `P4 Pills ${tag}`;
let floor;

const rowOf = (page) => page.locator(".lab-pt").filter({ hasText: NAME });
const headOf = (pane, name) => pane.locator(".lr-sec__head").filter({ hasText: name });

test.describe.serial("G222 a test on the lab card opens the pane at that test", () => {
  test.beforeAll(async () => {
    floor = await setUp(tag);
    const { visit } = await extraVisit(floor, "Pills", { healthray: false });
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [visit],
    );
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [visit]);
    const { id } = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                        amount_paid, sample_status, kind)
       VALUES ($1, 'today', 'paid', 800, 800, 'processing', 'lab') RETURNING id`,
      [visit],
    );
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
       SELECT $1, name, 100 FROM unnest($2::text[]) AS name`,
      [id, TESTS],
    );
  });

  test.afterAll(async () => {
    await tearDown(floor);
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 700 });
    await loginAs(page, "lab_admin");
    await gotoReady(page, "/giniflow/station/lab/processing", () => rowOf(page));
  });

  test("only the clicked test is open and it is scrolled into view", async ({ page }) => {
    await page.route("**/results**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.continue();
    });
    await rowOf(page).locator(".lab-pill").filter({ hasText: TARGET }).click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(headOf(pane, TARGET)).toHaveAttribute("aria-expanded", "true");
    await expect(pane.locator('.lr-sec__head[aria-expanded="true"]')).toHaveCount(1);
    await expect(pane.locator(".lr-sec__head")).toHaveCount(TESTS.length);
    await expect(headOf(pane, TARGET)).toBeInViewport({ ratio: 1 });
    expect(await pane.locator(".dp-scroll").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/G222.png` });

    await page.keyboard.press("Escape");
    await expect(pane).toHaveCount(0);
    await rowOf(page).locator(".lab-pill").filter({ hasText: TESTS[1] }).press("Enter");
    await expect(headOf(pane, TESTS[1])).toHaveAttribute("aria-expanded", "true");
    await expect(pane.locator('.lr-sec__head[aria-expanded="true"]')).toHaveCount(1);
  });

  test("the patient name still opens every test", async ({ page }) => {
    await page.getByRole("button", { name: NAME, exact: true }).click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane.locator('.lr-sec__head[aria-expanded="true"]')).toHaveCount(TESTS.length);
  });
});
