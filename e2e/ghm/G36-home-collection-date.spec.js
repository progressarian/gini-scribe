import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const istDay = async (offset) =>
  (await one(`SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + $1::int)::text AS d`, [offset]))
    .d;

const ghmUrl = (id) => `/api/ghm-appointments/${id}/home-collection-date`;

test.describe.serial("G36 the GHM team sets the home collection date the lab works from", () => {
  let patient;
  let booking;
  let due;
  let collectOn;
  let given;

  const ghmRow = async (role = "obt_one") => {
    const api = await apiAs(role);
    const res = await api.get("/api/ghm-appointments", {
      params: { mode: "followup", date: due, q: patient.file_no },
    });
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()).data.find((r) => r.id === booking.id);
  };

  const labRows = async (date) => {
    const api = await apiAs("lab");
    const res = await api.get("/api/giniflow/stations/lab/home-plan", { params: { date } });
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()).rows.filter((r) => r.patient_id === patient.id);
  };

  test.beforeAll(async () => {
    due = await istDay(3);
    if (new Date(`${due}T00:00:00Z`).getUTCDay() === 0) due = await istDay(4);
    collectOn = await istDay(2);
    patient = await buildPatient();
    booking = await one(
      `INSERT INTO appointments
         (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, status,
          follow_up_date, visit_type, home_collection)
       VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
               (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 10, 'completed', $5, 'Follow-Up', TRUE)
       RETURNING id`,
      [patient.id, patient.file_no, patient.name, patient.phone, due],
    );
    given = await istDay(1);
    const visit = await one(
      `INSERT INTO giniflow_visits (patient_id, appointment_id, visit_date, current_status)
       VALUES ($1, $2, (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 10, 'completed') RETURNING id`,
      [patient.id, booking.id],
    );
    await query(
      `INSERT INTO giniflow_care_plans (visit_id, lab_at_gini, lab_test_date)
       VALUES ($1, TRUE, $2::date)`,
      [visit.id, given],
    );
  });

  test.afterAll(async () => {
    await query(`DELETE FROM appointment_change_log WHERE appointment_id = $1`, [booking.id]);
    await query(
      `DELETE FROM giniflow_care_plans WHERE visit_id IN
         (SELECT id FROM giniflow_visits WHERE patient_id = $1)`,
      [patient.id],
    );
    await query(`DELETE FROM giniflow_visits WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM obt_call_assignments WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM appointments WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
  });

  test("1. a date set on GHM reaches the lab's list, with who set it", async () => {
    const api = await apiAs("obt_one");
    const res = await api.put(ghmUrl(booking.id), { data: { date: collectOn } });
    expect(res.status(), await res.text()).toBe(200);
    const row = await ghmRow();
    expect(row.home_collection_date).toBe(collectOn);
    expect(row.given_lab_date).toBe(given);
    expect(row.home_collection_date_by).toBeTruthy();
    const lab = await labRows(collectOn);
    expect(lab.map((r) => r.id)).toEqual([booking.id]);
    expect(lab[0].home_collection_date_by).toBe(row.home_collection_date_by);
  });

  test("2. a date the lab sets shows on GHM", async () => {
    const lab = await apiAs("lab");
    const other = await istDay(1);
    const res = await lab.put(
      `/api/giniflow/stations/lab/home-plan/${booking.id}/collection-date`,
      { data: { date: other } },
    );
    expect(res.status(), await res.text()).toBe(200);
    expect((await ghmRow()).home_collection_date).toBe(other);
  });

  test("3. past dates, other roles and non-home bookings are refused", async () => {
    const api = await apiAs("obt_one");
    const past = await istDay(-1);
    expect((await api.put(ghmUrl(booking.id), { data: { date: past } })).status()).toBe(400);
    const lab = await apiAs("lab");
    expect((await lab.put(ghmUrl(booking.id), { data: { date: collectOn } })).status()).toBe(403);
    await query(`UPDATE appointments SET home_collection = FALSE WHERE id = $1`, [booking.id]);
    expect((await api.put(ghmUrl(booking.id), { data: { date: collectOn } })).status()).toBe(400);
    await query(`UPDATE appointments SET home_collection = TRUE WHERE id = $1`, [booking.id]);
  });

  test("4. the Follow-up in 3 Days tab shows and changes the date", async ({ page }) => {
    await (await apiAs("obt_one")).put(ghmUrl(booking.id), { data: { date: null } });
    await loginAs(page, "obt_one");
    const picker = page.getByRole("button", {
      name: new RegExp(`^Home collection date the patient prefers, ${patient.name}`),
    });
    await gotoReady(page, `/ghm?tab=fu3&date=${due}&q=${patient.file_no}`, () => picker, {
      timeout: 30000,
    });
    const row = page.getByRole("row").filter({ hasText: patient.file_no }).first();
    await expect(row.locator(`.hc-date time[datetime="${given}"]`)).toBeVisible();
    await picker.click();
    const calendar = page.getByRole("dialog", { name: "Home collections booked per date" });
    if (collectOn.slice(0, 7) !== (await istDay(0)).slice(0, 7)) {
      await calendar.getByRole("button", { name: "Next month" }).click();
    }
    await calendar
      .getByRole("button", { name: new RegExp(`^${Number(collectOn.slice(8))} `) })
      .click();
    await expect(page.getByText("Home collection date saved.")).toBeVisible();
    await expect(row.locator(`.hc-date time[datetime="${given}"]`)).toBeVisible();
    await expect(picker).not.toHaveAccessibleName(/not set/);
    await expect(row).toContainText("Set by");
    await row.locator(".hc-date").scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("ghm.png") });
    expect((await labRows(collectOn)).map((r) => r.id)).toEqual([booking.id]);
  });
});
