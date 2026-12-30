import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const doctor = CONSULTANTS.banshali;
const other = CONSULTANTS.beant;
const istDay = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
const weekdayAhead = (from) => {
  for (let i = from; ; i += 1) {
    const d = istDay(i);
    if (new Date(`${d}T00:00:00Z`).getUTCDay() !== 0) return d;
  }
};
const DAY = weekdayAhead(40);
const TEN = "10 AM to 10:30 AM";
const HALF = "10:30 AM to 11 AM";

const template = {
  partialLast: "drop",
  hours: [1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    start: "10:00",
    end: "11:00",
    slotMinutes: 30,
    capNew: 1,
    capFollowup: 1,
    capWalkin: null,
  })),
  breaks: [],
};

let admin;
let reception;
const patients = {};

const book = (api, fileNo, slot = TEN, who = doctor) =>
  api.post("/api/appointments", {
    data: {
      patient_name: `G122 ${fileNo}`,
      file_no: fileNo,
      doctor_name: who.name,
      appointment_date: DAY,
      time_slot: slot,
    },
  });

const slotOf = async (label, who = doctor) => {
  const r = await admin.get(
    `/api/availability/day?doctor=${encodeURIComponent(who.name)}&date=${DAY}`,
  );
  return (await r.json()).slots.find((s) => s.slot_label === label);
};

const cleanUp = async () => {
  await query(`DELETE FROM appointment_reassignments WHERE file_no LIKE 'G122-%'`);
  await query(`DELETE FROM appointments WHERE file_no LIKE 'G122-%' OR patient_name LIKE 'G122 %'`);
  await query(`DELETE FROM patients WHERE file_no LIKE 'G122-%'`);
  await query(
    `DELETE FROM doctor_slot_templates WHERE doctor_id = ANY($1) AND effective_from > '2026-01-01'`,
    [[doctor.id, other.id]],
  );
};

const FULL = { code: "slot_full" };

const expectFull = async (response, type) => {
  expect(response.status()).toBe(409);
  const body = await response.json();
  expect(body).toMatchObject(FULL);
  expect(body.error).toContain(`is full for ${type} patients`);
};

