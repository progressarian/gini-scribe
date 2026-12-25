import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { addStep, checkInWithJourney } = await import("../../server/services/giniflow/journey.js");
const { addLine, finaliseBill, openDraft, readBill } =
  await import("../../server/services/billing/bills.js");
const { saveEdit, startEdit } = await import("../../server/services/billing/billEdit.js");

const tag = newTag();
let ids;

const LAB_PLAN = [
  { catalogId: "check_in", name: "Check-in", minutes: 2 },
  { catalogId: "blood_sample", name: "Lab Collection", minutes: 5 },
  { catalogId: "lab_processing_2", name: "Lab Processing", minutes: 60 },
];

async function labWalkIn(label, { exited = true } = {}) {
  const made = await extraVisit(ids, label, { visitType: null, healthray: false });
  await query(
    `UPDATE giniflow_visits SET current_status = 'booked', assigned_doctor_id = NULL WHERE id = $1`,
    [made.visit],
  );
  await checkInWithJourney(made.visit, { visitTypeId: null, steps: LAB_PLAN }, db);
  if (!exited) return made;
  await query(`UPDATE giniflow_visit_steps SET status = 'done' WHERE visit_id = $1`, [made.visit]);
  await query(`UPDATE giniflow_visits SET current_status = 'exited' WHERE id = $1`, [made.visit]);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, meta)
     VALUES ($1, 'exited', 'system', '{"reason": "lab_only_reports_complete"}')`,
    [made.visit],
  );
  return made;
}

const visitOf = (id) =>
  one(`SELECT current_status, assigned_doctor_id FROM giniflow_visits WHERE id = $1`, [id]);

const stepsOf = async (id) =>
  (
    await query(
      `SELECT step_catalog_id AS id, chain_status AS chain, status FROM giniflow_visit_steps
        WHERE visit_id = $1 ORDER BY step_order`,
      [id],
    )
  ).rows;

async function finalWith(visit, line) {
  const draft = await openDraft(visit, desk, db);
  await addLine(draft.id, line, desk, db);
  const { version } = await readBill(draft.id, db);
  return finaliseBill(draft.id, { version, pay_later: true }, desk, db);
}

const consultLine = () => ({ item_id: ids.consultFu, doctor_id: CONSULTANTS.banshali.id });

const isConsult = (s) => ["with_sd", "with_doctor"].includes(s.chain);

test.describe.serial("G201 a consultation billed after a lab-only visit", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    ids.payLater = (await one(`SELECT allow_pay_later AS v FROM billing_settings`)).v;
    await query(`UPDATE billing_settings SET allow_pay_later = TRUE`);
  });

  test.afterAll(async () => {
    await query(`UPDATE billing_settings SET allow_pay_later = $1`, [ids.payLater]);
    await tearDown(ids);
  });

  test("1. the exited visit reopens with the doctor steps after the finished lab", async () => {
    const { visit } = await labWalkIn("Exited");
    await finalWith(visit, consultLine());
    expect(await visitOf(visit)).toMatchObject({ assigned_doctor_id: CONSULTANTS.banshali.id });
    expect((await visitOf(visit)).current_status).not.toBe("exited");
    const steps = await stepsOf(visit);
    expect(steps.filter((s) => s.id === "blood_sample")).toHaveLength(1);
    expect(steps.find((s) => s.id === "blood_sample").status).toBe("done");
    expect(steps.findIndex(isConsult)).toBeGreaterThan(
      steps.findIndex((s) => s.id === "lab_processing_2"),
    );
    const orders = await one(
      `SELECT count(*)::int AS n FROM giniflow_lab_orders WHERE visit_id = $1`,
      [visit],
    );
    expect(orders.n).toBe(0);
  });

  test("2. lab steps still running stay as they are", async () => {
    const { visit } = await labWalkIn("Running", { exited: false });
    const before = await stepsOf(visit);
    await finalWith(visit, consultLine());
    const after = await stepsOf(visit);
    for (const s of before) expect(after.filter((a) => a.id === s.id)).toEqual([s]);
    expect(after.some(isConsult)).toBe(true);
  });

  test("3. a bill with no consultation leaves the visit closed", async () => {
    const { visit } = await labWalkIn("Procedure");
    const before = await stepsOf(visit);
    await finalWith(visit, { item_id: ids.dressing });
    expect((await visitOf(visit)).current_status).toBe("exited");
    expect(await stepsOf(visit)).toEqual(before);
  });

  test("4. a visit the desk ended is not reopened", async () => {
    const { visit } = await labWalkIn("DeskEnded");
    await query(
      `UPDATE giniflow_visit_events SET meta = '{"source": "counter_end_visit"}'
        WHERE visit_id = $1 AND status = 'exited'`,
      [visit],
    );
    await finalWith(visit, consultLine());
    expect((await visitOf(visit)).current_status).toBe("exited");
  });

  test("5. a consultation added while editing a final bill adds the steps", async () => {
    const { visit } = await labWalkIn("Edited");
    const final = await finalWith(visit, { item_id: ids.dressing });
    await startEdit(final.id, { version: final.version }, desk, db);
    await addLine(final.id, consultLine(), desk, db);
    const { version } = await readBill(final.id, db);
    await saveEdit(final.id, { version, reason: "Wants the doctor too" }, desk, db);
    expect((await stepsOf(visit)).some(isConsult)).toBe(true);
    expect((await visitOf(visit)).current_status).not.toBe("exited");
  });

  test("6. more lab tests can be ordered once the first sample is done", async () => {
    const { visit } = await labWalkIn("MoreLab");
    await finalWith(visit, consultLine());
    await addStep(
      visit,
      { catalogId: "blood_sample", name: "Lab Collection", minutes: 5, tests: [ids.hba1cName] },
      { actorId: desk.actorId },
      db,
    );
    const steps = await stepsOf(visit);
    expect(steps.filter((s) => s.id === "blood_sample").map((s) => s.status)).toEqual(["pending"]);
    expect(steps.some(isConsult)).toBe(true);
  });

  test("7. a consultation billed earlier without the steps shows the button and it adds them", async ({
    page,
  }) => {
    const { visit } = await labWalkIn("Earlier");
    await query(
      `UPDATE giniflow_visit_events SET meta = '{"source": "counter_end_visit"}'
        WHERE visit_id = $1 AND status = 'exited'`,
      [visit],
    );
    await finalWith(visit, consultLine());
    await query(
      `UPDATE giniflow_visit_events SET meta = '{"reason": "lab_only_reports_complete"}'
        WHERE visit_id = $1 AND status = 'exited'`,
      [visit],
    );
    expect((await stepsOf(visit)).some(isConsult)).toBe(false);
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    await page
      .locator(".ar-row")
      .filter({ hasText: `P4 Earlier ${tag}` })
      .getByRole("button", { name: "Arrived for appointment" })
      .click();
    const panel = page.getByRole("dialog", { name: "Check in" });
    await expect(panel.getByText(`${CONSULTANTS.banshali.short_name} · billed`)).toBeVisible();
    const answer = page.waitForResponse((r) => r.url().includes("arrive-for-appointment"));
    const arrive = panel.locator(".dp-foot .btn-full");
    await expect(arrive).toBeEnabled({ timeout: 15000 });
    await arrive.click();
    const response = await answer;
    expect(response.status(), await response.text()).toBe(200);
    expect((await stepsOf(visit)).some(isConsult)).toBe(true);
    expect(await visitOf(visit)).toMatchObject({ assigned_doctor_id: CONSULTANTS.banshali.id });
  });

  test("8. the journey panel offers editing and Lab Collection again", async ({ page }) => {
    const { visit } = await labWalkIn("Panel");
    await finalWith(visit, consultLine());
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    const row = page.locator(".ar-row").filter({ hasText: `P4 Panel ${tag}` });
    await row.getByRole("button", { name: /journey/i }).click();
    const panel = page.getByRole("dialog", { name: "Journey" });
    await panel.getByRole("button", { name: "Edit steps" }).click();
    await panel.getByLabel("Add a step").click();
    await page.getByRole("option", { name: /again/ }).click();
    await expect(page.getByRole("button", { name: "Choose a test" })).toBeDisabled();
  });
});
