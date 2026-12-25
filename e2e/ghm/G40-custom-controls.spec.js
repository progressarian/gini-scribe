import { test, expect } from "@playwright/test";
import { loginAs, userFor } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { choiceOf, chooseOption, dateOf, pickDate, pickOption } from "../helpers/pickers.mjs";

const NATIVE = 'select, input[type="date"], datalist';
const DOCTOR = "Dr E2E Banshali";
const GINI = "rgb(124, 58, 237)";

test.describe.serial("G40 GHM uses the shared purple controls", () => {
  let patient;
  let appointment;
  let day;

  test.beforeAll(async () => {
    patient = await buildPatient();
    day = (await one(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).d;
    appointment = (
      await one(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
            status, visit_type, booking_status)
         VALUES ($1, $2, $3, $4, $5, $6, '12:30 PM to 1 PM', 'scheduled', 'Follow-Up', 'booked')
         RETURNING id`,
        [patient.id, patient.file_no, patient.name, patient.phone, DOCTOR, day],
      )
    ).id;
  });

  test.afterAll(async () => {
    for (const table of ["call_attempts", "appointment_change_log"])
      await query(`DELETE FROM ${table} WHERE appointment_id = $1`, [appointment]);
    await query(`DELETE FROM appointments WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
  });

  const open = async (page) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/ghm", () => page.getByRole("heading", { name: "Daily Patient Sheet" }));
  };

  test("1. the booking form picks every choice from the shared controls", async ({ page }) => {
    await open(page);
    const add = page.getByRole("button", { name: "New Appointment" });
    await expect(add).toHaveCSS("background-color", GINI);
    await add.click();
    const modal = page.locator(".modal");
    await expect(modal.locator(NATIVE)).toHaveCount(0);
    await pickOption(modal, "Gender", "Female");
    await expect(choiceOf(modal, "Gender")).toContainText("Female");
    await pickDate(modal, "Date of Birth", "1980-03-15");
    await expect(modal.getByRole("spinbutton")).not.toHaveValue("");
    await choiceOf(modal, "Doctor").click();
    await page.getByRole("option", { name: DOCTOR, exact: true }).click();
    await expect(choiceOf(modal, "Doctor")).toContainText(DOCTOR);
    await pickOption(modal, "Visit Type", "Online");
    await expect(choiceOf(modal, "Time Slot")).toBeDisabled();
    await modal.getByRole("checkbox", { name: "Needs home sample collection" }).check();
    await expect(modal.getByRole("checkbox")).toHaveCSS("background-color", GINI);
  });

  test("2. the call log saves the outcome, the caller and the new date", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByPlaceholder(/Search this date/).fill(patient.file_no);
    const row = page.locator("tr", { hasText: patient.name }).first();
    await row.getByRole("button", { name: "Show call history" }).click();
    const form = page.locator(".hist-form");
    await expect(form.locator(NATIVE)).toHaveCount(0);
    await chooseOption(form.getByRole("button", { name: "Call outcome" }), "Rescheduled");
    const caller = form.getByRole("combobox", { name: "Called by" });
    await caller.click();
    await caller.fill("Typed Caller");
    await pickDate(form, "Rescheduled to", day);
    await form.getByRole("button", { name: "+ Log Call" }).click();
    await expect
      .poll(() =>
        one(
          `SELECT outcome, called_by FROM call_attempts
            WHERE appointment_id = $1 ORDER BY id DESC LIMIT 1`,
          [appointment],
        ),
      )
      .toEqual({ outcome: "rescheduled", called_by: "Typed Caller" });
  });

  test("3. a suggested caller can be picked by typing part of the name", async ({ page }) => {
    const agents = [userFor("obt_one").short_name, "G40 Someone Else"];
    await page.route(/cc-calling\/agents/, (route) =>
      route.fulfill({ json: agents.map((name) => ({ name })) }),
    );
    await open(page);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByPlaceholder(/Search this date/).fill(patient.file_no);
    const row = page.locator("tr", { hasText: patient.name }).first();
    await row.getByRole("button", { name: "Show call history" }).click();
    const caller = page.locator(".hist-form").getByRole("combobox", { name: "Called by" });
    await caller.fill("someone");
    await expect(page.getByRole("option")).toHaveText(["G40 Someone Else"]);
    await caller.press("ArrowDown");
    await caller.press("Enter");
    await expect(caller).toHaveValue("G40 Someone Else");
    await expect(page.getByRole("listbox")).toHaveCount(0);
  });

  test("4. the slots panel picks the consultant and the day", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Consultant slots" }).click();
    const panel = page.locator(".cslots");
    await expect(panel.locator(NATIVE)).toHaveCount(0);
    await pickOption(panel, "Consultant", DOCTOR);
    await expect(choiceOf(panel, "Consultant")).toContainText(DOCTOR);
    const before = await dateOf(panel, "Date").inputValue();
    await panel.getByRole("button", { name: "Next day" }).click();
    await expect(dateOf(panel, "Date")).not.toHaveValue(before);
  });

  test("5. the follow-ups filters use the same controls", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/care-followups", () =>
      page.getByRole("heading", { name: "Follow-ups" }),
    );
    await expect(page.locator(".cfu-page").locator(NATIVE)).toHaveCount(0);
    await choiceOf(page, "Type").click();
    await page.getByRole("option", { name: "Department / specialty" }).click();
    await expect(choiceOf(page, "Type")).toContainText("Department / specialty");
    await page.locator(".cfu-filters__clear").click();
    await expect(choiceOf(page, "Type")).toContainText("All");
  });
});
