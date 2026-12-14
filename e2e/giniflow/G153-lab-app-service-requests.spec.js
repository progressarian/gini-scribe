import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const istDay = (offset = 0) =>
  new Date(Date.now() + 330 * 60 * 1000 + offset * 86_400_000).toISOString().slice(0, 10);

test.describe.serial("G153 scans asked for in the app go to the lab, not /ghm", () => {
  let patient;
  let scan;
  let doctor;

  test.beforeAll(async () => {
    patient = await buildPatient({ name: `G153 Scan ${Date.now()}` });
    scan = await one(
      `INSERT INTO app_service_requests (patient_id, service_id, service_name, category, requested_date)
       VALUES ($1, 'ultrasound', 'Ultrasound', 'test', $2) RETURNING id`,
      [patient.id, istDay(3)],
    );
    doctor = await one(
      `INSERT INTO app_service_requests (patient_id, service_id, service_name, category, requested_date)
       VALUES ($1, 'diabetes', 'Diabetes doctor', 'doctor', $2) RETURNING id`,
      [patient.id, istDay(3)],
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

  test("1. the desk lists the doctor request but not the scan", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/desk-requests?tab=services", () => page.getByText(patient.name));
    const rows = page.getByRole("row").filter({ hasText: patient.name });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Diabetes doctor");
    await expect(rows).not.toContainText("Ultrasound");
  });

  test("2. the lab accepts the scan without a /ghm booking", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await gotoReady(page, "/giniflow/station/lab/collection?view=requests", () =>
      page.getByText(patient.name),
    );
    const row = page.getByRole("row").filter({ hasText: patient.name });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Ultrasound");
    await row.getByRole("button", { name: new RegExp(`^Accept ${patient.name}`) }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`Accept Ultrasound for ${patient.name}`);
    await expect(dialog).toContainText("It is not booked on /ghm");
    await dialog.getByRole("textbox", { name: /Note for the patient/ }).fill("Come fasting");
    await dialog.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveCount(0);

    const saved = await one(
      `SELECT status, appointment_id, review_note FROM app_service_requests WHERE id = $1`,
      [scan.id],
    );
    expect(saved).toEqual({
      status: "accepted",
      appointment_id: null,
      review_note: "Come fasting",
    });
    const booked = await one(
      `SELECT COUNT(*)::int AS n FROM appointments WHERE patient_name = $1 OR file_no = $2`,
      [patient.name, patient.file_no],
    );
    expect(booked.n).toBe(0);
    const untouched = await one(`SELECT status FROM app_service_requests WHERE id = $1`, [
      doctor.id,
    ]);
    expect(untouched.status).toBe("pending");
  });
});
