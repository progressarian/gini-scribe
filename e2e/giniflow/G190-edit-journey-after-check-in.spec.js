import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { addStep, getJourney } = await import("../../server/services/giniflow/journey.js");
const { removeStep } = await import("../../server/services/giniflow/journeyEdit.js");

const tag = newTag();
let ids;

const PLAN = [
  ["billing", "Billing", null, "done"],
  ["wait_chief", "Wait for Chief", "ready_for_doctor", "done"],
  ["chief_consult", "Chief Consultation", "with_doctor", "done"],
  ["rx_explain", "Prescription Explain", "with_rx", "done"],
  ["pharmacy", "Pharmacy / Exit", "dispensed", "pending"],
];

async function atPharmacy(label, events = [], status = "pharmacy_pending") {
  const { visit } = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE giniflow_visits SET current_status = $2 WHERE id = $1`, [visit, status]);
  await query(`DELETE FROM giniflow_visit_steps WHERE visit_id = $1`, [visit]);
  for (const [i, [id, name, chain, state]] of PLAN.entries())
    await query(
      `INSERT INTO giniflow_visit_steps
         (visit_id, step_order, step_catalog_id, step_name, planned_duration_min, chain_status, status)
       VALUES ($1, $2, $3, $4, 5, $5, $6)`,
      [visit, i + 1, id, name, chain, state],
    );
  for (const [i, event] of events.entries())
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, occurred_at)
       VALUES ($1, $2, NOW() - make_interval(mins => $3))`,
      [visit, event, 60 - i * 10],
    );
  return visit;
}

const names = (journey) => journey.steps.map((s) => s.name);

