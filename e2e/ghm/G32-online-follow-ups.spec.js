import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { gotoReady } from "../helpers/browser.mjs";

const DOCTOR = "Dr E2E Banshali";

const istDay = async (offset) =>
  (await one(`SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + $1::int)::text AS d`, [offset]))
    .d;

const nonSunday = async (offset) => {
  const d = await istDay(offset);
  return new Date(`${d}T00:00:00Z`).getUTCDay() === 0 ? istDay(offset + 1) : d;
};

const load = async (api, day, mode) => {
  const params = new URLSearchParams({ from: day, to: day, ...(mode ? { mode } : {}) });
  return (await api.get(`/api/giniflow/follow-up-load?${params}`)).json();
};

const countOn = async (api, day, mode) => (await load(api, day, mode)).days[day] || 0;

const setLimits = (api, online) =>
  api.put("/api/giniflow/follow-up-limits", {
    data: { allowedPerDay: null, maxPerDay: null, online },
  });

test.describe.serial("G32 online appointments have their own follow-up limits and no slot", () => {
  const patients = [];
  let dueDay;

  const pastVisit = async (mode, followUpDate) => {
    const p = await buildPatient();
    patients.push(p);
    return one(
      `INSERT INTO appointments
         (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, status,
          follow_up_date, visit_type, appointment_type)
       VALUES ($1, $2, $3, $4, $5, (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 10, 'completed',
               $6, 'Follow-Up', $7)
       RETURNING id, patient_id, patient_name, file_no`,
      [p.id, p.file_no, p.name, p.phone, DOCTOR, followUpDate, mode],
    );
  };

  test.beforeAll(async () => {
    dueDay = await nonSunday(220);
    await setLimits(await apiAs("admin"), { allowedPerDay: null, maxPerDay: 10 });
  });

  test.afterAll(async () => {
    await setLimits(await apiAs("admin"), { allowedPerDay: null, maxPerDay: 10 });
    const ids = patients.map((p) => p.id);
    await query(
      `DELETE FROM appointment_change_log WHERE appointment_id IN
         (SELECT id FROM appointments WHERE patient_id = ANY($1::int[]))`,
      [ids],
    );
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  });

  test("1. online limits default to a max of 10 and come back with the online load", async () => {
    const admin = await apiAs("admin");
    const read = await (await admin.get("/api/giniflow/follow-up-limits")).json();
    expect(read.onlineLimits).toEqual({ allowedPerDay: null, maxPerDay: 10 });
    const online = await load(admin, dueDay, "online");
    expect(online.mode).toBe("online");
    expect(online.limits).toEqual({ allowedPerDay: null, maxPerDay: 10 });
  });

  test("2. online and physical follow-ups are counted separately", async () => {
    const admin = await apiAs("admin");
    const onlineBefore = await countOn(admin, dueDay, "online");
    const physicalBefore = await countOn(admin, dueDay);
    await pastVisit("Online", dueDay);
    expect(await countOn(admin, dueDay, "online")).toBe(onlineBefore + 1);
    expect(await countOn(admin, dueDay)).toBe(physicalBefore);
    await pastVisit("Physical", dueDay);
    expect(await countOn(admin, dueDay, "online")).toBe(onlineBefore + 1);
    expect(await countOn(admin, dueDay)).toBe(physicalBefore + 1);
  });

  test("3. picking a preferred date books an online row without a time slot", async () => {
    const admin = await apiAs("admin");
    const visit = await pastVisit("Online", null);
    const day = await nonSunday(230);
    const res = await admin.patch(`/api/ghm-appointments/${visit.id}`, {
      data: { preferred_date: day },
    });
    expect(res.status()).toBe(200);
    const row = await one(
      `SELECT booking_status, preferred_date::text AS d, preferred_time_slot FROM appointments WHERE id = $1`,
      [visit.id],
    );
    expect(row).toEqual({ booking_status: "booked", d: day, preferred_time_slot: null });
  });

  test("4. a date full for online visits is refused", async () => {
    const admin = await apiAs("admin");
    const day = await nonSunday(240);
    await pastVisit("Online", day);
    const booked = await countOn(admin, day, "online");
    await setLimits(admin, { allowedPerDay: null, maxPerDay: booked });
    const visit = await pastVisit("Online", null);
    const res = await admin.patch(`/api/ghm-appointments/${visit.id}`, {
      data: { preferred_date: day },
    });
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toMatch(/full for online visits/);
    const physical = await pastVisit("Physical", null);
    const ok = await admin.patch(`/api/ghm-appointments/${physical.id}`, {
      data: { preferred_date: day },
    });
    expect(ok.status()).toBe(200);
    await setLimits(admin, { allowedPerDay: null, maxPerDay: 10 });
  });

  test("5. an online appointment is created without a time slot", async () => {
    const admin = await apiAs("admin");
    const p = await buildPatient();
    patients.push(p);
    const day = await nonSunday(5);
    const res = await admin.post("/api/ghm-appointments", {
      data: {
        patient_id: p.id,
        patient_name: p.name,
        file_no: p.file_no,
        phone: p.phone,
        doctor_name: DOCTOR,
        appointment_date: day,
        appointment_type: "Online",
      },
    });
    expect(res.status(), await res.text()).toBeLessThan(300);
    const physical = await admin.post("/api/ghm-appointments", {
      data: {
        patient_id: p.id,
        patient_name: p.name,
        file_no: p.file_no,
        phone: p.phone,
        doctor_name: DOCTOR,
        appointment_date: await nonSunday(6),
        appointment_type: "Physical",
      },
    });
    expect(physical.status()).toBe(400);
  });

  test("6. the GHM row shows the online calendar and no time slot", async ({ page }) => {
    const p = await buildPatient();
    patients.push(p);
    await query(
      `INSERT INTO appointments
         (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
          status, visit_type, booking_status, appointment_type)
       VALUES ($1, $2, $3, $4, $5, (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
               '12:30 PM to 1 PM', 'scheduled', 'Follow-Up', 'booked', 'Online')`,
      [p.id, p.file_no, p.name, p.phone, DOCTOR],
    );

    await loginAs(page, "obt_one");
    await gotoReady(page, "/ghm", () => page.getByRole("heading", { name: "Daily Patient Sheet" }));
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByPlaceholder(/Search this date/).fill(p.file_no);
    const row = page.locator("tr", { hasText: p.name }).first();
    await expect(row).toBeVisible({ timeout: 15000 });

    await expect(row).toContainText("Not needed — online");
    await row.getByRole("button", { name: /^Preferred date:.*online follow-ups/ }).click();
    const calendar = page.getByRole("dialog", { name: "Online follow-ups booked per date" });
    await expect(calendar).toBeVisible();
    await expect(calendar).toContainText("Max 10/day");
  });
});
