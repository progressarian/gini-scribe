import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import {
  followUpDueDate,
  followUpIntervalLabel,
  parseFollowUpInterval,
} from "../../shared/followUp.js";
import { chooseOption } from "../helpers/pickers.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
let made;
let savedProfile;
const VISIT_DOCTOR = 9101;
const setOffWeekdays = (off) =>
  query(
    `INSERT INTO doctor_profile (doctor_id, off_weekdays) VALUES ($1, $2::smallint[])
     ON CONFLICT (doctor_id) DO UPDATE SET off_weekdays = EXCLUDED.off_weekdays`,
    [VISIT_DOCTOR, off],
  );

const addDays = (ymd, days) => {
  const t = new Date(`${ymd}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
};
const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const savedPlan = async () =>
  (
    await query(
      `SELECT next_visit_date::text AS date, next_visit_interval AS interval
         FROM giniflow_care_plans WHERE visit_id = $1`,
      [made.visit],
    )
  ).rows[0];

test.describe.serial("G115 the next visit is picked as a number and days, weeks or months", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Nextvisit", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
      made.visit,
    ]);
    savedProfile = (
      await query(`SELECT off_weekdays FROM doctor_profile WHERE doctor_id = $1`, [VISIT_DOCTOR])
    ).rows[0];
    await setOffWeekdays([0]);
  });

  test.afterAll(async () => {
    if (savedProfile) await setOffWeekdays(savedProfile.off_weekdays);
    else await query(`DELETE FROM doctor_profile WHERE doctor_id = $1`, [VISIT_DOCTOR]);
    if (made) {
      await query(`DELETE FROM giniflow_care_plans WHERE visit_id = $1`, [made.visit]);
      await query(`DELETE FROM documents WHERE patient_id = $1`, [made.patient]).catch(() => {});
      await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM consultations WHERE patient_id = $1`, [made.patient]);
    }
    await tearDown(ids);
  });

  test("1. the date is counted from the visit day; a Sunday moves only for a Sunday-off doctor", () => {
    expect(followUpDueDate("2026-10-22", "3 days")).toBe("2026-10-25");
    expect(followUpDueDate("2026-10-22", "3 days", [0])).toBe("2026-10-26");
    expect(followUpDueDate("2026-10-22", "1 week")).toBe("2026-10-29");
    expect(followUpDueDate("2026-01-31", "1 month")).toBe("2026-02-28");
    expect(followUpIntervalLabel("1", "weeks")).toBe("1 week");
    expect(followUpIntervalLabel("12", "days")).toBe("12 days");
    expect(parseFollowUpInterval("~3 months")).toEqual({ count: "3", unit: "months" });
    expect(parseFollowUpInterval("1 year")).toEqual({ count: "12", unit: "months" });
  });

  test("2. a Sunday saved through the service moves to Monday only when the doctor is off Sundays", async () => {
    const { saveCarePlan } = await import("../../server/services/giniflow/doctorStation.js");
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const sunday = addDays(ids.day, (7 - weekday(ids.day)) % 7 || 7);
    await saveCarePlan(made.visit, { nextVisitDate: sunday, nextVisitInterval: "" }, null, db);
    expect((await savedPlan()).date).toBe(addDays(sunday, 1));

    await setOffWeekdays([]);
    await saveCarePlan(made.visit, { nextVisitDate: sunday, nextVisitInterval: "" }, null, db);
    expect((await savedPlan()).date).toBe(sunday);
    await setOffWeekdays([0]);
  });

  test("3. the doctor picks a number and Days, sees the date with its day, and it is saved", async ({
    page,
  }) => {
    const toSunday = (7 - weekday(ids.day)) % 7 || 7;
    const monday = addDays(ids.day, toSunday + 1);
    await loginAs(page, "admin");
    const picker = page.getByRole("group", { name: "Next visit after" });
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => picker);
    const unit = picker.getByRole("button", { name: /^Days, weeks or months/ });
    await expect(unit).toHaveText("Weeks");
    await chooseOption(picker.getByRole("button", { name: /^Number/ }), String(toSunday));
    await chooseOption(picker.getByRole("button", { name: /^Days, weeks or months/ }), "Days");
    const shown = page.locator(".cp-next-date");
    await expect(shown).toContainText("Monday");
    await expect(shown).toContainText("moved from Sunday");
    await expect
      .poll(savedPlan, { timeout: 10000 })
      .toEqual({ date: monday, interval: `${toSunday} day${toSunday === 1 ? "" : "s"}` });

    await chooseOption(picker.getByRole("button", { name: /^Number/ }), "4");
    await chooseOption(picker.getByRole("button", { name: /^Days, weeks or months/ }), "Months");
    await expect(page.getByText("More than 3 months away")).toBeVisible();
    await chooseOption(picker.getByRole("button", { name: /^Number/ }), "3");
    await expect(page.getByText("More than 3 months away")).toHaveCount(0);

    await chooseOption(picker.getByRole("button", { name: /^Number/ }), "2");
    await chooseOption(picker.getByRole("button", { name: /^Days, weeks or months/ }), "Weeks");
    await expect(shown).not.toContainText("moved from Sunday");
    await expect
      .poll(savedPlan, { timeout: 10000 })
      .toEqual({ date: followUpDueDate(ids.day, "2 weeks"), interval: "2 weeks" });

    await page.getByRole("button", { name: "Clear the next visit" }).click();
    await expect(shown).toHaveText("Not set");
    await expect(picker.getByRole("button", { name: /^Number/ })).toHaveText("—");
    await expect(unit).toHaveText("Weeks");
    await expect.poll(async () => (await savedPlan()).date, { timeout: 10000 }).toBeNull();
  });

  test("4. Without a next visit the doctor is warned, and Finalize still goes through", async ({
    page,
  }) => {
    await query(
      `UPDATE giniflow_care_plans SET next_visit_date = NULL, next_visit_interval = NULL
        WHERE visit_id = $1`,
      [made.visit],
    );

    await loginAs(page, "banshali");
    const picker = page.getByRole("group", { name: "Next visit after" });
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => picker);
    await expect(page.locator(".cp-next-box.is-missing")).toHaveCount(0);

    const finalize = page.getByRole("button", { name: "Finalize", exact: true });
    await expect(finalize).toBeEnabled();
    await expect(page.getByText("No next visit set yet.")).toBeVisible();
    await finalize.click();
    const dialog = page.getByRole("alertdialog", { name: "Confirm finalize" });
    await expect(
      dialog.getByText(
        "No next visit set — the prescription will go out without a follow-up date.",
      ),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close & resolve" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Finalize prescription" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Close & resolve" }).click();
    await expect(dialog).toHaveCount(0);

    const doctor = await apiAs("banshali");
    const accepted = await doctor.post(`/api/giniflow/stations/doctor/${made.visit}/finalize`, {
      data: { confirm: true },
    });
    expect(accepted.status(), await accepted.text()).toBe(200);
  });
});
