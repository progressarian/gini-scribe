import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const shiftDay = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

const tag = newTag();
let ids;
let tomorrowAppt;
let todayAppt;
let laterAppt;
const patients = [];

const plan = async (params) => {
  const lab = await apiAs("lab");
  const res = await lab.get("/api/giniflow/stations/lab/home-plan", { params });
  expect(res.status(), await res.text()).toBe(200);
  const body = await res.json();
  await lab.dispose();
  return body;
};

const mine = (rows) => rows.filter((r) => String(r.name).includes(tag)).map((r) => r.id);

test.describe
  .serial("G163 home collection list: day-before by default, same-day on request, search across dates", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    tomorrowAppt = await extraVisit(ids, "HomeNext", { healthray: false });
    todayAppt = await extraVisit(ids, "HomeSame", { healthray: false });
    laterAppt = await extraVisit(ids, "HomeLater", { healthray: false });
    patients.push(tomorrowAppt.patient, todayAppt.patient, laterAppt.patient);
    const set = (v, day) =>
      query(
        `UPDATE appointments SET home_collection = TRUE, appointment_date = $2::date WHERE id = $1`,
        [v.appointment, day],
      );
    await set(tomorrowAppt, shiftDay(ids.day, 1));
    await set(todayAppt, ids.day);
    await set(laterAppt, shiftDay(ids.day, 6));
  });

  test.afterAll(async () => {
    await query(
      `DELETE FROM appointment_change_log WHERE appointment_id IN
         (SELECT id FROM appointments WHERE patient_id = ANY($1))`,
      [patients],
    );
    await tearDown(ids);
  });

  test("1. by default a day lists only the day-before collections, not same-day appointments", async () => {
    const body = await plan({ date: ids.day });
    expect(mine(body.rows)).toEqual([tomorrowAppt.appointment]);
    const row = body.rows.find((r) => r.id === tomorrowAppt.appointment);
    expect(row.collection_date).toBe(ids.day);
  });

  test("2. the same-day filter adds today's appointments whose sample is still pending", async () => {
    const body = await plan({ date: ids.day, sameDay: true });
    expect(body.sameDay).toBe(true);
    expect(mine(body.rows).sort()).toEqual(
      [tomorrowAppt.appointment, todayAppt.appointment].sort(),
    );
  });

  test("3. a date the patient asked for wins over the day before", async () => {
    const lab = await apiAs("lab");
    const asked = shiftDay(ids.day, 4);
    const res = await lab.put(
      `/api/giniflow/stations/lab/home-plan/${laterAppt.appointment}/collection-date`,
      { data: { date: asked } },
    );
    expect(res.status(), await res.text()).toBe(200);
    await lab.dispose();
    expect(mine((await plan({ date: asked })).rows)).toEqual([laterAppt.appointment]);
    expect(mine((await plan({ date: shiftDay(ids.day, 5) })).rows)).toEqual([]);
  });

  test("4. searching by name, UHID or phone finds upcoming collections on any date", async () => {
    const fileNo = (await query(`SELECT file_no FROM patients WHERE id = $1`, [laterAppt.patient]))
      .rows[0].file_no;
    const byFile = await plan({ date: ids.day, q: fileNo, allDates: true });
    expect(byFile.searching).toBe(true);
    expect(byFile.rows.map((r) => r.id)).toEqual([laterAppt.appointment]);
    expect(byFile.rows[0].collection_date).toBe(shiftDay(ids.day, 4));

    await query(`UPDATE patients SET phone = $2 WHERE id = $1`, [
      tomorrowAppt.patient,
      "9876500163",
    ]);
    const byPhone = await plan({ date: shiftDay(ids.day, 3), q: "9876500163", allDates: true });
    expect(byPhone.rows.map((r) => r.id)).toEqual([tomorrowAppt.appointment]);
    expect(byPhone.rows[0].collection_date).toBe(ids.day);

    const byName = await plan({ date: ids.day, q: `HomeSame ${tag}`, allDates: true });
    expect(byName.rows.map((r) => r.id)).toEqual([todayAppt.appointment]);
    expect(byName.rows[0].collection_date).toBe(shiftDay(ids.day, -1));

    const dayScoped = await plan({ date: ids.day, q: fileNo });
    expect(dayScoped.searching).toBe(false);
    expect(dayScoped.rows).toEqual([]);
  });

  test("5. on screen: the filter switch and an all-dates search show the collection date", async ({
    page,
  }) => {
    await loginAs(page, "lab");
    await gotoReady(
      page,
      "/giniflow/station/lab/collection?view=home",
      () => page.getByRole("region", { name: "Home collections" }),
      { timeout: 30000 },
    );
    const sameDay = page.getByRole("switch", { name: "Include same-day pending" });
    await expect(page.getByText(`P4 HomeNext ${tag}`)).toBeVisible();
    await expect(page.getByText(`P4 HomeSame ${tag}`)).toHaveCount(0);
    await sameDay.click();
    await expect(sameDay).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText(`P4 HomeSame ${tag}`)).toBeVisible();

    await page.getByLabel(/Search home collections/).fill(`HomeLater ${tag}`);
    const row = page.getByRole("listitem").filter({ hasText: `P4 HomeLater ${tag}` });
    await expect(row).toBeVisible();
    await expect(row.locator(".hp-collect-on")).toContainText(/^Collect \w{3}, \d{1,2} \w{3}/);
    await expect(sameDay).toBeDisabled();
  });
});