test.describe("G190 edit a journey after check-in", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. a new step lands after the last finished stop", async () => {
    const visit = await atPharmacy("After");
    const journey = await addStep(visit, {
      catalogId: "dietitian",
      name: "Dietitian",
      minutes: 10,
    });
    expect(names(journey).slice(-2)).toEqual(["Dietitian", "Pharmacy / Exit"]);
    expect(journey.steps.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(journey.steps.at(-2)).toMatchObject({ status: "pending", manual: true });
  });

  test("2. a deleted station the patient already visited comes back as done", async () => {
    const visit = await atPharmacy("Been", ["with_vitals", "vitals_done"]);
    const journey = await addStep(visit, { catalogId: "vitals", name: "Vitals", minutes: 5 });
    const vitals = journey.steps.find((s) => s.catalogId === "vitals");
    expect(vitals.status).toBe("done");
    expect((new Date(vitals.completedAt) - new Date(vitals.startedAt)) / 60_000).toBeCloseTo(10, 2);
  });

  test("3. a station the patient never visited is not claimed as done", async () => {
    const visit = await atPharmacy("Never");
    const journey = await addStep(visit, { catalogId: "vitals", name: "Vitals", minutes: 5 });
    expect(journey.steps.find((s) => s.catalogId === "vitals").status).toBe("pending");
  });

  test("4. an ended visit refuses a new step", async () => {
    const visit = await atPharmacy("Ended", [], "exited");
    await expect(addStep(visit, { name: "Late", minutes: 5 })).rejects.toMatchObject({
      status: 409,
    });
    expect((await getJourney(visit)).totalCount).toBe(5);
  });

  const ordersOf = async (visit) =>
    (
      await query(
        `SELECT o.id, o.payment_status, t.test_name FROM giniflow_lab_orders o
           JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id WHERE o.visit_id = $1`,
        [visit],
      )
    ).rows;
  const ABI = { catalogId: "abi", name: "ABI Test", minutes: 10 };

  test("5. adding a machine test raises one unpaid order and holds its step", async () => {
    const visit = await atPharmacy("Abi");
    const journey = await addStep(visit, ABI);
    const abi = journey.steps.filter((s) => s.catalogId === "abi");
    expect(abi).toHaveLength(1);
    expect(abi[0].status).toBe("pending");
    expect((await ordersOf(visit)).map((o) => o.payment_status)).toEqual(["pending"]);
    await expect(removeStep(abi[0].stepId)).rejects.toMatchObject({ status: 409 });
  });

  test("6. putting back a reported machine test charges nothing more", async () => {
    const visit = await atPharmacy("Again");
    await addStep(visit, ABI);
    await query(
      `UPDATE giniflow_lab_orders SET sample_status = 'reported', payment_status = 'paid'
        WHERE visit_id = $1`,
      [visit],
    );
    await query(
      `DELETE FROM giniflow_visit_steps WHERE visit_id = $1 AND step_catalog_id = 'abi'`,
      [visit],
    );
    const journey = await addStep(visit, ABI);
    expect(journey.steps.find((s) => s.catalogId === "abi").status).toBe("done");
    expect(await ordersOf(visit)).toHaveLength(1);
  });

  test("7. a blood sample orders the chosen tests once", async () => {
    const visit = await atPharmacy("Blood");
    const { name } = await one(
      `SELECT test_name AS name FROM giniflow_test_catalog
        WHERE category <> 'machine' AND is_active AND price > 0 ORDER BY id LIMIT 1`,
    );
    const journey = await addStep(visit, {
      catalogId: "blood_sample",
      name: "Blood Sample",
      minutes: 5,
      tests: [name],
    });
    expect(journey.steps.filter((s) => s.catalogId === "blood_sample")).toHaveLength(1);
    expect((await ordersOf(visit)).map((o) => o.test_name)).toEqual([name]);
  });

  test("8. reception adds, moves and removes steps from the journey pane", async ({ page }) => {
    const visit = await atPharmacy("Desk");
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    await page
      .locator(".ar-row")
      .filter({ hasText: `P4 Desk ${tag}` })
      .locator("button.ar-journey")
      .click();
    const pane = page.getByRole("dialog", { name: "Journey" });
    const stops = pane.getByRole("region", { name: "Planned stops" });
    await expect(stops.getByLabel("Add a step")).toHaveCount(0);
    await stops.getByRole("button", { name: "Edit steps" }).click();
    await stops.getByRole("button", { name: "Add a step" }).click();
    const options = page.getByRole("listbox").getByRole("option");
    await expect(options.filter({ hasText: "Dietitian" })).toBeVisible();
    await expect(options.filter({ hasText: /^Billing/ })).toHaveCount(0);
    await page.screenshot({ path: "e2e/.artifacts/G190-dropdown.png" });
    await options.filter({ hasText: "Dietitian" }).click();
    await expect(stops.getByRole("listitem").nth(4)).toContainText("Dietitian");
    await stops.getByRole("button", { name: "Move Dietitian up" }).click();
    await expect(stops.getByRole("listitem").nth(3)).toContainText("Dietitian");

    await stops.getByRole("button", { name: "Add a step" }).click();
    for (const test of ["ABI", "VPT", "Fundus", "ECG"])
      await expect(options.filter({ hasText: test })).toHaveCount(1);
    await options.filter({ hasText: "Blood Sample" }).click();
    await expect(page.getByRole("button", { name: "Add step only" })).toBeVisible();
    await page.getByRole("button", { name: "Add a test" }).click();
    await page.getByRole("option").first().click();
    await expect(page.getByRole("button", { name: "Order 1 test" })).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/G190-blood.png" });
    await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
    await stops.getByRole("button", { name: "Add a step" }).click();
    await options.filter({ hasText: "ABI" }).click();
    await page.getByRole("button", { name: "Add and order" }).click();
    await expect(stops).toContainText("ABI Test");
    expect(await ordersOf(visit)).toHaveLength(1);
    await query(`DELETE FROM giniflow_lab_orders WHERE visit_id = $1`, [visit]);
    await stops.getByRole("button", { name: "Remove ABI Test" }).click();
    await page.getByRole("button", { name: "Remove step", exact: true }).last().click();
    await expect(stops).not.toContainText("ABI Test");

    await stops.getByRole("button", { name: "Custom step" }).click();
    await stops.getByLabel("Custom step name").fill("Insulin pen demo");
    await stops.getByRole("button", { name: "Add step" }).click();
    await expect(stops.getByRole("listitem").nth(5)).toContainText("Insulin pen demo");
    await expect(stops.getByRole("button", { name: "Remove Billing" })).toHaveCount(0);
    await page.screenshot({ path: "e2e/.artifacts/G190-editing.png" });

    await stops.getByRole("button", { name: "Remove Insulin pen demo" }).click();
    await page.getByRole("button", { name: "Remove step", exact: true }).last().click();
    await expect(stops.getByRole("listitem")).toHaveCount(6);
    await stops.getByRole("button", { name: "Finish editing" }).click();
    await stops.getByRole("button", { name: "Mark done" }).click();
    await expect(stops.getByRole("button", { name: "Undo done" })).toHaveCount(2);

    expect(names(await getJourney(visit))).toEqual([
      "Billing",
      "Wait for Chief",
      "Chief Consultation",
      "Dietitian",
      "Prescription Explain",
      "Pharmacy / Exit",
    ]);

    await stops.getByRole("button", { name: "Edit steps" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "e2e/.artifacts/G190-phone.png" });
    expect(await stops.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
});
