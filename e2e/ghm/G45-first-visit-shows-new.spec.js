import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";

const { LIST_PREDICATES } = await import("../../shared/patientLists.js");

const DOCTOR = "Dr E2E Banshali";

const book = (patient, day, { type, status = "scheduled", booked = "booked", preferred = null }) =>
  one(
    `INSERT INTO appointments
       (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
        status, visit_type, booking_status, preferred_date, preferred_time_slot)
     VALUES ($1, $2, $3, $4, $5, $6::date, '12 PM to 1 PM', $7, $8, $9, $10::date,
             CASE WHEN $10::date IS NULL THEN NULL ELSE '12 PM to 1 PM' END)
     RETURNING id, visit_type`,
    [
      patient.id,
      patient.file_no,
      patient.name,
      patient.phone,
      DOCTOR,
      day,
      status,
      type,
      booked,
      preferred,
    ],
  );

test.describe("G45 a patient with no earlier visit is New on the GHM lists", () => {
  const people = {};
  let admin, day, before;

  const list = async (bucket) => {
    const res = await admin.get(
      `/api/ghm-appointments?date=${day}&mode=followup&limit=500&page=1&calls=all&bucket=${bucket}`,
    );
    expect(res.status()).toBe(200);
    return res.json();
  };
  const typesIn = async (bucket) => {
    const { data } = await list(bucket);
    return Object.fromEntries(
      Object.entries(people).flatMap(([key, p]) => {
        const row = data.find((r) => r.patient_id === p.id);
        return row ? [[key, row.shown_visit_type]] : [];
      }),
    );
  };

  test.beforeAll(async () => {
    ({ day, before } = await one(
      `SELECT (d + 3)::text AS day, (d - 30)::text AS before
         FROM (SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS d) t`,
    ));
    for (const key of ["first", "blank", "missed", "returning", "older", "within3", "tests"])
      people[key] = await buildPatient();
    await book(people.first, day, { type: "Follow-Up" });
    await book(people.blank, day, { type: null });
    await book(people.missed, before, { type: "New", status: "no_show", preferred: day });
    await book(people.returning, before, { type: "New Patient", status: "completed" });
    await book(people.returning, day, { type: "Follow-Up" });
    await query(`INSERT INTO consultations (patient_id, visit_date) VALUES ($1, $2::date)`, [
      people.older.id,
      before,
    ]);
    await book(people.older, day, { type: "Follow-Up" });
    await book(people.within3, day, { type: "Within 3 Days" });
    await book(people.tests, day, { type: "Investigation" });
    admin = await apiAs("admin");
  });

  test.afterAll(async () => {
    const ids = Object.values(people).map((p) => p.id);
    await query(`DELETE FROM consultations WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  });

  test("1. Confirmed shows New only for patients who never came before", async () => {
    expect(await typesIn("coming_today")).toEqual({
      first: "New",
      blank: "New",
      missed: "New",
      returning: "Follow-Up",
      older: "Follow-Up",
      within3: "Within 3 Days",
      tests: "Investigation",
    });
  });

  test("2. the New and Follow-up pills agree with the badge and add up", async () => {
    expect(Object.keys(await typesIn("new_patient")).sort()).toEqual(["blank", "first", "missed"]);
    expect(Object.keys(await typesIn("follow_up")).sort()).toEqual([
      "older",
      "returning",
      "tests",
      "within3",
    ]);
    const { summary } = await list("coming_today");
    expect(summary.new_patient + summary.follow_up).toBe(summary.total);
  });

  test("3. the export puts them on the New Patients sheet", async () => {
    const { data } = await list("coming_today");
    const sheetOf = (key) => {
      const row = data.find((r) => r.patient_id === people[key].id);
      return Object.keys(LIST_PREDICATES).filter((k) => LIST_PREDICATES[k](row, day));
    };
    expect(sheetOf("first")).toEqual(["new"]);
    expect(sheetOf("missed")).toEqual(["new"]);
    expect(sheetOf("returning")).toEqual(["followup"]);
  });

  test("4. the saved booking itself is not changed", async () => {
    const row = await one(`SELECT visit_type FROM appointments WHERE patient_id = $1`, [
      people.first.id,
    ]);
    expect(row.visit_type).toBe("Follow-Up");
  });

  test("5. the page shows the New badge under Confirmed", async ({ page }) => {
    await loginAs(page, "admin");
    const rowOf = (key) => page.locator("tr", { hasText: people[key].file_no }).first();
    await gotoReady(page, "/ghm?tab=fu3&pill=coming_today", () => rowOf("first"));
    await expect(rowOf("first").locator(".badge", { hasText: /^New$/ })).toBeVisible();
    await expect(rowOf("returning").locator(".badge", { hasText: /^Follow-Up$/ })).toBeVisible();
    if (process.env.DM_SHOTS)
      await page.screenshot({ path: `${process.env.DM_SHOTS}/ghm-confirmed.png` });
  });

  test("6. Booking Status keeps its colour when the page is opened directly", async ({ page }) => {
    await loginAs(page, "admin");
    const row = page.locator("tr", { hasText: people.first.file_no }).first();
    await gotoReady(page, "/ghm?tab=fu3&pill=coming_today", () => row);
    const status = row.getByRole("button", { name: "Booked", exact: true });
    await expect(status).toHaveCSS("background-color", "rgb(220, 252, 231)");
    await expect(status).toHaveCSS("color", "rgb(21, 128, 61)");
  });
});
