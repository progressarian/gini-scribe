import { test, expect } from "@playwright/test";
import { loginAs, userFor } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const SLOT = "12:30 PM to 1 PM";

const todayAppointment = (patient) =>
  one(
    `INSERT INTO appointments
       (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
        status, visit_type, booking_status)
     VALUES ($1, $2, $3, $4, 'Dr E2E Banshali', (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
             $5, 'scheduled', 'Follow-Up', 'booked')
     RETURNING id`,
    [patient.id, patient.file_no, patient.name, patient.phone, SLOT],
  );

test.describe("G24 the sheet asks for the call status when a call ends", () => {
  const patients = [];

  test.beforeEach(async () => {
    await query(
      `DELETE FROM call_claim_sessions
        WHERE called_by_id = $1 AND started_at > NOW() - INTERVAL '2 days'`,
      [userFor("admin").id],
    );
  });

  test.afterAll(async () => {
    const ids = patients.map((p) => p.id);
    for (const table of ["call_claim_sessions", "call_attempts", "appointment_change_log"])
      await query(
        `DELETE FROM ${table} WHERE appointment_id IN
           (SELECT id FROM appointments WHERE patient_id = ANY($1::int[]))`,
        [ids],
      );
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  });

  const openRow = async (page, patient) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/ghm", () => page.getByRole("heading", { name: "Daily Patient Sheet" }));
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByPlaceholder(/Search this date/).fill(patient.file_no);
    const row = page.locator("tr", { hasText: patient.name }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    return row;
  };

  test("1. ending a call asks for its status, and the answer is saved", async ({ page }) => {
    const p = await buildPatient();
    patients.push(p);
    const appt = await todayAppointment(p);
    const row = await openRow(page, p);

    await row.getByRole("button", { name: "Calling" }).click();
    await row.getByRole("button", { name: "You" }).click();

    const prompt = page.getByRole("region", { name: "Call ended. How did it go?" });
    await expect(prompt).toBeVisible({ timeout: 15000 });
    await expect(prompt).toContainText(p.name);
    await expect(prompt).toContainText(`UHID ${p.file_no}`);

    await prompt.getByRole("button", { name: "Not Picked Up" }).click();
    await expect(prompt).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /need a status/ })).toBeHidden();

    const saved = await one(`SELECT call_status, call_made_by FROM appointments WHERE id = $1`, [
      appt.id,
    ]);
    expect(saved.call_status).toBe("not_picked");
    expect(saved.call_made_by).toBeTruthy();
  });

  test("2. Later keeps the call on the reminder, which can still be filled", async ({ page }) => {
    const p = await buildPatient();
    patients.push(p);
    const appt = await todayAppointment(p);
    const row = await openRow(page, p);

    await row.getByRole("button", { name: "Calling" }).click();
    await row.getByRole("button", { name: "You" }).click();
    const prompt = page.getByRole("region", { name: "Call ended. How did it go?" });
    await prompt.getByRole("button", { name: "Later", exact: true }).click();
    await expect(prompt).toBeHidden();

    const chip = page.getByRole("button", { name: "1 call need a status" });
    await expect(chip).toBeVisible();
    await chip.click();
    const list = page.getByRole("region", { name: "Your calls today without a status" });
    await expect(list).toContainText(p.name);
    await list.getByRole("button", { name: "Called / Spoke" }).click();
    await expect(chip).toBeHidden({ timeout: 15000 });

    const saved = await one(`SELECT call_status FROM appointments WHERE id = $1`, [appt.id]);
    expect(saved.call_status).toBe("called");
  });
});
