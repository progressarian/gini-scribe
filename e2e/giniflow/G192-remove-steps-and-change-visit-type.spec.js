import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { LAB_ONLY_DOCTOR } from "../../shared/labOnly.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { addStep, ensurePlan, getJourney } =
  await import("../../server/services/giniflow/journey.js");
const { changeVisitType, removeStep } =
  await import("../../server/services/giniflow/journeyEdit.js");

const tag = newTag();
let ids;
let adminDoctor = null;

async function onFloor(label, status = "checked_in", type = "FU_APPT") {
  const { visit } = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE giniflow_visits SET current_status = $2, visit_type_id = $3 WHERE id = $1`, [
    visit,
    status,
    type,
  ]);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, occurred_at)
     VALUES ($1, 'checked_in', NOW() - interval '30 minutes')`,
    [visit],
  );
  await ensurePlan(visit);
  return visit;
}

const idsOf = (journey) => journey.steps.map((s) => s.catalogId);
const step = (journey, id) => journey.steps.find((s) => s.catalogId === id);
const statusOf = async (visit) =>
  (await one(`SELECT current_status AS s FROM giniflow_visits WHERE id = $1`, [visit])).s;
const markDone = (visit, id) =>
  query(
    `UPDATE giniflow_visit_steps SET status = 'done', started_at = NOW(), completed_at = NOW()
      WHERE visit_id = $1 AND step_catalog_id = $2`,
    [visit, id],
  );

