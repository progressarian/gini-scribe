import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const istDay = (offset = 0) =>
  new Date(Date.now() + 330 * 60 * 1000 + offset * 86_400_000).toISOString().slice(0, 10);

test.describe.serial("G34 booking an app service request from the desk", () => {
  let patient;
  let request;

  test.beforeAll(async () => {
    patient = await buildPatient({ name: `G34 Booking ${Date.now()}` });
    request = await one(
      `INSERT INTO app_service_requests (patient_id, service_id, service_name, category, requested_date)
       VALUES ($1, 'g34-physio', 'Physiotherapy', 'therapy', $2) RETURNING id`,
      [patient.id, istDay(2)],
    );
  });

  test.afterAll(async () => {
    if (!patient) return;
    await query(`DELETE FROM app_service_requests WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM appointments WHERE file_no = $1 OR patient_name = $2`, [
      patient.file_no,
      patient.name,
    ]);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
  });

  const openDialog = async (page) => {
    await page
      .getByRole("button", { name: new RegExp(`^Accept and book ${patient.name}`) })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`Book Physiotherapy for ${patient.name}`);
    return dialog;
  };

  test("1. the dialog closes only on a full click outside it", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/desk-requests?tab=services", () => page.getByText(patient.name));
    const dialog = await openDialog(page);
    const note = dialog.getByRole("textbox", { name: /Note for \/ghm/ });
    const box = await note.boundingBox();

    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(5, 5, { steps: 4 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();

    await page.mouse.move(5, 5);
    await page.mouse.down();
    await page.mouse.move(box.x + 10, box.y + 10, { steps: 4 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();

    await page.mouse.click(5, 5);
    await expect(dialog).toHaveCount(0);
  });

  test("2. slot and visit type come from the custom pickers and reach /ghm", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/desk-requests?tab=services", () => page.getByText(patient.name));
    const dialog = await openDialog(page);
    await expect(dialog.locator("select")).toHaveCount(0);
    await expect(dialog).toContainText(patient.file_no);

    await dialog.locator(".brf-field").filter({ hasText: "Time slot" }).locator("button").click();
    await page.getByRole("option", { name: /^10 AM to 10:30 AM/ }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByText("Follow-Up", { exact: true }).click();
    await dialog.getByRole("textbox", { name: /Note for \/ghm/ }).fill("Bring old reports");
    await dialog.getByRole("button", { name: "Accept & book" }).click();
    await expect(dialog).toHaveCount(0);

    const saved = await one(
      `SELECT r.status, a.time_slot, a.visit_type, a.appointment_date::text AS day
         FROM app_service_requests r JOIN appointments a ON a.id = r.appointment_id
        WHERE r.id = $1`,
      [request.id],
    );
    expect(saved).toEqual({
      status: "accepted",
      time_slot: "10 AM to 10:30 AM",
      visit_type: "Follow-Up",
      day: istDay(2),
    });
  });
});
