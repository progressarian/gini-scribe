import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";

const TAG = `Zblock${Date.now()}`;
const NOTE = "Shouted at the front desk team and refused to leave the waiting area when asked";
const patients = [];

const blockedPatient = async (name, overrides = {}) => {
  const patient = await buildPatient({
    name: `${name} ${TAG}`,
    is_blocked: true,
    blocked_reason_code: "abusive_behaviour",
    blocked_note: NOTE,
    blocked_at: new Date(),
    blocked_by: "E2E Admin",
    address: "House 12, Phase 7, Mohali",
    ...overrides,
  });
  await query(
    `INSERT INTO patient_block_log (patient_id, action, reason_code, note, actor_name)
     VALUES ($1, 'block', 'abusive_behaviour', $2, 'E2E Admin')`,
    [patient.id, NOTE],
  );
  patients.push(patient);
  return patient;
};

const openPage = async (page) => {
  await loginAs(page, "admin");
  await gotoReady(page, "/admin/blocklist", () =>
    page.getByRole("heading", { name: "Blocked patients", level: 1 }),
  );
  await page.getByLabel("Search blocked patients").fill(TAG);
};

const rowOf = (page, patient) => page.getByRole("listitem").filter({ hasText: patient.name });

test.describe.serial("G39 blocked patients page", () => {
  test.beforeAll(async () => {
    await blockedPatient("Asha Kumari");
    await blockedPatient("Venkatanarasimharajuvaripeta Subramaniam Balakrishnan", {
      address: null,
      blocked_note: null,
    });
  });

  test.afterAll(async () => {
    const ids = patients.map((patient) => patient.id);
    await query(`DELETE FROM patient_block_log WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  });

  test("lists who is blocked and why, and shows the history", async ({ page }, info) => {
    await openPage(page);
    await expect(page.getByText("Showing 1–2 of 2 blocked patients")).toBeVisible();
    const row = rowOf(page, patients[0]);
    await expect(row).toContainText(patients[0].file_no);
    await expect(row).toContainText("Abusive / threatening behaviour");
    await expect(row).toContainText(NOTE);
    await row.getByRole("button", { name: /^History of/ }).click();
    await expect(row.getByRole("region", { name: "Block history" })).toContainText("E2E Admin");
    await page.screenshot({ path: info.outputPath("desktop.png") });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.screenshot({ path: info.outputPath("mobile.png") });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("a search that matches nobody can be cleared", async ({ page }) => {
    await openPage(page);
    await page.getByLabel("Search blocked patients").fill(`${TAG}-nobody`);
    await expect(page.getByText("No blocked patients match that search")).toBeVisible();
    await page.getByRole("button", { name: "Clear search" }).last().click();
    await expect(rowOf(page, patients[0])).toBeVisible();
  });

  test("a failed load offers a retry", async ({ page }) => {
    await page.route("**/api/patient-blocks?*", (route) =>
      route.fulfill({ status: 400, json: { error: "nope" } }),
    );
    await openPage(page);
    await expect(page.getByText("Unable to load blocked patients")).toBeVisible({
      timeout: 20000,
    });
    await page.unroute("**/api/patient-blocks?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(rowOf(page, patients[0])).toBeVisible();
  });

  test("unblocking needs a reason and takes the patient off the list", async ({ page }, info) => {
    await openPage(page);
    await rowOf(page, patients[0])
      .getByRole("button", { name: /^Unblock/ })
      .click();
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", { name: "Unblock", exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(/Why is this block being lifted/).fill("Apologised");
    await page.screenshot({ path: info.outputPath("dialog.png") });
    await confirm.click();
    await expect(page.getByText(`${patients[0].name} is no longer blocked`)).toBeVisible();
    await expect(rowOf(page, patients[0])).toHaveCount(0);
    await expect(rowOf(page, patients[1])).toBeVisible();
    const stored = await one(`SELECT is_blocked FROM patients WHERE id = $1`, [patients[0].id]);
    expect(stored.is_blocked).toBe(false);
  });
});