test.describe("G192 remove any open step and change the visit type", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    const existing = await one(`SELECT id FROM doctors WHERE name = $1`, [LAB_ONLY_DOCTOR]);
    if (!existing)
      adminDoctor = (
        await one(
          `INSERT INTO doctors (name, role, pin, is_active)
           VALUES ($1, 'consultant', 'x', TRUE) RETURNING id`,
          [LAB_ONLY_DOCTOR],
        )
      ).id;
  });

  test.afterAll(async () => {
    if (adminDoctor)
      await query(`UPDATE appointments SET doctor_id = NULL WHERE doctor_id = $1`, [adminDoctor]);
    await tearDown(ids);
    if (adminDoctor) await query(`DELETE FROM doctors WHERE id = $1`, [adminDoctor]);
  });

  test("1. a planned step can be removed, a finished or running one cannot", async () => {
    const visit = await onFloor("Remove");
    const before = await getJourney(visit);
    const after = await removeStep(step(before, "billing").stepId);
    expect(idsOf(after)).toEqual(idsOf(before).filter((id) => id !== "billing"));

    await markDone(visit, "vitals");
    await expect(removeStep(step(before, "vitals").stepId)).rejects.toMatchObject({ status: 409 });
    await query(
      `UPDATE giniflow_visit_steps SET status = 'in_progress' WHERE visit_id = $1 AND step_catalog_id = 'rx_explain'`,
      [visit],
    );
    await expect(removeStep(step(before, "rx_explain").stepId)).rejects.toMatchObject({
      status: 409,
    });
  });

  test("2. removing vitals moves a waiting patient on to the next queue", async () => {
    const visit = await onFloor("Vitals");
    await removeStep(step(await getJourney(visit), "vitals").stepId);
    expect(["sd_pending", "ready_for_doctor"]).toContain(await statusOf(visit));
  });

  test("3. the stop a patient is waiting for cannot be removed", async () => {
    const visit = await onFloor("Waiting", "pharmacy_pending");
    const pharmacy = step(await getJourney(visit), "pharmacy");
    await query(`UPDATE giniflow_visit_steps SET status = 'pending' WHERE id = $1`, [
      pharmacy.stepId,
    ]);
    await expect(removeStep(pharmacy.stepId)).rejects.toMatchObject({ status: 409 });
  });

  test("4. Lab Billing with an ordered test stays, so the payment gate holds", async () => {
    const visit = await onFloor("Gate", "checked_in", "FU_APPT_TESTS");
    const journey = await addStep(visit, { catalogId: "abi", name: "ABI Test", minutes: 10 });
    await expect(removeStep(step(journey, "lab_billing").stepId)).rejects.toMatchObject({
      status: 409,
    });
  });

  test("5. the last step of a journey stays", async () => {
    const visit = await onFloor("Last");
    await query(
      `DELETE FROM giniflow_visit_steps WHERE visit_id = $1 AND step_catalog_id <> 'billing'`,
      [visit],
    );
    const { steps } = await getJourney(visit);
    await expect(removeStep(steps[0].stepId)).rejects.toMatchObject({ status: 409 });
  });

  test("6. changing the type keeps finished and added steps and puts the rest after", async () => {
    const visit = await onFloor("Change", "vitals_done");
    await markDone(visit, "vitals");
    await addStep(visit, { name: "Insulin demo", minutes: 5 });
    const before = await getJourney(visit);
    const finished = before.steps.filter((s) => ["done", "in_progress"].includes(s.status));
    const after = await changeVisitType(visit, { visitTypeId: "FU_APPT_TESTS" });
    expect(after.visitTypeId).toBe("FU_APPT_TESTS");
    expect(after.steps.slice(0, finished.length).map((s) => s.stepId)).toEqual(
      finished.map((s) => s.stepId),
    );
    expect(idsOf(after)).toEqual(expect.arrayContaining(["lab_billing", "blood_sample"]));
    expect(after.steps.some((s) => s.name === "Insulin demo")).toBe(true);
    expect(idsOf(after).filter((id) => id === "vitals")).toHaveLength(1);
    expect(after.steps.map((s) => s.order)).toEqual(after.steps.map((_, i) => i + 1));

    const back = await changeVisitType(visit, { visitTypeId: "FU_APPT" });
    expect(idsOf(back)).not.toContain("blood_sample");
    expect(back.steps.some((s) => s.name === "Insulin demo")).toBe(true);
    const { total } = await one(
      `SELECT planned_total_min AS total FROM giniflow_visits WHERE id = $1`,
      [visit],
    );
    expect(total).toBe(back.plannedTotalMin);
  });

  test("7. ordered tests survive a change to a type without tests", async () => {
    const visit = await onFloor("Ordered", "checked_in", "FU_APPT_TESTS");
    await addStep(visit, { catalogId: "abi", name: "ABI Test", minutes: 10 });
    const after = await changeVisitType(visit, { visitTypeId: "FU_APPT" });
    expect(idsOf(after)).toEqual(expect.arrayContaining(["lab_billing", "abi"]));
  });

  test("8. a station already passed is not added again, and an ended visit refuses", async () => {
    const visit = await onFloor("Passed", "rx_pending");
    await query(
      `DELETE FROM giniflow_visit_steps WHERE visit_id = $1 AND step_catalog_id = 'vitals'`,
      [visit],
    );
    const after = await changeVisitType(visit, { visitTypeId: "NEW_APPT" });
    expect(idsOf(after)).not.toContain("vitals");
    await query(`UPDATE giniflow_visits SET current_status = 'exited' WHERE id = $1`, [visit]);
    await expect(changeVisitType(visit, { visitTypeId: "FU_APPT" })).rejects.toMatchObject({
      status: 409,
    });
    await expect(changeVisitType(visit, { visitTypeId: "LAB_ONLY" })).rejects.toBeTruthy();
  });

  test("9. reception does both from the journey pane", async ({ page }) => {
    const visit = await onFloor("Pane");
    await markDone(visit, "billing");
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    await page
      .locator(".ar-row")
      .filter({ hasText: `P4 Pane ${tag}` })
      .locator("button.ar-journey")
      .click();
    const pane = page.getByRole("dialog", { name: "Journey" });
    const stops = pane.getByRole("region", { name: "Planned stops" });
    await stops.getByRole("button", { name: "Edit steps" }).click();
    await expect(stops.getByRole("button", { name: "Remove Billing" })).toHaveCount(0);
    await stops.getByRole("button", { name: "Remove Prescription Explain" }).click();
    await page.getByRole("button", { name: "Remove step", exact: true }).last().click();
    await expect(stops).not.toContainText("Prescription Explain");

    const types = pane.getByRole("group", { name: "Visit type" });
    await expect(types.getByRole("button", { name: "Lab only" })).toBeVisible();
    await types.getByRole("button", { name: /^F\/U Appt \+ Tests/ }).click();
    await page.screenshot({ path: "e2e/.artifacts/G192-confirm.png" });
    await page.getByRole("button", { name: "Change visit type" }).click();
    await expect(types.getByRole("button", { name: /^F\/U Appt \+ Tests/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(stops).toContainText("Lab Billing");
    await expect(stops.getByRole("listitem").first()).toContainText("Billing");
    await expect(stops.getByRole("listitem").first()).toContainText("Done");
    await page.screenshot({ path: "e2e/.artifacts/G192-pane.png" });

    await types.getByRole("button", { name: "Lab only" }).click();
    await page.getByRole("button", { name: "Change to lab only" }).last().click();
    await expect(types.getByRole("button", { name: /^Lab only/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
});