test.describe.serial("G122 patients per slot by type; a full slot takes no more bookings", () => {
  test.beforeAll(async () => {
    await cleanUp();
    admin = await apiAs("admin");
    reception = await apiAs("reception");
    for (const key of ["new1", "new2", "new3", "new4", "new5", "new6", "back1", "back2"]) {
      const row = await one(`INSERT INTO patients (name, file_no) VALUES ($1, $2) RETURNING id`, [
        `G122 ${key}`,
        `G122-${key}`,
      ]);
      patients[key] = row.id;
    }
    for (const key of ["back1", "back2"])
      await query(
        `INSERT INTO appointments (patient_id, patient_name, file_no, doctor_name, appointment_date, status)
         VALUES ($1, $2, $3, $4, $5, 'completed')`,
        [patients[key], `G122 ${key}`, `G122-${key}`, doctor.name, istDay(-30)],
      );
    for (const who of [doctor, other]) {
      const r = await admin.post(`/api/doctors/${who.id}/slot-templates`, {
        data: { effective_from: istDay(), template },
      });
      expect(r.status()).toBe(201);
    }
  });

  test.afterAll(async () => {
    await admin.patch("/api/giniflow/floor-settings/ghm_slots_from_schedule", {
      data: { value: false },
    });
    await cleanUp();
    await admin?.dispose();
    await reception?.dispose();
  });

  test("1. the first new patient fits; a second new patient is refused and nothing is saved", async () => {
    const first = await book(reception, "G122-new1");
    expect(first.ok()).toBe(true);
    await expectFull(await book(reception, "G122-new2"), "new");
    const saved = await one(
      `SELECT count(*)::int AS n FROM appointments WHERE file_no = 'G122-new2'`,
    );
    expect(saved.n).toBe(0);
    const asked = await one(
      `SELECT count(*)::int AS n FROM booking_approvals
        WHERE appointment_id IN (SELECT id FROM appointments WHERE file_no LIKE 'G122-%')`,
    );
    expect(asked.n).toBe(0);
    expect((await slotOf(TEN)).counts.new).toBe(1);
  });

  test("2. a full new-patient limit does not stop a follow-up", async () => {
    const back = await (await book(reception, "G122-back1")).json();
    expect(back.id).toBeTruthy();
    expect((await slotOf(TEN)).counts.followup).toBe(1);
    await expectFull(await book(reception, "G122-back2"), "follow-up");
  });

  test("3. an admin and a reception admin are refused too, on both booking screens", async () => {
    await expectFull(await book(admin, "G122-new3"), "new");
    const desk = await apiAs("reception_admin");
    await expectFull(await book(desk, "G122-new3"), "new");
    await desk.dispose();
    const ghm = await reception.post("/api/ghm-appointments", {
      data: {
        patient_name: "G122 Somebody New",
        phone: "9812200122",
        new_patient: true,
        doctor_name: doctor.name,
        appointment_date: DAY,
        time_slot: TEN,
      },
    });
    await expectFull(ghm, "new");
    const chart = await one(
      `SELECT count(*)::int AS n FROM patients WHERE name = 'G122 Somebody New'`,
    );
    expect(chart.n).toBe(0);
  });

  test("4. a booking cannot be moved into a full slot, and keeps its own slot", async () => {
    const half = await (await book(reception, "G122-new2", HALF)).json();
    await expectFull(
      await reception.put(`/api/appointments/${half.id}`, { data: { time_slot: TEN } }),
      "new",
    );
    await expectFull(
      await reception.patch(`/api/ghm-appointments/${half.id}`, { data: { time_slot: TEN } }),
      "new",
    );
    const kept = await one(`SELECT time_slot FROM appointments WHERE id = $1`, [half.id]);
    expect(kept.time_slot).toBe(HALF);
    const same = await reception.put(`/api/appointments/${half.id}`, {
      data: { time_slot: HALF, notes: "Bring reports" },
    });
    expect(same.ok()).toBe(true);
  });

  test("5. cancelling frees the place; a cancelled booking cannot come back once it is taken", async () => {
    const held = await one(`SELECT id FROM appointments WHERE file_no = 'G122-new2'`);
    await reception.put(`/api/appointments/${held.id}`, { data: { status: "cancelled" } });
    expect((await book(reception, "G122-new4", HALF)).ok()).toBe(true);
    await expectFull(
      await reception.put(`/api/appointments/${held.id}`, { data: { status: "scheduled" } }),
      "new",
    );
  });

  test("6. a HealthRay booking fills the slot like any other", async () => {
    await query(`DELETE FROM appointments WHERE file_no = 'G122-new4'`);
    await query(
      `INSERT INTO appointments (patient_name, file_no, doctor_name, appointment_date, time_slot, status, healthray_id)
       VALUES ('G122 HealthRay', 'G122-hr', $1, $2, '10:40', 'booked', 990000301)`,
      [doctor.name, DAY],
    );
    await expectFull(await book(reception, "G122-new4", HALF), "new");
  });

  test("7. a doctor whose slot is full is not offered for reassignment, and is refused", async () => {
    const r = await (await book(reception, "G122-back2", TEN, other)).json();
    const offered = await (
      await admin.get(
        `/api/availability/doctors-for-slot?date=${DAY}&slot=${encodeURIComponent(TEN)}&exclude=${other.id}&appointment=${r.id}`,
      )
    ).json();
    expect(offered.some((d) => d.doctor_id === doctor.id)).toBe(false);
    const moved = await admin.put(`/api/appointments/${r.id}/reassign`, {
      data: { to_doctor_id: doctor.id, to_doctor_name: doctor.name, trigger: "manual" },
    });
    expect(moved.status()).toBe(409);
    expect(await moved.json()).toMatchObject({ error: "target_full" });
    const now = await one(`SELECT doctor_name FROM appointments WHERE id = $1`, [r.id]);
    expect(now.doctor_name).toBe(other.name);
  });

  test("8. planning a past patient's next visit from the sheet cannot fill a full slot", async () => {
    await query(`DELETE FROM appointments WHERE file_no = 'G122-back2' AND appointment_date = $1`, [
      DAY,
    ]);
    const past = await one(
      `SELECT id FROM appointments WHERE file_no = 'G122-back2' AND status = 'completed'`,
    );
    const dated = await reception.patch(`/api/ghm-appointments/${past.id}`, {
      data: { preferred_date: DAY },
    });
    expect(dated.ok()).toBe(true);
    await expectFull(
      await reception.patch(`/api/ghm-appointments/${past.id}`, {
        data: { preferred_time_slot: TEN },
      }),
      "follow-up",
    );
    const ahead = `SELECT time_slot FROM appointments WHERE file_no = 'G122-back2' AND appointment_date = $1`;
    expect((await query(ahead, [DAY])).rows).toEqual([]);
    const open = await reception.patch(`/api/ghm-appointments/${past.id}`, {
      data: { preferred_time_slot: HALF },
    });
    expect(open.ok()).toBe(true);
    expect((await query(ahead, [DAY])).rows).toEqual([{ time_slot: HALF }]);
    const again = await reception.patch(`/api/ghm-appointments/${past.id}`, {
      data: { call_notes: "Confirmed", preferred_time_slot: HALF },
    });
    expect(again.ok()).toBe(true);
  });

  test("8b. with no preferred date, the follow-up date decides whether the slot is full", async () => {
    const person = await one(
      `INSERT INTO patients (name, file_no) VALUES ('G122 due', 'G122-due') RETURNING id`,
    );
    const past = await one(
      `INSERT INTO appointments (patient_id, patient_name, file_no, doctor_name, appointment_date, status)
       VALUES ($1, 'G122 due', 'G122-due', $2, $3, 'completed') RETURNING id`,
      [person.id, doctor.name, istDay(-30)],
    );
    const pick = (slot) =>
      reception.patch(`/api/ghm-appointments/${past.id}`, { data: { preferred_time_slot: slot } });
    expect((await pick(TEN)).ok()).toBe(true);
    await query(`UPDATE appointments SET own_follow_up_date = $2 WHERE id = $1`, [past.id, DAY]);
    const call = await reception.patch(`/api/ghm-appointments/${past.id}`, {
      data: { call_status: "called" },
    });
    expect(call.ok()).toBe(true);
    await expectFull(await pick(TEN), "follow-up");
    const dated = await reception.patch(`/api/ghm-appointments/${past.id}`, {
      data: { preferred_date: DAY },
    });
    await expectFull(dated, "follow-up");
  });

  test("9. the request routes are gone", async () => {
    for (const path of ["/api/booking-approvals", "/api/booking-approvals/count"])
      expect((await admin.get(path)).status()).toBe(404);
    expect((await admin.post("/api/booking-approvals/1/approve")).status()).toBe(404);
    const waiting = await (await admin.get("/api/approvals/waiting")).json();
    expect(waiting).not.toHaveProperty("bookingApprovals");
  });

  test("10. Desk requests has no Booking limits tab", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/desk-requests?tab=bookings", () =>
      page.getByRole("heading", { name: "Desk requests" }),
    );
    await expect(page.getByRole("tab", { name: /Billing requests/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Booking limits/ })).toHaveCount(0);
  });

  test("11. the slot list marks a slot Full for the chosen patient's type only", async () => {
    const day = async (who, extra) =>
      (
        await (
          await reception.get(
            `/api/availability/day?doctor=${encodeURIComponent(who.name)}&date=${DAY}${extra}`,
          )
        ).json()
      ).slots.find((s) => s.slot_label === TEN);
    const back = await day(doctor, "&file_no=G122-back2");
    expect(back).toMatchObject({
      patient_type: "followup",
      available: false,
      blocked_by: "full",
      over_limit: { patient_type: "followup", limit: 1, count: 1 },
    });
    expect((await day(doctor, "&file_no=G122-nobody")).available).toBe(false);
    expect(await day(doctor, "&walkin=1")).toMatchObject({
      patient_type: "walkin",
      available: true,
      over_limit: null,
    });
    const own = await one(
      `SELECT id FROM appointments WHERE file_no = 'G122-back1' AND appointment_date = $1`,
      [DAY],
    );
    expect(await day(doctor, `&file_no=G122-back1&exclude=${own.id}`)).toMatchObject({
      available: true,
      over_limit: null,
    });
  });

  test("12. a full slot cannot be picked at the desk", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/find", () => page.getByPlaceholder(/Search by name/));
    await page.getByPlaceholder(/Search by name/).fill("G122-new2");
    await page.getByRole("button", { name: /G122 new2/ }).click();
    await page.getByRole("button", { name: /Book Appointment/ }).click();
    await page
      .locator("select")
      .filter({ has: page.locator("option", { hasText: "Select Doctor *" }) })
      .selectOption(doctor.short_name);
    const visitDay = page.getByPlaceholder(/date|DD\/MMM\/YYYY/i).first();
    await visitDay.fill(DAY);
    await visitDay.press("Enter");
    const option = page.locator("option", { hasText: TEN });
    await expect(option).toContainText("Full (New 1/1)");
    await expect(option).toBeDisabled();
  });

  test("13. with the setting on, GHM's Time Slot lists the consultant's own slots", async ({
    page,
  }) => {
    const off = await (await reception.get("/api/ghm-appointments/display-settings")).json();
    expect(off).toEqual({ slots_from_schedule: false });
    const days = await (
      await reception.get(
        `/api/availability/days?pairs=${encodeURIComponent(`${doctor.name}|${DAY},Nobody|${DAY}`)}`,
      )
    ).json();
    expect(days[`${doctor.name}|${DAY}`].map((s) => s.slot_label)).toEqual([TEN, HALF]);
    expect(days[`Nobody|${DAY}`]).toBeNull();

    await query(`DELETE FROM appointments WHERE file_no = 'G122-hr'`);
    await book(reception, "G122-ghm", HALF);
    const r = await admin.patch("/api/giniflow/floor-settings/ghm_slots_from_schedule", {
      data: { value: true },
    });
    expect(r.ok()).toBe(true);
    expect(await (await reception.get("/api/ghm-appointments/display-settings")).json()).toEqual({
      slots_from_schedule: true,
    });

    await loginAs(page, "reception");
    await gotoReady(page, `/ghm?tab=by_date&date=${DAY}`, () =>
      page.getByRole("row").filter({ hasText: "G122 G122-ghm" }),
    );
    const row = page.getByRole("row").filter({ hasText: "G122 G122-ghm" });
    await row.getByRole("button", { name: "Preferred time" }).click();
    const list = page.getByRole("listbox");
    const full = list.getByRole("option", { name: new RegExp(`^${TEN}`) });
    await expect(full).toContainText("Full (New 1/1)");
    await expect(full).toBeDisabled();
    await expect(list.getByRole("option", { name: new RegExp(`^${HALF}`) })).toBeVisible();
    await expect(list.getByRole("option", { name: /^8 AM to 9 AM/ })).toHaveCount(0);
    if (process.env.DM_SHOTS)
      await page.screenshot({ path: `${process.env.DM_SHOTS}/ghm-slots.png` });
  });
  test("13b. a past walk-in planning the next visit is checked as a follow-up", async ({
    page,
  }) => {
    const person = await one(
      `INSERT INTO patients (name, file_no) VALUES ('G122 walked', 'G122-walked') RETURNING id`,
    );
    await query(`DELETE FROM appointments WHERE file_no = 'G122-back2' AND appointment_date = $1`, [
      DAY,
    ]);
    await query(
      `INSERT INTO appointments (patient_id, patient_name, file_no, doctor_name, appointment_date,
                                 status, is_walkin, preferred_date, preferred_doctor)
       VALUES ($1, 'G122 walked', 'G122-walked', $2, $3, 'completed', TRUE, $4, $5)`,
      [person.id, doctor.name, istDay(-30), DAY, doctor.name],
    );
    await loginAs(page, "reception");
    const row = page.getByRole("row").filter({ hasText: "G122 walked" });
    await gotoReady(page, `/ghm?tab=by_date&date=${DAY}`, () => row);
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/api/availability/day?*", async (route) => {
      await held;
      await route.continue();
    });
    await row.getByRole("button", { name: "Preferred time" }).click();
    const list = page.getByRole("listbox");
    const ten = list.getByRole("option", { name: new RegExp(`^${TEN}`) });
    const half = list.getByRole("option", { name: new RegExp(`^${HALF}`) });
    await expect(half).toBeDisabled();
    release();
    await expect(half).toBeEnabled();
    await expect(ten).toContainText("Full (Follow-up 1/1)");
    await expect(ten).toBeDisabled();
    if (process.env.DM_SHOTS)
      await page.screenshot({ path: `${process.env.DM_SHOTS}/ghm-walked.png` });
    await half.click();
    await expect
      .poll(
        async () =>
          (
            await query(
              `SELECT time_slot FROM appointments WHERE file_no = 'G122-walked' AND appointment_date = $1`,
              [DAY],
            )
          ).rows,
      )
      .toEqual([{ time_slot: HALF }]);
  });
  test("14. GHM's Consultant slots panel shows a consultant's day with counts and limits", async ({
    page,
  }) => {
    await loginAs(page, "obt_one");
    await gotoReady(page, `/ghm?tab=by_date&date=${DAY}`, () =>
      page.getByRole("button", { name: /Consultant slots/ }),
    );
    await page.getByRole("button", { name: /Consultant slots/ }).click();
    const panel = page.getByRole("dialog", { name: "Consultant slots" });
    await expect(panel).toContainText("Choose a consultant to see their slots");
    await panel.getByLabel("Search consultant").fill("zzz-nobody");
    await expect(panel).toContainText('No consultant matches "zzz-nobody"');
    await panel.getByLabel("Search consultant").fill(doctor.name.toLowerCase());
    await expect(panel.getByRole("combobox")).toHaveValue(doctor.name);
    await expect(panel.getByLabel("Date")).toHaveValue(DAY);
    const table = panel.getByRole("table");
    await expect(table.getByRole("row")).toHaveCount(3);
    const ten = table.getByRole("row", { name: new RegExp(`^${TEN}`) });
    await expect(ten).toContainText(/New \d+\/1 full/);
    await expect(ten).toContainText(/Follow-up \d+\/1/);
    await expect(panel.getByRole("status")).toContainText("of 2 slots open");
    if (process.env.DM_SHOTS)
      await page.screenshot({ path: `${process.env.DM_SHOTS}/ghm-panel.png` });
    await panel.getByRole("button", { name: "Next day" }).click();
    await expect(panel.getByLabel("Date")).not.toHaveValue(DAY);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });
});
