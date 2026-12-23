import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, countRows, unique } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";
import { patientApi } from "../helpers/patientApi.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const doctor = CONSULTANTS.rahul;
const other = CONSULTANTS.banshali;
const tag = unique("G181");
const NINE = "9 AM to 10 AM";
const TEN = "10 AM to 11 AM";
const ELEVEN = "11 AM to 12 PM";
const SLOTS = [NINE, TEN, ELEVEN];

const istDay = (offset = 0) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const FROM = istDay(8);
const TO = istDay(37);
const WINDOW = Array.from({ length: 30 }, (_, i) => istDay(8 + i));
const daysOn = (weekday) => WINDOW.filter((d) => weekdayOf(d) === weekday);
const [MONDAY, MONDAY_2, MONDAY_3] = daysOn(1);
const [TUESDAY] = daysOn(2);
const WEDNESDAYS = daysOn(3);
const THURSDAYS = daysOn(4);
const FRIDAYS = daysOn(5);
const [SATURDAY] = daysOn(6);
const [SUNDAY, SUNDAY_2] = daysOn(0);
const LEAVE_DAY = WEDNESDAYS[0];
const HOLIDAY = THURSDAYS[0];

// Mon–Fri each hourly slot has one app place; Tuesday 10 AM has two. Saturday is
// a working day with no app number, Sunday has one but is closed unless opened.
const template = {
  partialLast: "drop",
  hours: [
    ...[1, 2, 3, 4, 5].map((weekday) => ({
      weekday,
      start: "09:00",
      end: "12:00",
      slotMinutes: 60,
      capNew: 1,
      capApp: 1,
    })),
    { weekday: 6, start: "09:00", end: "12:00", slotMinutes: 60 },
    { weekday: 0, start: "09:00", end: "11:00", slotMinutes: 60, capApp: 1 },
  ],
  breaks: [],
  slotCaps: [{ weekday: 2, start: "10:00", capApp: 2, capNew: 1 }],
};

let admin;
let reception;
const contexts = [];

const person = async (label) =>
  buildPatient({
    name: `${label} ${tag}`,
    file_no: unique("G181F"),
    phone: `7${String(Math.random()).slice(2, 11)}`,
  });

const visit = (patient, { day, status, doctorName = doctor.name, followUp = null }) =>
  query(
    `INSERT INTO appointments (patient_id, patient_name, file_no, doctor_name, appointment_date,
                               time_slot, visit_type, status, follow_up_date)
     VALUES ($1, $2, $3, $4, $5, $6, 'Follow-Up', $7, $8)`,
    [patient.id, patient.name, patient.file_no, doctorName, day, TEN, status, followUp],
  );

const appFor = async (patient) => {
  const app = await patientApi(patient);
  contexts.push(app);
  return app;
};

// A patient who did not turn up ten days ago, with an app session.
const missed = async (label, doctorName = doctor.name) => {
  const patient = await person(label);
  await visit(patient, { day: istDay(-10), status: "no_show", doctorName });
  return { patient, app: await appFor(patient) };
};

const summary = async ({ patient, app }) =>
  (await app.get(`/api/patient/app/self-booking/${patient.id}`)).json();
const days = async ({ patient, app }, doctorId = doctor.id) =>
  (await app.get(`/api/patient/app/self-booking/${patient.id}/days?doctor_id=${doctorId}`)).json();
const slots = async ({ patient, app }, date) =>
  (
    await app.get(
      `/api/patient/app/self-booking/${patient.id}/slots?doctor_id=${doctor.id}&date=${date}`,
    )
  ).json();
const book = ({ patient, app }, date, slot, doctorId = doctor.id) =>
  app.post(`/api/patient/app/self-booking/${patient.id}`, {
    data: { doctor_id: doctorId, date, time_slot: slot },
  });
const placesLeft = async (who, date, slot) =>
  (await slots(who, date)).slots.find((s) => s.time_slot === slot)?.places_left;

const appRowsOn = (date, slot) =>
  countRows(
    "appointments",
    `doctor_name = $1 AND appointment_date = $2 AND time_slot = $3 AND booking_source = 'App-Self'
     AND status NOT IN ('cancelled', 'no_show')`,
    [doctor.name, date, slot],
  );

