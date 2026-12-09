import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const istDay = async (offset) =>
  (await one(`SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + $1::int)::text AS d`, [offset]))
    .d;

const nonSunday = async (offset) => {
  const d = await istDay(offset);
  return new Date(`${d}T00:00:00Z`).getUTCDay() === 0 ? istDay(offset + 1) : d;
};

const load = async (api, from, to, patientId) => {
  const params = new URLSearchParams({ from, to, ...(patientId ? { patientId } : {}) });
  return api.get(`/api/giniflow/follow-up-load?${params}`);
};

const countOn = async (api, day, patientId) =>
  (await (await load(api, day, day, patientId)).json()).days[day] || 0;

test.describe("G25 the GHM preferred date uses the follow-ups-per-date calendar", () => {
  const patients = [];
  let saved;
  let followUp;
  let dueDay;
  let movedDay;

  test.beforeAll(async () => {
    saved = await one(
      `SELECT allowed_per_day, max_per_day FROM giniflow_follow_up_limits WHERE id = 1`,
    );
    dueDay = await nonSunday(200);
    movedDay = await nonSunday(207);
    const p = await buildPatient();
    patients.push(p);
    followUp = await one(
      `INSERT INTO appointments
         (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, status,
          follow_up_date, visit_type)
       VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
               (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 10, 'completed', $5, 'Follow-Up')
       RETURNING id, patient_id`,
      [p.id, p.file_no, p.name, p.phone, dueDay],
    );
  });

  test.afterAll(async () => {
    await (
      await apiAs("admin")
    ).put("/api/giniflow/follow-up-limits", {
      data: {
        allowedPerDay: saved?.allowed_per_day ?? null,
        maxPerDay: saved?.max_per_day ?? null,
      },
    });
    const ids = patients.map((p) => p.id);
    await query(
      `DELETE FROM appointment_change_log WHERE appointment_id IN
         (SELECT id FROM appointments WHERE patient_id = ANY($1::int[]))`,
      [ids],
    );
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  });

  test("1. every role that opens /ghm can read the follow-up counts", async () => {
    const from = await istDay(0);
    const to = await istDay(30);
    for (const role of ["admin", "reception", "obt_one"]) {
      const res = await load(await apiAs(role), from, to);
      expect(res.status(), role).toBe(200);
      const body = await res.json();
      expect(body).toHaveProperty("days");
      expect(body).toHaveProperty("limits");
    }
  });

  test("2. a follow-up moved with Preferred Date is counted on its new day", async () => {
    const admin = await apiAs("admin");
    const dueBefore = await countOn(admin, dueDay);
    const movedBefore = await countOn(admin, movedDay);
    const res = await admin.patch(`/api/ghm-appointments/${followUp.id}`, {
      data: { preferred_date: movedDay },
    });
    expect(res.status()).toBe(200);
    expect(await countOn(admin, dueDay)).toBe(dueBefore - 1);
    expect(await countOn(admin, movedDay)).toBe(movedBefore + 1);
  });

  test("3. the patient being edited is left out of the count", async () => {
    const admin = await apiAs("admin");
    const all = await countOn(admin, movedDay);
    expect(await countOn(admin, movedDay, followUp.patient_id)).toBe(all - 1);
  });

  test("4. a bad patient id is refused", async () => {
    const admin = await apiAs("admin");
    const day = await istDay(1);
    expect((await load(admin, day, day, "abc")).status()).toBe(400);
  });

  test("5. the cell opens the calendar, warns past the allowed number and saves", async ({
    page,
  }) => {
    const p = await buildPatient();
    patients.push(p);
    const today = await one(
      `INSERT INTO appointments
         (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
          status, visit_type, booking_status)
       VALUES ($1, $2, $3, $4, 'Dr E2E Banshali', (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
               '12:30 PM to 1 PM', 'scheduled', 'Follow-Up', 'booked')
       RETURNING id`,
      [p.id, p.file_no, p.name, p.phone],
    );
    const admin = await apiAs("admin");
    const target = await nonSunday(3);
    const already = await countOn(admin, target, p.id);
    const limitsSaved = await admin.put("/api/giniflow/follow-up-limits", {
      data: { allowedPerDay: Math.max(already, 1), maxPerDay: null },
    });
    expect(limitsSaved.status()).toBe(200);
    if (already === 0) {
      const other = await buildPatient();
      patients.push(other);
      await query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, appointment_date, status, follow_up_date,
            visit_type)
         VALUES ($1, $2, $3, $4, (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 5, 'completed', $5,
                 'Follow-Up')`,
        [other.id, other.file_no, other.name, other.phone, target],
      );
    }

    await loginAs(page, "obt_one");
    await gotoReady(page, "/ghm", () => page.getByRole("heading", { name: "Daily Patient Sheet" }));
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByPlaceholder(/Search this date/).fill(p.file_no);
    const row = page.locator("tr", { hasText: p.name }).first();
    await expect(row).toBeVisible({ timeout: 15000 });

    await row.getByRole("button", { name: /^Preferred date:/ }).click();
    const calendar = page.getByRole("dialog", { name: "Follow-ups booked per date" });
    await expect(calendar).toBeVisible();
    await expect(calendar).not.toContainText("Couldn't load the follow-up counts");
    await expect(calendar).toContainText("Allowed");

    const [y, m, d] = target.split("-").map(Number);
    const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
      month: "long",
      timeZone: "UTC",
    });
    if (!(await calendar.getByText(`${month} ${y}`).isVisible()))
      await calendar.getByRole("button", { name: "Next month" }).click();
    const cell = calendar.getByRole("button", { name: new RegExp(`^${d} ${month}:`) });
    await expect(cell).toHaveAccessibleName(/over the allowed number/);
    await cell.click();

    await expect(
      page.getByText(/the allowed number is \d+ a day\. You can still book it\./),
    ).toBeVisible();
    await expect
      .poll(
        async () =>
          (
            await one(`SELECT preferred_date::text AS d FROM appointments WHERE id = $1`, [
              today.id,
            ])
          ).d,
      )
      .toBe(target);
  });
});
