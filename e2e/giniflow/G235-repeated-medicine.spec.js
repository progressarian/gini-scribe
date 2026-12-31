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
let db;
let rx;

const linesOf = async (name) =>
  (
    await query(
      `SELECT id, change_type FROM giniflow_rx_items WHERE visit_id = $1 AND medicine_name = $2`,
      [made.visit, name],
    )
  ).rows;

test.describe.serial("G235 one medicine is never active twice on a prescription", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Repeat", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
      made.visit,
    ]);
    ({ db } = await import("../billing/phase4b/p4b-refunds.mjs"));
    rx = await import("../../server/services/giniflow/prescription.js");
  });

  test.afterAll(async () => {
    await query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1`, [made.visit]);
    await tearDown(ids);
  });

  test("1. the same add sent twice at once saves one line", async () => {
    const name = `Semanext ${tag}`;
    const sent = await Promise.allSettled([
      rx.addItem(made.visit, { medicineName: name }, db),
      rx.addItem(made.visit, { medicineName: name }, db),
    ]);
    expect(sent.map((s) => s.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(sent.find((s) => s.reason).reason).toMatchObject({ status: 409 });
    expect(await linesOf(name)).toHaveLength(1);
  });

  test("2. a stopped line can't come back while another line is active", async () => {
    const name = `Awiqli ${tag}`;
    const first = await rx.addItem(made.visit, { medicineName: name }, db);
    await rx.stopItem(first.id, "Changed", db);
    await rx.addItem(made.visit, { medicineName: name }, db);
    const refusal = { status: 409, message: expect.stringContaining("already active") };
    await expect(rx.resumeItem(first.id, db)).rejects.toMatchObject(refusal);
    await expect(rx.pauseItem(first.id, { weeks: 2 }, db)).rejects.toMatchObject(refusal);
    await expect(rx.updateItem(first.id, { changeType: "new" }, db)).rejects.toMatchObject(refusal);
  });

  test("3. a stopped line with no other line still resumes", async () => {
    const { id } = await rx.addItem(made.visit, { medicineName: `Concor ${tag}` }, db);
    await rx.stopItem(id, "Changed", db);
    expect((await rx.resumeItem(id, db)).change_type).toBe("continued");
  });

  test("4. an older draft that already holds both lines is named clearly", async () => {
    const { assertNoRepeatedMedicine } =
      await import("../../server/services/giniflow/consultMedicines.js");
    const line = (frequency, change_type = "new") => ({
      medicine_name: "Semanext",
      dose: "0.25 mg",
      frequency,
      change_type,
    });
    expect(() => assertNoRepeatedMedicine([line("OD"), line("Weekly")])).toThrow(
      "Semanext (0.25 mg, OD / 0.25 mg, Weekly)",
    );
    expect(() => assertNoRepeatedMedicine([line("OD", "stopped"), line("Weekly")])).not.toThrow();
  });

  test("5. on screen: picking a medicine already there says so before it is added", async ({
    page,
  }) => {
    const name = `Glizid ${tag}`;
    await rx.addItem(made.visit, { medicineName: name, dose: "60 mg", frequency: "OD" }, db);
    await loginAs(page, "banshali");
    const section = page.locator("#s-rx");
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () =>
      section.getByText(name).first(),
    );
    await section.getByRole("button", { name: "+ Add medicine" }).click();
    await section.getByRole("textbox", { name: "Medicine" }).fill(name);
    await section.locator(".rx-result").first().click();
    const warning = section
      .getByRole("alert")
      .filter({ hasText: "is already on this prescription" });
    await expect(warning).toContainText("60 mg, OD");
    await expect(section.getByRole("button", { name: "+ Add to prescription" })).toBeDisabled();
    await warning.getByRole("button", { name: "Edit that line" }).click();
    await expect(section.locator(".rx-edit")).toBeVisible();
    await expect(section.locator(".rx-add")).toHaveCount(0);
    expect(await linesOf(name)).toHaveLength(1);
  });

  test("6. on screen: an older draft holding a medicine twice warns on both lines", async ({
    page,
  }) => {
    const name = `Daplo ${tag}`;
    const { id } = await rx.addItem(made.visit, { medicineName: name, frequency: "OD" }, db);
    await query(
      `INSERT INTO giniflow_rx_items
         (visit_id, consult_id, medicine_name, pharmacy_match, frequency, change_type, sort_order)
       SELECT visit_id, consult_id, medicine_name, pharmacy_match, 'Weekly', change_type, 99
         FROM giniflow_rx_items WHERE id = $1`,
      [id],
    );
    await loginAs(page, "banshali");
    const section = page.locator("#s-rx");
    const warnings = section
      .getByRole("alert")
      .filter({ hasText: `${name} is on this prescription twice` });
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => warnings.first());
    await expect(warnings).toHaveCount(2);
    await expect(warnings.first()).toContainText("Weekly");
  });
});