const cleanUp = async () => {
  await query(`DELETE FROM patient_notifications WHERE patient_id IN
                 (SELECT id FROM patients WHERE file_no LIKE 'G181F%')`);
  await query(`DELETE FROM appointments WHERE file_no LIKE 'G181F%'`);
  await query(`DELETE FROM patients WHERE file_no LIKE 'G181F%'`);
  await query(`DELETE FROM doctor_unavailability WHERE doctor_id = $1 AND reason = 'G181'`, [
    doctor.id,
  ]);
  await query(`DELETE FROM clinic_holidays WHERE remarks = 'G181'`);
  await query(`DELETE FROM doctor_open_sundays WHERE doctor_id = $1`, [doctor.id]);
  await query(`DELETE FROM doctor_slot_date_caps WHERE doctor_id = $1`, [doctor.id]);
  await query(
    `DELETE FROM doctor_slot_templates WHERE doctor_id = ANY($1::int[]) AND effective_from > '2026-01-01'`,
    [[doctor.id, other.id]],
  );
};

test.describe.serial("G181 a patient who missed a visit books it again in the app", () => {
  test.beforeAll(async () => {
    await cleanUp();
    admin = await apiAs("admin");
    reception = await apiAs("reception");
    const saved = await admin.post(`/api/doctors/${doctor.id}/slot-templates`, {
      data: { effective_from: istDay(), template },
    });
    expect(saved.status(), await saved.text()).toBe(201);
    // The other doctor works the same hours but has no app places at all.
    const plain = await admin.post(`/api/doctors/${other.id}/slot-templates`, {
      data: {
        effective_from: istDay(),
        template: {
          partialLast: "drop",
          hours: [{ weekday: 1, start: "09:00", end: "12:00", slotMinutes: 60, capNew: 2 }],
          breaks: [],
          slotCaps: [],
        },
      },
    });
    expect(plain.status(), await plain.text()).toBe(201);
    await query(
      `INSERT INTO doctor_unavailability (doctor_id, type, start_date, end_date, reason, status)
       VALUES ($1, 'leave', $2, $2, 'G181', 'active')`,
      [doctor.id, LEAVE_DAY],
    );
    await query(`INSERT INTO clinic_holidays (holiday_date, remarks) VALUES ($1, 'G181')`, [
      HOLIDAY,
    ]);
  });

  test.afterAll(async () => {
    await cleanUp();
    await Promise.all(contexts.map((c) => c.dispose()));
    await admin?.dispose();
    await reception?.dispose();
  });

  test("1. the app number is saved with the schedule and shown on the slot", async () => {
    const versions = await (await admin.get(`/api/doctors/${doctor.id}/slot-templates`)).json();
    const live = (versions.versions || versions).find((v) => v.status === "active");
    expect(live.hours.find((h) => h.weekday === 1).capApp).toBe(1);
    expect(live.hours.find((h) => h.weekday === 6).capApp ?? null).toBeNull();
    expect(live.slotCaps[0]).toMatchObject({ weekday: 2, start: "10:00", capApp: 2 });
    const day = await (
      await admin.get(`/api/doctors/${doctor.id}/availability?date=${TUESDAY}`)
    ).json();
    expect(day.slots.find((s) => s.slot_label === TEN).caps).toMatchObject({ app: 2, new: 1 });
    expect(day.slots.find((s) => s.slot_label === NINE).caps).toMatchObject({ app: 1 });
  });

  test("2. only a patient who missed a visit, with nothing booked ahead, may book", async () => {
    const noShow = await missed("No show");
    expect(await summary(noShow)).toMatchObject({
      eligible: true,
      reason: "missed_visit",
      missed_date: istDay(-10),
      window: { from: FROM, to: TO },
      default_doctor_id: doctor.id,
    });

    const neverCame = await person("Never came");
    await visit(neverCame, { day: istDay(-3), status: "scheduled" });
    expect(await summary({ patient: neverCame, app: await appFor(neverCame) })).toMatchObject({
      eligible: true,
      reason: "missed_visit",
    });

    const overdue = await person("Follow-up overdue");
    await visit(overdue, { day: istDay(-60), status: "seen", followUp: istDay(-20) });
    expect(await summary({ patient: overdue, app: await appFor(overdue) })).toMatchObject({
      eligible: true,
      reason: "follow_up_overdue",
    });

    const onTrack = await person("On track");
    await visit(onTrack, { day: istDay(-5), status: "seen", followUp: istDay(60) });
    expect(await summary({ patient: onTrack, app: await appFor(onTrack) })).toMatchObject({
      eligible: false,
      reason: "not_missed",
      doctors: [],
    });

    const rebooked = await person("Already rebooked");
    await visit(rebooked, { day: istDay(-10), status: "no_show" });
    await visit(rebooked, { day: istDay(12), status: "scheduled" });
    const rebookedApp = await appFor(rebooked);
    expect(await summary({ patient: rebooked, app: rebookedApp })).toMatchObject({
      eligible: false,
      reason: "has_upcoming",
    });
    const refused = await book({ patient: rebooked, app: rebookedApp }, MONDAY, NINE);
    expect(refused.status()).toBe(409);
    expect((await refused.json()).code).toBe("already_booked");

    const fresh = await person("New to the hospital");
    expect(await summary({ patient: fresh, app: await appFor(fresh) })).toMatchObject({
      eligible: false,
      reason: "no_visits",
    });
    const notOpen = await book({ patient: onTrack, app: await appFor(onTrack) }, MONDAY, NINE);
    expect(notOpen.status()).toBe(409);
    expect((await notOpen.json()).code).toBe("not_eligible");
  });

  test("3. only doctors with app places are listed; the last doctor is preselected", async () => {
    const who = await missed("Picks a doctor");
    const s = await summary(who);
    expect(s.doctors.map((d) => d.id)).toEqual([doctor.id]);
    expect(s.doctors[0]).toMatchObject({ name: doctor.name, first_date: expect.any(String) });

    // Last seen by a doctor who has no app places: nothing is preselected.
    const elsewhere = await missed("Saw the other doctor", other.name);
    const e = await summary(elsewhere);
    expect(e.doctors.map((d) => d.id)).toEqual([doctor.id]);
    expect(e.default_doctor_id).toBeNull();
    const closed = await elsewhere.app.get(
      `/api/patient/app/self-booking/${elsewhere.patient.id}/days?doctor_id=${other.id}`,
    );
    expect(closed.status()).toBe(404);
  });

  test("4. dates skip the next 7 days, weekends, leave and holidays", async () => {
    const who = await missed("Looks at dates");
    const list = (await days(who)).days.map((d) => d.date);
    expect(list.length).toBeGreaterThan(10);
    for (const date of list) {
      expect(date >= FROM && date <= TO, date).toBe(true);
      expect([1, 2, 3, 4, 5], date).toContain(weekdayOf(date));
    }
    expect(list).toContain(MONDAY);
    expect(list).not.toContain(SATURDAY);
    expect(list).not.toContain(SUNDAY);
    expect(list).not.toContain(LEAVE_DAY);
    expect(list).not.toContain(HOLIDAY);

    for (const [date, status] of [
      [istDay(3), 400],
      [istDay(7), 400],
      [istDay(38), 400],
    ]) {
      const res = await book(who, date, NINE);
      expect(res.status(), date).toBe(status);
      expect((await res.json()).code).toBe("date_out_of_window");
    }
    for (const date of [SATURDAY, SUNDAY, LEAVE_DAY, HOLIDAY]) {
      const res = await book(who, date, NINE);
      expect(res.status(), date).toBe(409);
      expect((await res.json()).code).toBe("slot_taken");
    }
    expect(await countRows("appointments", "patient_id = $1", [who.patient.id])).toBe(1);
  });

  test("5. a Sunday is offered only once that Sunday is opened", async () => {
    const who = await missed("Wants a Sunday");
    const opened = await admin.post(`/api/doctors/${doctor.id}/open-sundays`, {
      data: { date: SUNDAY_2 },
    });
    expect(opened.status(), await opened.text()).toBe(200);
    const list = (await days(who)).days.map((d) => d.date);
    expect(list).toContain(SUNDAY_2);
    expect(list).not.toContain(SUNDAY);
    expect((await slots(who, SUNDAY_2)).slots.map((s) => s.time_slot)).toEqual([NINE, TEN]);
  });

  test("6. a booking is confirmed at once and the patient is told", async () => {
    const who = await missed("Books Monday");
    expect((await slots(who, MONDAY)).slots).toEqual(
      SLOTS.map((time_slot) => expect.objectContaining({ time_slot, places_left: 1 })),
    );
    const res = await book(who, MONDAY, NINE);
    expect(res.status(), await res.text()).toBe(201);
    const { appointment } = await res.json();
    expect(appointment).toMatchObject({
      date: MONDAY,
      time_slot: NINE,
      doctor_id: doctor.id,
      doctor_name: doctor.name,
    });
    expect(
      await one(
        `SELECT patient_id, status, booking_source, booked_by_name, visit_type,
                appointment_date::text AS day
           FROM appointments WHERE id = $1`,
        [appointment.id],
      ),
    ).toMatchObject({
      patient_id: who.patient.id,
      status: "scheduled",
      booking_source: "App-Self",
      booked_by_name: "Patient (app)",
      visit_type: "Follow-Up",
      day: MONDAY,
    });
    await expect
      .poll(() =>
        countRows("patient_notifications", "patient_id = $1 AND kind = 'self_booking'", [
          who.patient.id,
        ]),
      )
      .toBe(1);

    // Booked: the option closes for this patient, and the place shows as taken.
    expect(await summary(who)).toMatchObject({ eligible: false, reason: "has_upcoming" });
    const again = await book(who, MONDAY_2, NINE);
    expect(again.status()).toBe(409);
    expect((await again.json()).code).toBe("already_booked");
    const next = await missed("Sees it taken");
    expect(await placesLeft(next, MONDAY, NINE)).toBe(0);
    const late = await book(next, MONDAY, NINE);
    expect(late.status()).toBe(409);
    expect((await late.json()).code).toBe("slot_taken");
    expect(await appRowsOn(MONDAY, NINE)).toBe(1);
  });

  test("7. two patients on the last place: one is booked, the other is told it is taken", async () => {
    const places = [...WEDNESDAYS.slice(1), ...THURSDAYS.slice(1), ...FRIDAYS]
      .flatMap((date) => SLOTS.map((slot) => [date, slot]))
      .slice(0, 12);
    expect(places.length).toBe(12);
    for (const [date, slot] of places) {
      const [a, b] = await Promise.all([missed("Racer A"), missed("Racer B")]);
      const results = await Promise.all([book(a, date, slot), book(b, date, slot)]);
      const statuses = results.map((r) => r.status()).sort();
      expect(statuses, `${date} ${slot}`).toEqual([201, 409]);
      const loser = results.find((r) => r.status() === 409);
      expect((await loser.json()).code).toBe("slot_taken");
      expect(await appRowsOn(date, slot), `${date} ${slot}`).toBe(1);
      const booked =
        (await countRows("appointments", "patient_id = $1 AND appointment_date = $2", [
          a.patient.id,
          date,
        ])) +
        (await countRows("appointments", "patient_id = $1 AND appointment_date = $2", [
          b.patient.id,
          date,
        ]));
      expect(booked).toBe(1);
    }
  });

  test("8. two places and five patients at once: exactly two are booked", async () => {
    const racers = await Promise.all(
      ["A", "B", "C", "D", "E"].map((label) => missed(`Tuesday ${label}`)),
    );
    const results = await Promise.all(racers.map((who) => book(who, TUESDAY, TEN)));
    const statuses = results.map((r) => r.status()).sort();
    expect(statuses).toEqual([201, 201, 409, 409, 409]);
    expect(await appRowsOn(TUESDAY, TEN)).toBe(2);
    expect(await placesLeft(await missed("After the rush"), TUESDAY, TEN)).toBe(0);
  });

  test("9. one patient tapping two times at once gets one booking", async () => {
    const who = await missed("Double tap");
    const results = await Promise.all([
      book(who, MONDAY_3, NINE),
      book(who, MONDAY_3, NINE),
      book(who, MONDAY_3, TEN),
    ]);
    expect(results.map((r) => r.status()).sort()).toEqual([201, 409, 409]);
    expect(
      await countRows("appointments", "patient_id = $1 AND appointment_date >= $2", [
        who.patient.id,
        FROM,
      ]),
    ).toBe(1);
  });

  test("10. the app's places and the desk's limits do not use each other up", async () => {
    // Monday 9 AM already has an app booking (test 6). The desk's one "new"
    // place is still free.
    const walkIn = await person("Desk patient");
    const desk = await reception.post("/api/ghm-appointments", {
      data: {
        patient_name: walkIn.name,
        file_no: walkIn.file_no,
        doctor_name: doctor.name,
        appointment_date: MONDAY,
        time_slot: NINE,
        visit_type: "New Patient",
      },
    });
    expect(desk.status(), await desk.text()).toBe(201);

    // The desk fills Monday 11 AM; the app's place there is untouched.
    const second = await person("Desk patient two");
    const filled = await reception.post("/api/ghm-appointments", {
      data: {
        patient_name: second.name,
        file_no: second.file_no,
        doctor_name: doctor.name,
        appointment_date: MONDAY,
        time_slot: ELEVEN,
        visit_type: "New Patient",
      },
    });
    expect(filled.status(), await filled.text()).toBe(201);
    const who = await missed("Books beside the desk");
    expect(await placesLeft(who, MONDAY, ELEVEN)).toBe(1);
    expect((await book(who, MONDAY, ELEVEN)).status()).toBe(201);

    // The desk cannot claim an app place by naming the app as the source.
    const sneaky = await person("Desk as app");
    const posed = await reception.post("/api/ghm-appointments", {
      data: {
        patient_name: sneaky.name,
        file_no: sneaky.file_no,
        doctor_name: doctor.name,
        appointment_date: MONDAY_2,
        time_slot: ELEVEN,
        visit_type: "New Patient",
        booking_source: "App-Self",
      },
    });
    expect(posed.status(), await posed.text()).toBe(201);
    expect((await posed.json()).booking_source).toBe("OBT");
    expect(await placesLeft(await missed("Still sees it"), MONDAY_2, ELEVEN)).toBe(1);
  });

  test("11. a patient cannot book for someone outside their family", async () => {
    const who = await missed("Stranger");
    const victim = await missed("Victim");
    const res = await who.app.post(`/api/patient/app/self-booking/${victim.patient.id}`, {
      data: { doctor_id: doctor.id, date: MONDAY_2, time_slot: TEN },
    });
    expect(res.status()).toBe(403);
    const peek = await who.app.get(`/api/patient/app/self-booking/${victim.patient.id}`);
    expect(peek.status()).toBe(403);
    const bad = await who.app.post(`/api/patient/app/self-booking/${who.patient.id}`, {
      data: { doctor_id: doctor.id, date: "soon", time_slot: TEN, extra: true },
    });
    expect(bad.status()).toBe(400);
  });

  test("12. a cancelled app booking frees its place", async () => {
    const first = await missed("Cancels");
    const res = await book(first, MONDAY_2, NINE);
    expect(res.status(), await res.text()).toBe(201);
    const { appointment } = await res.json();
    const next = await missed("Takes the freed place");
    expect(await placesLeft(next, MONDAY_2, NINE)).toBe(0);
    await query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [appointment.id]);
    expect(await placesLeft(next, MONDAY_2, NINE)).toBe(1);
    expect((await book(next, MONDAY_2, NINE)).status()).toBe(201);
  });

  test("13. Slot settings shows the App (missed) column and saves it", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/settings/slots", () =>
      page.getByRole("heading", { name: "Slot settings" }),
    );
    await page
      .getByRole("list", { name: "Staff list" })
      .getByRole("button")
      .filter({ hasText: doctor.name })
      .click();
    await page.getByRole("tab", { name: "Schedule" }).click();
    await expect(page.getByRole("heading", { name: "Weekly schedule" })).toBeVisible();
    await page.getByRole("button", { name: "Edit schedule" }).click();
    await expect(page.getByRole("columnheader", { name: /App \(missed\)/ })).toBeVisible();
    const monday = page.getByLabel("Mon hours 1 app (missed) per slot");
    await expect(monday).toHaveValue("1");
    await expect(page.getByLabel("Sat hours 1 app (missed) per slot")).toHaveValue("");
    await expect(page.getByLabel("Sat hours 1 app (missed) per slot")).toHaveAttribute(
      "placeholder",
      "Off",
    );
    await page.getByLabel("Sat hours 1 app (missed) per slot").fill("3");
    await page.getByLabel("Applies from").fill(istDay(1));
    await page.getByRole("button", { name: /^Save/ }).click();
    await expect
      .poll(async () => {
        const row = await one(
          `SELECT h.cap_app FROM doctor_slot_template_hours h
             JOIN doctor_slot_templates t ON t.id = h.template_id
            WHERE t.doctor_id = $1 AND t.status = 'active' AND h.weekday = 6
            ORDER BY t.effective_from DESC LIMIT 1`,
          [doctor.id],
        );
        return row?.cap_app;
      })
      .toBe(3);
    const who = await missed("Saturday now open");
    await expect.poll(async () => (await days(who)).days.map((d) => d.date)).toContain(SATURDAY);
  });
});
