import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { query, one } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = crypto.randomBytes(3).toString("hex");
const BANSHALI = CONSULTANTS.banshali.id;
const made = [];
let day;
let tokenQueueBefore;

async function seedBooked(label) {
  const name = `G111 ${label} ${tag}`;
  const fileNo = `G111${label}-${tag}`;
  const patient = (
    await one(
      `INSERT INTO patients (name, file_no, age, sex) VALUES ($1, $2, 58, 'Female') RETURNING id`,
      [name, fileNo],
    )
  ).id;
  const appointment = (
    await one(
      `INSERT INTO appointments (patient_id, patient_name, file_no, appointment_date, visit_type, doctor_id)
       VALUES ($1, $2, $3, $4::date, 'Follow Up', $5) RETURNING id`,
      [patient, name, fileNo, day, BANSHALI],
    )
  ).id;
  const visit = (
    await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date, appointment_id, appointment_time,
                                    assigned_doctor_id, current_status)
       VALUES ($1, $2::date, $3, '10:00', $4, 'booked') RETURNING id`,
      [patient, day, appointment, BANSHALI],
    )
  ).id;
  made.push({ patient, appointment, visit });
  return { id: visit, name };
}

async function openCheckIn(page, name) {
  await loginAs(page, "reception");
  await gotoReady(page, "/giniflow/station/reception", () =>
    page.getByRole("tab", { name: /^Arrivals/ }),
  );
  await page
    .locator(".ar-row")
    .filter({ hasText: name })
    .getByRole("button", { name: "Arrived" })
    .click();
  return page.getByRole("dialog", { name: "Check in" });
}

test.describe.serial("G111 token assigned at check-in", () => {
  test.beforeAll(async () => {
    day = (await one(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).d;
    tokenQueueBefore = (await one(`SELECT token_queue FROM doctors WHERE id = $1`, [BANSHALI]))
      .token_queue;
    await query(`UPDATE doctors SET token_queue = true WHERE id = $1`, [BANSHALI]);
  });

  test.afterAll(async () => {
    const patients = made.map((m) => m.patient);
    const visits = made.map((m) => m.visit);
    if (visits.length) {
      await query(
        `DELETE FROM audit_log WHERE action = 'giniflow_token_set' AND details->>'visitId' = ANY($1::text[])`,
        [visits],
      );
      await query(
        `DELETE FROM bill_lines WHERE bill_id IN (SELECT id FROM bills WHERE visit_id = ANY($1::uuid[]))`,
        [visits],
      );
      await query(`DELETE FROM bills WHERE visit_id = ANY($1::uuid[])`, [visits]);
      await query(`DELETE FROM giniflow_visit_events WHERE visit_id = ANY($1::uuid[])`, [visits]);
      await query(`DELETE FROM giniflow_visit_steps WHERE visit_id = ANY($1::uuid[])`, [visits]);
      await query(`DELETE FROM giniflow_visits WHERE id = ANY($1::uuid[])`, [visits]);
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [patients]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [patients]);
    }
    await query(`UPDATE doctors SET token_queue = $2 WHERE id = $1`, [
      BANSHALI,
      tokenQueueBefore ?? false,
    ]);
  });

  test("1. an invalid token locks check-in, a valid one is saved with the arrival", async ({
    page,
  }) => {
    const booked = await seedBooked("Typed");
    const panel = await openCheckIn(page, booked.name);
    const token = panel.getByRole("textbox", { name: "Token number" });
    const checkIn = panel.getByRole("button", { name: /^Check in/ });

    await token.fill("abc");
    await expect(panel.getByRole("alert")).toContainText("Enter the token as a whole number.");
    await expect(checkIn).toBeDisabled();

    await panel.locator(".ci-token").screenshot({ path: "e2e/.artifacts/G111-token-error.png" });

    await token.fill("12");
    await panel.locator(".ci-token").screenshot({ path: "e2e/.artifacts/G111-token-field.png" });
    await panel.screenshot({ path: "e2e/.artifacts/G111-checkin-token.png" });
    const tip = panel.getByRole("tooltip");
    await expect(tip).toBeHidden();
    await panel.getByRole("button", { name: "About the token number" }).hover();
    await expect(tip).toContainText("The lowest token sees the Chief Endocrinologist first.");
    await panel.screenshot({ path: "e2e/.artifacts/G111-checkin-token-tip.png" });
    await page.setViewportSize({ width: 390, height: 800 });
    await panel.getByRole("button", { name: "About the token number" }).focus();
    await expect(tip).toBeInViewport({ ratio: 1 });
    await panel.screenshot({ path: "e2e/.artifacts/G111-checkin-token-narrow.png" });
    await checkIn.click();
    await expect
      .poll(() =>
        one(`SELECT current_status, token_no FROM giniflow_visits WHERE id = $1`, [booked.id]),
      )
      .toEqual({ current_status: "checked_in", token_no: 12 });
  });

  test("2. a token given before arrival is shown on the check-in panel", async ({ page }) => {
    const booked = await seedBooked("Early");
    const api = await apiAs("reception");
    const res = await api.patch(`/api/giniflow/visits/${booked.id}/token`, { data: { token: 4 } });
    expect(res.status()).toBe(200);
    await api.dispose();

    const panel = await openCheckIn(page, booked.name);
    await expect(panel.getByRole("textbox", { name: "Token number" })).toHaveValue("4");
  });

  test("3. an emergency is checked in with token 0", async ({ page }) => {
    const booked = await seedBooked("Emergency");
    const panel = await openCheckIn(page, booked.name);
    await panel.getByRole("textbox", { name: "Token number" }).fill("0");
    await panel.locator(".ci-token").screenshot({ path: "e2e/.artifacts/G111-token-zero.png" });
    await panel.getByRole("button", { name: /^Check in/ }).click();
    await expect
      .poll(() =>
        one(`SELECT current_status, token_no FROM giniflow_visits WHERE id = $1`, [booked.id]),
      )
      .toEqual({ current_status: "checked_in", token_no: 0 });
  });
});
