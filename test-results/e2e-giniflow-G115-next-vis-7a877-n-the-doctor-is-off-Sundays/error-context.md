# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: e2e/giniflow/G115-next-visit-dropdowns.spec.js >> G115 the next visit is picked as a number and days, weeks or months >> 2. a Sunday saved through the service moves to Monday only when the doctor is off Sundays
- Location: e2e/giniflow/G115-next-visit-dropdowns.spec.js:78:3

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: "2026-12-13"
Received: "2026-12-14"
```

# Test source

```ts
  1   | import { test, expect } from "@playwright/test";
  2   | import { query } from "../helpers/db.mjs";
  3   | import { apiAs, loginAs } from "../helpers/auth.mjs";
  4   | import { gotoReady } from "../helpers/browser.mjs";
  5   | import { assertTestDatabase } from "../setup/guard.mjs";
  6   | import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
  7   | import {
  8   |   followUpDueDate,
  9   |   followUpIntervalLabel,
  10  |   parseFollowUpInterval,
  11  | } from "../../shared/followUp.js";
  12  | 
  13  | if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
  14  | 
  15  | const tag = newTag();
  16  | let ids;
  17  | let made;
  18  | let savedProfile;
  19  | const VISIT_DOCTOR = 9101;
  20  | const setOffWeekdays = (off) =>
  21  |   query(
  22  |     `INSERT INTO doctor_profile (doctor_id, off_weekdays) VALUES ($1, $2::smallint[])
  23  |      ON CONFLICT (doctor_id) DO UPDATE SET off_weekdays = EXCLUDED.off_weekdays`,
  24  |     [VISIT_DOCTOR, off],
  25  |   );
  26  | 
  27  | const addDays = (ymd, days) => {
  28  |   const t = new Date(`${ymd}T00:00:00Z`);
  29  |   t.setUTCDate(t.getUTCDate() + days);
  30  |   return t.toISOString().slice(0, 10);
  31  | };
  32  | const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
  33  | const savedPlan = async () =>
  34  |   (
  35  |     await query(
  36  |       `SELECT next_visit_date::text AS date, next_visit_interval AS interval
  37  |          FROM giniflow_care_plans WHERE visit_id = $1`,
  38  |       [made.visit],
  39  |     )
  40  |   ).rows[0];
  41  | 
  42  | test.describe.serial("G115 the next visit is picked as a number and days, weeks or months", () => {
  43  |   test.beforeAll(async () => {
  44  |     ids = await setUp(tag);
  45  |     made = await extraVisit(ids, "Nextvisit", { healthray: false });
  46  |     await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
  47  |       made.visit,
  48  |     ]);
  49  |     savedProfile = (
  50  |       await query(`SELECT off_weekdays FROM doctor_profile WHERE doctor_id = $1`, [VISIT_DOCTOR])
  51  |     ).rows[0];
  52  |     await setOffWeekdays([0]);
  53  |   });
  54  | 
  55  |   test.afterAll(async () => {
  56  |     if (savedProfile) await setOffWeekdays(savedProfile.off_weekdays);
  57  |     else await query(`DELETE FROM doctor_profile WHERE doctor_id = $1`, [VISIT_DOCTOR]);
  58  |     if (made) {
  59  |       await query(`DELETE FROM giniflow_care_plans WHERE visit_id = $1`, [made.visit]);
  60  |       await query(`DELETE FROM documents WHERE patient_id = $1`, [made.patient]).catch(() => {});
  61  |       await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
  62  |       await query(`DELETE FROM consultations WHERE patient_id = $1`, [made.patient]);
  63  |     }
  64  |     await tearDown(ids);
  65  |   });
  66  | 
  67  |   test("1. the date is counted from the visit day; a Sunday moves only for a Sunday-off doctor", () => {
  68  |     expect(followUpDueDate("2026-10-22", "3 days")).toBe("2026-10-25");
  69  |     expect(followUpDueDate("2026-10-22", "3 days", [0])).toBe("2026-10-26");
  70  |     expect(followUpDueDate("2026-10-22", "1 week")).toBe("2026-10-29");
  71  |     expect(followUpDueDate("2026-01-31", "1 month")).toBe("2026-02-28");
  72  |     expect(followUpIntervalLabel("1", "weeks")).toBe("1 week");
  73  |     expect(followUpIntervalLabel("12", "days")).toBe("12 days");
  74  |     expect(parseFollowUpInterval("~3 months")).toEqual({ count: "3", unit: "months" });
  75  |     expect(parseFollowUpInterval("1 year")).toEqual({ count: "12", unit: "months" });
  76  |   });
  77  | 
  78  |   test("2. a Sunday saved through the service moves to Monday only when the doctor is off Sundays", async () => {
  79  |     const { saveCarePlan } = await import("../../server/services/giniflow/doctorStation.js");
  80  |     const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
  81  |     const sunday = addDays(ids.day, (7 - weekday(ids.day)) % 7 || 7);
  82  |     await saveCarePlan(made.visit, { nextVisitDate: sunday, nextVisitInterval: "" }, null, db);
  83  |     expect((await savedPlan()).date).toBe(addDays(sunday, 1));
  84  | 
  85  |     await setOffWeekdays([]);
  86  |     await saveCarePlan(made.visit, { nextVisitDate: sunday, nextVisitInterval: "" }, null, db);
> 87  |     expect((await savedPlan()).date).toBe(sunday);
      |                                      ^ Error: expect(received).toBe(expected) // Object.is equality
  88  |     await setOffWeekdays([0]);
  89  |   });
  90  | 
  91  |   test("3. the doctor picks a number and Days, sees the date with its day, and it is saved", async ({
  92  |     page,
  93  |   }) => {
  94  |     const toSunday = (7 - weekday(ids.day)) % 7 || 7;
  95  |     const monday = addDays(ids.day, toSunday + 1);
  96  |     await loginAs(page, "admin");
  97  |     const picker = page.getByRole("group", { name: "Next visit after" });
  98  |     await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => picker);
  99  |     await picker.getByRole("combobox", { name: "Number" }).selectOption(String(toSunday));
  100 |     await picker.getByRole("combobox", { name: "Days, weeks or months" }).selectOption("days");
  101 |     const shown = page.locator(".cp-next-date");
  102 |     await expect(shown).toContainText("Monday");
  103 |     await expect(shown).toContainText("moved from Sunday");
  104 |     await expect
  105 |       .poll(savedPlan, { timeout: 10000 })
  106 |       .toEqual({ date: monday, interval: `${toSunday} day${toSunday === 1 ? "" : "s"}` });
  107 | 
  108 |     await picker.getByRole("combobox", { name: "Number" }).selectOption("4");
  109 |     await picker.getByRole("combobox", { name: "Days, weeks or months" }).selectOption("months");
  110 |     await expect(page.getByText("More than 3 months away")).toBeVisible();
  111 |     await picker.getByRole("combobox", { name: "Number" }).selectOption("3");
  112 |     await expect(page.getByText("More than 3 months away")).toHaveCount(0);
  113 | 
  114 |     await picker.getByRole("combobox", { name: "Number" }).selectOption("2");
  115 |     await picker.getByRole("combobox", { name: "Days, weeks or months" }).selectOption("weeks");
  116 |     await expect(shown).not.toContainText("moved from Sunday");
  117 |     await expect
  118 |       .poll(savedPlan, { timeout: 10000 })
  119 |       .toEqual({ date: followUpDueDate(ids.day, "2 weeks"), interval: "2 weeks" });
  120 | 
  121 |     await page.getByRole("button", { name: "Clear the next visit" }).click();
  122 |     await expect(shown).toHaveText("Not set");
  123 |     await expect(picker.getByRole("combobox", { name: "Number" })).toHaveValue("");
  124 |     await expect.poll(async () => (await savedPlan()).date, { timeout: 10000 }).toBeNull();
  125 |   });
  126 | 
  127 |   test("4. Finalize is refused until the next visit is set, on screen and on the server", async ({
  128 |     page,
  129 |   }) => {
  130 |     await query(
  131 |       `UPDATE giniflow_care_plans SET next_visit_date = NULL, next_visit_interval = NULL
  132 |         WHERE visit_id = $1`,
  133 |       [made.visit],
  134 |     );
  135 |     const doctor = await apiAs("banshali");
  136 |     const refused = await doctor.post(`/api/giniflow/stations/doctor/${made.visit}/finalize`, {
  137 |       data: { confirm: true },
  138 |     });
  139 |     expect(refused.status()).toBe(409);
  140 |     expect((await refused.json()).error).toMatch(/next visit/i);
  141 | 
  142 |     await loginAs(page, "banshali");
  143 |     const picker = page.getByRole("group", { name: "Next visit after" });
  144 |     await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => picker);
  145 |     await expect(page.locator(".cp-next-box.is-missing")).toBeVisible();
  146 |     await expect(page.getByText("Required — set the next visit before you finalize")).toBeVisible();
  147 | 
  148 |     const finalize = page.getByRole("button", { name: "Finalize →" });
  149 |     await expect(finalize).toBeDisabled();
  150 |     await expect(page.getByText("Set the next visit before finalizing.")).toBeVisible();
  151 | 
  152 |     await picker.getByRole("combobox", { name: "Number" }).selectOption("1");
  153 |     await picker.getByRole("combobox", { name: "Days, weeks or months" }).selectOption("months");
  154 |     await expect(page.locator(".cp-next-box.is-missing")).toHaveCount(0);
  155 |     await expect.poll(async () => (await savedPlan()).interval, { timeout: 10000 }).toBe("1 month");
  156 | 
  157 |     await expect(finalize).toBeEnabled();
  158 |     await finalize.click();
  159 |     const dialog = page.getByRole("alertdialog", { name: "Confirm finalize" });
  160 |     await expect(
  161 |       dialog.getByText("Set the next visit in the Care plan before finalizing"),
  162 |     ).toHaveCount(0);
  163 |     const accepted = await doctor.post(`/api/giniflow/stations/doctor/${made.visit}/finalize`, {
  164 |       data: { confirm: true },
  165 |     });
  166 |     expect(accepted.status(), await accepted.text()).toBe(200);
  167 |   });
  168 | });
  169 | 
```