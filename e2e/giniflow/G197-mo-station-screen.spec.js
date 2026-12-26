import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

const URL = "/giniflow/station/mo";
const tag = newTag();
const nameOf = (label) => `P4 ${label} ${tag}`;
let ids;

const place = async (label, status) => {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(
    `UPDATE giniflow_visits SET current_status = $2, results_status = 'ready' WHERE id = $1`,
    [made.visit, status],
  );
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
     VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
            ($1, $2, 'vitals', NOW() - interval '5 minutes')`,
    [made.visit, status],
  );
  return made;
};

const openPage = async (page) => {
  await loginAs(page, "admin");
  await gotoReady(page, URL, () => page.getByText(nameOf("MoReady")).first());
};

const tile = (page, name) =>
  page.getByRole("group", { name: "Filter my patients" }).getByRole("button", { name });
const list = (page) => page.locator(".mo-list");
const row = (page, label) =>
  list(page)
    .locator(".mo-row")
    .filter({ hasText: nameOf(label) });

test.describe.serial("G197 MO station screen", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await place("MoReady", "vitals_done");
    await place("MoEarly", "vitals_pending");
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("tiles filter the list and early patients can be opened", async ({ page }, info) => {
    await openPage(page);
    await page.screenshot({ path: info.outputPath("list.png") });
    await expect(row(page, "MoEarly")).toHaveAttribute("href", /visit=/);
    await expect(tile(page, /In pipeline/)).toHaveCount(0);
    await page.getByRole("button", { name: "Show counts" }).click();
    await tile(page, /In pipeline/).click();
    await expect(tile(page, /In pipeline/)).toHaveAttribute("aria-pressed", "true");
    await expect(row(page, "MoReady")).toHaveCount(0);
    await expect(row(page, "MoEarly")).toBeVisible();
    await page.getByRole("button", { name: "Hide counts" }).click();
    await expect(tile(page, /In pipeline/)).toHaveCount(0);
    await expect(row(page, "MoReady")).toBeVisible();
  });

  test("search finds one patient and can be cleared", async ({ page }) => {
    await openPage(page);
    const box = page.getByLabel(/^Search patients/);
    await box.fill(nameOf("MoReady"));
    await expect(row(page, "MoEarly")).toHaveCount(0);
    await expect(row(page, "MoReady")).toBeVisible();
    await box.fill("zzzz nobody");
    await expect(page.getByText(/matches “zzzz nobody”/)).toBeVisible();
    await list(page).getByRole("button", { name: "Clear search" }).click();
    await expect(row(page, "MoEarly")).toBeVisible();
  });

  test("a failed queue says so and can be retried", async ({ page }) => {
    await loginAs(page, "admin");
    await page.route("**/stations/mo/queue**", (route) => route.fulfill({ status: 500, json: {} }));
    await gotoReady(page, URL, () => page.getByText("Unable to load your patients"), {
      timeout: 25000,
    });
    await page.unroute("**/stations/mo/queue**");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(row(page, "MoReady")).toBeVisible();
  });

  test("opens the workup, and a phone shows the list or the patient", async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage(page);
    await row(page, "MoReady").click();
    await expect(page.getByRole("heading", { name: nameOf("MoReady") })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Tests to order" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("workup.png") });
    for (const [file, name] of [
      ["plan", "Plan (optional)"],
      ["tests", "Tests to order"],
    ]) {
      await page.getByRole("heading", { name }).evaluate((el) => el.scrollIntoView());
      await page.screenshot({ path: info.outputPath(`${file}.png`) });
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(list(page)).toBeHidden();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath("phone-workup.png") });
    await page.getByRole("button", { name: "Patient list" }).click();
    await expect(row(page, "MoReady")).toBeVisible();
    await page.screenshot({ path: info.outputPath("phone-list.png") });
  });
});
