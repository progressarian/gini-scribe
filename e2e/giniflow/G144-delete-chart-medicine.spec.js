import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const PLAIN = `Gabanyl NT ${tag}`;
const DISPENSED = `Telma ${tag}`;
const HOLD_WEEKS = `Atchol ${tag}`;
const HOLD_VISIT = `Montair ${tag}`;
const HOLD_OPEN = `Lipaglyn ${tag}`;
const NEW_ONE = `Zz New ${tag}`;
let ids;
let made;

const url = () => `/giniflow/station/doctor/${made.visit}`;
const one = async (sql, params) => (await query(sql, params)).rows[0];
const item = (name) =>
  one(
    `SELECT id, change_type, hold_until, resume_on::text AS resume_on, source_medication_id
       FROM giniflow_rx_items WHERE visit_id = $1 AND medicine_name = $2`,
    [made.visit, name],
  );

const openDialog = async (page, name) => {
  await loginAs(page, "banshali");
  const rx = page.locator("#s-rx");
  await gotoReady(page, url(), () => rx.getByText(name).first());
  await rx.getByRole("button", { name: `Delete ${name} permanently` }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(`Delete or hold ${name}?`)).toBeVisible();
  return { rx, dialog };
};

const pickHold = async (page, dialog, label) => {
  await dialog.getByRole("button", { name: /^Hold for/ }).click();
  await page.getByRole("listbox").getByRole("option", { name: label }).click();
  await expect(dialog.getByRole("button", { name: `Hold for ${label}` })).toBeVisible();
};

