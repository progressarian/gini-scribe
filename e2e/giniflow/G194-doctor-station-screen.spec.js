import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const STATUSES = {
  DrReady: "ready_for_doctor",
  DrPipe: "sd_pending",
  DrDone: "pharmacy_pending",
};
const made = {};
let ids;

const statusOf = async (visit) =>
  (await query(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [visit])).rows[0]
    .current_status;

const expectGroupsOpen = async (page) => {
  const toggles = page.locator(".doc-list .lab-stage__toggle");
  await expect(toggles.first()).toBeVisible();
  await expect(page.locator('.doc-list .lab-stage__toggle[aria-expanded="false"]')).toHaveCount(0);
};

test.describe.serial("G194 the consultant list uses the lab station layout", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    for (const [label, status] of Object.entries(STATUSES)) {
      made[label] = await extraVisit(ids, label, { healthray: false });
      await query(
        `UPDATE giniflow_visits
            SET current_status = $2, results_status = 'ready', category = 'worse_out_of_range',
                priority = $3, priority_reason = $4
          WHERE id = $1`,
        [
          made[label].visit,
          status,
          label === "DrReady" ? "urgent" : "normal",
          label === "DrReady" ? "Chest pain" : null,
        ],
      );
      for (const [step, minutes] of [
        ["checked_in", 130],
        [status, 65],
      ]) {
        await query(
          `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
           VALUES ($1, $2, 'reception', NOW() - make_interval(mins => $3))`,
          [made[label].visit, step, minutes],
        );
      }
    }
  });

  test.afterAll(async () => {
    for (const m of Object.values(made)) {
      await query(`DELETE FROM giniflow_visit_events WHERE visit_id = $1`, [m.visit]);
      await query(`DELETE FROM giniflow_visits WHERE id = $1`, [m.visit]);
      await query(`DELETE FROM appointments WHERE patient_id = $1`, [m.patient]);
      await query(`DELETE FROM patients WHERE id = $1`, [m.patient]);
    }
    await tearDown(ids);
  });

  test("tiles filter, search narrows, and opening a ready patient in a new tab starts the consult", async ({
    page,
    context,
  }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAs(page, "banshali");
    const tiles = page.getByRole("group", { name: "Filter the patient list" });
    const card = (label) => page.getByRole("link", { name: new RegExp(`P4 ${label} ${tag}`) });
    await gotoReady(page, "/giniflow/station/doctor", () => page.locator(".doc-list"));
    await expect(card("DrDone")).toBeVisible();
    await expect(tiles).toHaveCount(0);
    await page.getByRole("button", { name: "Show counts" }).click();
    await expectGroupsOpen(page);

    const pipeline = page.locator(".doc-list").getByRole("button", { name: /^In pipeline/ });
    await expect(card("DrPipe")).toBeVisible();
    await pipeline.click();
    await expect(card("DrPipe")).toBeHidden();
    await pipeline.click();
    await expect(card("DrPipe")).toBeVisible();
    await expect(card("DrReady")).toContainText("Urgent");
    await expect(card("DrReady")).toContainText("Chest pain");
    await expect(card("DrReady")).toContainText("1h 5m");
    await expect(card("DrReady").locator("svg.lucide").first()).toBeVisible();
    expect(await page.locator(".doctor-room").innerText()).not.toMatch(
      /\p{Extended_Pictographic}/u,
    );
    await page.screenshot({ path: "e2e/.artifacts/doctor-station-1366.png" });

    await tiles.getByRole("button", { name: /Completed/ }).click();
    await expect(card("DrDone")).toBeVisible();
    await expect(card("DrReady")).toHaveCount(0);
    await tiles.getByRole("button", { name: /All patients/ }).click();

    const search = page.getByRole("textbox", { name: "Search patients today" });
    await search.fill(`DrPipe ${tag}`);
    await expect(card("DrReady")).toHaveCount(0);
    await expect(card("DrPipe")).toBeVisible();
    await search.fill(`nobody-${tag}`);
    await expect(page.getByText(/Nobody matches/)).toBeVisible();
    await page.getByRole("button", { name: "Clear search" }).last().click();
    await expect(card("DrReady")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card("DrReady")).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/doctor-station-390.png" });
    const spill = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(spill).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1366, height: 768 });

    const newTab = context.waitForEvent("page");
    await card("DrReady").click({ modifiers: ["ControlOrMeta"] });
    const opened = await newTab;
    await expect.poll(() => statusOf(made.DrReady.visit)).toBe("with_doctor");
    await opened.close();

    await card("DrReady").click();
    await expect(page).toHaveURL(new RegExp(`/giniflow/station/doctor/${made.DrReady.visit}$`));
    expect(await statusOf(made.DrReady.visit)).toBe("with_doctor");
    expect(errors).toEqual([]);
  });

  test("consult has no full screen or Patients button on desktop, and Board shows only to roles that can open it", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    const board = page.getByRole("link", { name: "Board", exact: true });
    await gotoReady(page, "/giniflow/station/doctor", () => board);

    await gotoReady(page, `/giniflow/station/doctor/${made.DrPipe.visit}`, () =>
      page.locator(".consult-room .station-bar"),
    );
    await expect(page.getByRole("button", { name: "Full screen" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Patients", exact: true })).toBeHidden();

    await loginAs(page, "banshali");
    await gotoReady(page, "/giniflow/station/doctor", () => page.locator(".doc-list"));
    await expect(board).toHaveCount(0);
  });

  test("the patient opens beside the list, and unsaved work is kept until the doctor decides", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAs(page, "banshali");
    const card = (label) => page.getByRole("link", { name: new RegExp(`P4 ${label} ${tag}`) });
    const details = page.getByRole("region", { name: "Patient details" });
    const patient = (label) =>
      details.getByRole("heading", { level: 1, name: `P4 ${label} ${tag}` });
    await gotoReady(page, "/giniflow/station/doctor", () => page.locator(".doc-list"));
    await expectGroupsOpen(page);
    await expect(details.getByText("No patient open")).toBeVisible();

    await card("DrPipe").click();
    await expect(patient("DrPipe")).toBeVisible();
    await expect(card("DrPipe")).toHaveAttribute("aria-current", "true");
    await expect(page).toHaveURL(new RegExp(`/station/doctor/${made.DrPipe.visit}$`));
    await page.screenshot({ path: "e2e/.artifacts/doctor-split-1366.png" });

    const certificate = details.getByRole("textbox", { name: /Certificate text/ });
    await certificate.fill("Fit to travel");
    await card("DrDone").click();
    await expect(page.getByText("Leave with work in hand?")).toBeVisible();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(patient("DrPipe")).toBeVisible();
    await expect(certificate).toHaveValue("Fit to travel");

    await card("DrDone").click();
    await page.getByRole("button", { name: "Discard & leave" }).click();
    await expect(patient("DrDone")).toBeVisible();
    await expect(card("DrDone")).toHaveAttribute("aria-current", "true");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(patient("DrDone")).toBeVisible();
    await expect(card("DrPipe")).toBeHidden();
    await page.screenshot({ path: "e2e/.artifacts/doctor-split-390.png" });
    await details.getByRole("button", { name: "Patients", exact: true }).click();
    await expect(card("DrPipe")).toBeVisible();
  });
});
