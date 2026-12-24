import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const PICTURES = /\p{Emoji_Presentation}|\uFE0F|[▶⏸✓✕✎🖨🗒🗂🗣🩹]/u;
let ids;
let made;

test.describe.serial("G198 the consult screen", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Consult", { healthray: false });
    await query(
      `UPDATE giniflow_visits
          SET current_status = 'with_doctor', results_status = 'ready', category = 'worse_out_of_range'
        WHERE id = $1`,
      [made.visit],
    );
    for (const [status, minutes] of [
      ["checked_in", 90],
      ["with_doctor", 5],
    ]) {
      await query(
        `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
         VALUES ($1, $2, 'reception', NOW() - make_interval(mins => $3))`,
        [made.visit, status, minutes],
      );
    }
    for (const [name, result, days] of [
      ["HbA1c", 8.1, 90],
      ["HbA1c", 9.4, 0],
      ["LDL", 127, 90],
      ["LDL", 92, 0],
    ]) {
      await query(
        `INSERT INTO lab_results (patient_id, test_name, canonical_name, result, unit, test_date)
         VALUES ($1, $2, $2, $3, $4, $5::date - $6::int)`,
        [made.patient, name, result, name === "LDL" ? "mg/dL" : "%", ids.day, days],
      );
    }
    for (const name of ["Metformin 500", "Telma 40"]) {
      await query(
        `INSERT INTO medications (patient_id, name, dose, frequency, timing, is_active)
         VALUES ($1, $2, '1 tab', 'OD', 'After food', true)`,
        [made.patient, name],
      );
    }
  });

  test.afterAll(async () => {
    await query(`DELETE FROM lab_results WHERE patient_id = $1`, [made.patient]);
    await query(`DELETE FROM giniflow_rx_drafts WHERE visit_id = $1`, [made.visit]).catch(() => {});
    await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
    await query(`DELETE FROM giniflow_visit_events WHERE visit_id = $1`, [made.visit]);
    await query(`DELETE FROM giniflow_visits WHERE id = $1`, [made.visit]);
    await query(`DELETE FROM appointments WHERE patient_id = $1`, [made.patient]);
    await query(`DELETE FROM patients WHERE id = $1`, [made.patient]);
    await tearDown(ids);
  });

  test("patient, sections and actions stay in reach, with icons instead of emoji", async ({
    page,
  }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAs(page, "banshali");
    const sections = page.getByRole("navigation", { name: "Consult sections" });
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => sections);

    const patient = page.getByRole("heading", { level: 1, name: `P4 Consult ${tag}` });
    const save = page.getByRole("button", { name: "Save", exact: true });
    const print = page.getByRole("button", { name: "Save & Print", exact: true });
    await expect(page.locator("#s-labs")).toContainText("HbA1c");
    await expect(page.locator("#s-visit-notes")).toBeVisible();
    await expect(sections.getByRole("button", { name: "Chief Endo proposed" })).toHaveCount(0);
    expect(await page.locator(".consult-room").innerText()).not.toMatch(PICTURES);
    await page.screenshot({ path: "e2e/.artifacts/consult-1366.png" });

    await sections.getByRole("button", { name: "Care plan" }).click();
    await expect(page.locator("#s-plan h2")).toBeInViewport();
    await expect(sections.getByRole("button", { name: "Care plan" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    for (const item of [patient, save, print]) await expect(item).toBeInViewport({ ratio: 1 });

    const smbg = page.getByRole("switch", { name: /SMBG/ });
    const admission = page.getByRole("switch", { name: /Needs admission/ });
    for (const toggle of [smbg, admission]) {
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "true");
    }
    await expect(page.getByLabel(/Monitoring instructions/)).toBeVisible();
    await expect
      .poll(async () => {
        const { rows } = await query(
          `SELECT smbg, needs_admission FROM giniflow_care_plans WHERE visit_id = $1`,
          [made.visit],
        );
        return rows[0] ?? null;
      })
      .toEqual({ smbg: true, needs_admission: true });
    await page
      .locator(".cp-next-box")
      .screenshot({ path: "e2e/.artifacts/consult-next-visit.png" });

    const height = await page.locator(".cscroll").evaluate((el) => el.scrollHeight);
    await page.setViewportSize({ width: 1366, height: Math.min(height + 250, 6500) });
    await page.screenshot({ path: "e2e/.artifacts/consult-full.png" });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".cscroll").evaluate((el) => el.scrollTo(0, 0));
    await expect(save).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: "e2e/.artifacts/consult-390.png" });
    const spill = await page.locator(".cscroll").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(spill).toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.getByRole("button", { name: "Finalize", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: "Confirm finalize" });
    await expect(dialog.getByRole("listitem").first()).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/consult-finalize.png" });
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Patients", exact: true }).click();
    await expect(page).toHaveURL(/\/giniflow\/station\/doctor$/);
    expect(errors).toEqual([]);
  });
});
