import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const ordered = await import("../../server/services/billing/orderedServices.js");

const db = getPool();
const tag = newTag();
let ids;

const at = async (label, status) => {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE giniflow_visits SET current_status = $2 WHERE id = $1`, [made.visit, status]);
  return made;
};

const openReception = async (page) => {
  await loginAs(page, "reception");
  await gotoReady(page, "/giniflow/station/reception", () =>
    page.getByRole("tab", { name: /^Arrivals/ }),
  );
};

const row = (page, label) => page.locator(".ar-row").filter({ hasText: `P4 ${label} ${tag}` });

const shot = (page, name) => page.screenshot({ path: `e2e/.artifacts/G184-${name}.png` });

const fitsAcross = async (pane) =>
  expect(
    await pane.evaluate((el) =>
      [el, ...el.querySelectorAll(".dp-scroll, .pane-sec")].every(
        (box) => box.scrollWidth <= box.clientWidth + 1,
      ),
    ),
  ).toBe(true);

test.describe("G184 reception side panes", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. check in says why it is blocked and frees up once the journey has a step", async ({
    page,
  }) => {
    await at("Pane", "booked");
    await openReception(page);
    await row(page, "Pane").getByRole("button", { name: "Arrived" }).click();
    const pane = page.getByRole("dialog", { name: "Check in" });
    const journey = pane.getByRole("region", { name: "Journey" });
    const remove = journey.getByRole("button", { name: /^Remove / });
    await expect(remove.first()).toBeVisible();
    await shot(page, "check-in");
    await fitsAcross(pane);

    while (await remove.count()) await remove.first().click();
    await expect(journey.getByText("No steps yet")).toBeVisible();
    await expect(pane.getByText("Add at least one step to the journey")).toBeVisible();
    await expect(pane.locator(".dp-foot .btn-full")).toBeDisabled();
    await shot(page, "check-in-empty");

    await journey.getByRole("button", { name: "Add a step" }).click();
    await page.getByRole("option", { name: /^Vitals/ }).click();
    await expect(journey.getByText("1 step · about")).toBeVisible();
    await journey.getByRole("button", { name: "Custom step" }).click();
    await journey.getByLabel("Custom step name").fill("Show the insulin pen");
    await journey.getByLabel("Custom step minutes").fill("7");
    await journey.getByRole("button", { name: "Add step" }).click();
    await expect(journey.getByRole("listitem")).toHaveCount(2);
    await journey.getByRole("button", { name: "Move Show the insulin pen up" }).click();
    await expect(journey.getByRole("listitem").first()).toContainText("Show the insulin pen");
    await expect(pane.getByText("Add at least one step to the journey")).toHaveCount(0);
    await expect(pane.getByRole("button", { name: "Check in only — bill later" })).toBeEnabled({
      timeout: 15000,
    });
    await shot(page, "check-in-custom");

    await journey.getByRole("button", { name: "Add a step" }).click();
    await page.getByRole("option", { name: /^Blood Sample/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsAcross(pane);
    await shot(page, "check-in-phone");
  });

  test("2. back for tests is sent from the foot once a test is chosen", async ({ page }) => {
    await at("Back", "exited");
    await openReception(page);
    await row(page, "Back").getByRole("button", { name: "Back for tests" }).click();
    const pane = page.getByRole("dialog", { name: "Back for tests" });
    await expect(
      pane.getByRole("button", { name: "Choose a test to send back for" }),
    ).toBeDisabled();
    await pane.getByRole("button", { name: "Add a test" }).click();
    await page.getByRole("option").first().click();
    await expect(pane.getByRole("button", { name: "Send back for 1 test" })).toBeEnabled();
    await shot(page, "back-for-tests");
    await fitsAcross(pane);
    await pane.getByRole("button", { name: "Cancel" }).click();
    await expect(pane).toHaveCount(0);
  });

  test("3. procedures and the journey open in the same pane", async ({ page }) => {
    const { visit } = await at("Procs", "checked_in");
    const echo = await one(
      `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, price_per_patient)
       VALUES ($1, $2, $3, 0, 'procedure', TRUE) RETURNING id`,
      [`P4-ECHO-${tag}`, `2D echo ${tag}`, ids.subgroup],
    );
    await ordered.addOrderedService(visit, { item_id: echo.id, agreed_rate: "1800" }, desk, db);
    await query(
      `INSERT INTO giniflow_visit_steps (visit_id, step_catalog_id, step_name, step_order, source)
       VALUES ($1, 'vitals', 'Vitals', 1, 'template')`,
      [visit],
    );
    await openReception(page);
    await row(page, "Procs").getByTitle("Procedures priced for this patient").click();
    const pane = page.getByRole("dialog", { name: "Procedures" });
    await expect(pane.getByRole("region", { name: "Procedures" })).toContainText(`2D echo ${tag}`);
    await shot(page, "procedures");
    await fitsAcross(pane);
    await pane.getByRole("button", { name: "Back" }).click();
    await row(page, "Procs").locator("button.ar-journey").click();
    const journey = page.getByRole("dialog", { name: "Journey" });
    await expect(journey.getByRole("region", { name: "Planned stops" })).toContainText("Vitals");
    await shot(page, "journey");
  });

  test("4. the machine pane names the patient in the same header", async ({ page }) => {
    const { visit } = await at("Machine", "checked_in");
    for (const name of [ids.abiName, "ECG"]) {
      const order = await one(
        `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                          sample_status, kind)
         VALUES ($1, 'today', 'paid', 0, 'ordered', 'machine') RETURNING id`,
        [visit],
      );
      await query(
        `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, 0)`,
        [order.id, name],
      );
    }
    await loginAs(page, "admin");
    await page.goto("/giniflow/station/machine");
    await page.getByText(`P4 Machine ${tag}`).first().click();
    const pane = page.getByRole("dialog", { name: "Machine test" });
    await expect(pane.getByRole("heading", { level: 2 })).toContainText(`P4 Machine ${tag}`);
    await expect(pane.locator(".rec-head")).toContainText(`F4Machine-${tag}`);
    await shot(page, "machine");
    await fitsAcross(pane);
    await pane.getByRole("button", { name: "Back", exact: true }).click();
    await expect(pane).toHaveCount(0);
  });
});