test.describe.serial("G144 delete or hold any medicine", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "DelHold", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO medications (patient_id, name, dose, frequency, is_active, change_type)
       SELECT $1, n, '10 mg', 'OD', true, 'continued' FROM unnest($2::text[]) n`,
      [made.patient, [PLAIN, DISPENSED, HOLD_WEEKS, HOLD_VISIT, HOLD_OPEN]],
    );
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const rx = await import("../../server/services/giniflow/prescription.js");
    await rx.seedDraftFromRegimen(made.visit, db);
    await rx.addItem(
      made.visit,
      {
        medicineName: NEW_ONE,
        pharmacyMatch: NEW_ONE,
        dose: "5 mg",
        frequency: "OD",
        changeType: "new",
      },
      db,
    );
    const { id } = await one(`SELECT id FROM medications WHERE patient_id = $1 AND name = $2`, [
      made.patient,
      DISPENSED,
    ]);
    await query(
      `INSERT INTO medicine_collections (medication_id, patient_id, status) VALUES ($1, $2, 'given')`,
      [id, made.patient],
    );
  });

  test.afterAll(async () => {
    if (made) {
      await query(`DELETE FROM giniflow_care_plans WHERE visit_id = $1`, [made.visit]);
      await query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1`, [made.visit]);
      await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
    }
    await tearDown(ids);
  });

  test("1. deleting a chart medicine removes it everywhere and writes an audit row", async ({
    page,
  }) => {
    const before = await item(PLAIN);
    const { rx, dialog } = await openDialog(page, PLAIN);
    await expect(dialog).not.toContainText("already given");
    await dialog.getByRole("button", { name: "Delete permanently" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(rx.getByText(PLAIN)).toHaveCount(0);

    expect(await item(PLAIN)).toBeUndefined();
    expect(
      await one(`SELECT count(*)::int AS n FROM medications WHERE id = $1`, [
        before.source_medication_id,
      ]),
    ).toEqual({ n: 0 });
    const audit = await one(
      `SELECT medicine_name, deleted_by, jsonb_array_length(collections) AS c
         FROM medication_deletions WHERE medication_id = $1`,
      [before.source_medication_id],
    );
    expect(audit).toMatchObject({ medicine_name: PLAIN, c: 0 });
    expect(audit.deleted_by).not.toBeNull();

    await page.reload();
    await expect(rx.getByText(DISPENSED).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(PLAIN)).toHaveCount(0);
  });

  test("2. a medicine the pharmacy already gave is deleted too, its record archived", async ({
    page,
  }) => {
    const before = await item(DISPENSED);
    const { rx, dialog } = await openDialog(page, DISPENSED);
    await expect(dialog).toContainText("The pharmacy has already given this medicine");
    await dialog.getByRole("button", { name: "Delete permanently" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(rx.getByText(DISPENSED)).toHaveCount(0);

    expect(
      await one(`SELECT count(*)::int AS n FROM medications WHERE id = $1`, [
        before.source_medication_id,
      ]),
    ).toEqual({ n: 0 });
    const audit = await one(
      `SELECT collections->0->>'status' AS status, jsonb_array_length(collections) AS c
         FROM medication_deletions WHERE medication_id = $1`,
      [before.source_medication_id],
    );
    expect(audit).toEqual({ status: "given", c: 1 });
    const blocked = await query(`DELETE FROM medication_deletions WHERE medication_id = $1`, [
      before.source_medication_id,
    ]).catch((e) => e);
    expect(String(blocked.message)).toContain("append-only");
  });

  test("3. hold for a number of weeks from the dialog", async ({ page }) => {
    const { rx, dialog } = await openDialog(page, HOLD_WEEKS);
    await pickHold(page, dialog, "4 weeks");
    await dialog.getByRole("button", { name: "Hold instead" }).click();
    await expect(dialog).toHaveCount(0);
    const row = await item(HOLD_WEEKS);
    const { d } = await one(`SELECT (CURRENT_DATE + 28)::text AS d`);
    expect(row).toMatchObject({ change_type: "paused", hold_until: "date", resume_on: d });
    await expect(rx.getByText(/On hold until/).first()).toBeVisible();
    expect(
      await one(`SELECT is_active FROM medications WHERE id = $1`, [row.source_medication_id]),
    ).toEqual({ is_active: true });
  });

  test("4. hold until next visit picks up the planned date", async ({ page }) => {
    await query(
      `INSERT INTO giniflow_care_plans (visit_id, next_visit_date) VALUES ($1, CURRENT_DATE + 30)
       ON CONFLICT (visit_id) DO UPDATE SET next_visit_date = EXCLUDED.next_visit_date`,
      [made.visit],
    );
    const { rx, dialog } = await openDialog(page, HOLD_VISIT);
    await pickHold(page, dialog, "Until next visit");
    await dialog.getByRole("button", { name: "Hold instead" }).click();
    await expect(dialog).toHaveCount(0);
    const { d } = await one(`SELECT (CURRENT_DATE + 30)::text AS d`);
    expect(await item(HOLD_VISIT)).toMatchObject({
      change_type: "paused",
      hold_until: "next_visit",
      resume_on: d,
    });
    await expect(rx.getByText(/On hold until next visit/).first()).toBeVisible();
  });

  test("5. hold until resumed, then Resume brings it back", async ({ page }) => {
    const { rx, dialog } = await openDialog(page, HOLD_OPEN);
    await pickHold(page, dialog, "Until the doctor resumes it");
    await dialog.getByRole("button", { name: "Hold instead" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await item(HOLD_OPEN)).toMatchObject({
      change_type: "paused",
      hold_until: "indefinite",
      resume_on: null,
    });
    await expect(rx.getByText("⏸ On hold until resumed")).toBeVisible();

    const row = rx.locator(".rx-item", { hasText: HOLD_OPEN });
    await row.getByRole("button", { name: "Resume" }).click();
    await expect
      .poll(() => item(HOLD_OPEN))
      .toMatchObject({ change_type: "continued", hold_until: null, resume_on: null });
  });

  test("6. a medicine added this visit can be held or deleted as well", async ({ page }) => {
    const { rx, dialog } = await openDialog(page, NEW_ONE);
    const trigger = dialog.getByRole("button", { name: "Hold for 2 weeks" });
    await trigger.click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await trigger.click();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: "Hold for 4 weeks" })).toBeFocused();
    await dialog.getByRole("button", { name: "Hold instead" }).click();
    await expect(dialog).toHaveCount(0);
    const { d } = await one(`SELECT (CURRENT_DATE + 28)::text AS d`);
    expect(await item(NEW_ONE)).toMatchObject({
      change_type: "paused",
      hold_until: "date",
      resume_on: d,
    });

    await rx.getByRole("button", { name: `Delete ${NEW_ONE} permanently` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete permanently" }).click();
    await expect.poll(() => item(NEW_ONE)).toBeUndefined();
  });

  test("7. the hold endpoint refuses a hold with no length", async () => {
    const api = await apiAs("banshali");
    const { id } = await item(HOLD_WEEKS);
    const bad = await api.post(`/api/giniflow/stations/doctor/prescription/items/${id}/pause`, {
      data: { until: "date" },
    });
    expect(bad.status()).toBe(400);
    const old = await api.post(`/api/giniflow/stations/doctor/prescription/items/${id}/pause`, {
      data: { weeks: 2 },
    });
    expect(old.status()).toBe(200);
    expect((await old.json()).hold_until).toBe("date");
    await api.dispose();
  });

  test("8. the row Hold button opens a hold-only popup with the duration menu", async ({
    page,
  }) => {
    await loginAs(page, "banshali");
    const rx = page.locator("#s-rx");
    await gotoReady(page, url(), () => rx.getByText(HOLD_OPEN).first());
    await rx.getByRole("button", { name: `Hold ${HOLD_OPEN}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(`Hold ${HOLD_OPEN}?`)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Delete permanently" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Hold instead" })).toHaveCount(0);

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await item(HOLD_OPEN)).toMatchObject({ change_type: "continued" });

    await rx.getByRole("button", { name: `Hold ${HOLD_OPEN}` }).click();
    await pickHold(page, dialog, "8 weeks");
    await dialog.getByRole("button", { name: "Hold", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const { d } = await one(`SELECT (CURRENT_DATE + 56)::text AS d`);
    expect(await item(HOLD_OPEN)).toMatchObject({
      change_type: "paused",
      hold_until: "date",
      resume_on: d,
    });
  });
});
