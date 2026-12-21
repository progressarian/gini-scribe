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
const tag = unique("G37");
const TEN = "10 AM to 11 AM";
const ELEVEN = "11 AM to 12 PM";
const patients = [];
const contexts = [];

const isoAhead = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const weekdayFrom = (n) => {
  let ahead = n;
  while (weekdayOf(isoAhead(ahead)) === 0) ahead += 1;
  return isoAhead(ahead);
};
const sundayFrom = (n) => {
  let ahead = n;
  while (weekdayOf(isoAhead(ahead)) !== 0) ahead += 1;
  return isoAhead(ahead);
};

const ASKED = weekdayFrom(3);
const DAY = weekdayFrom(30);
const FREE = weekdayFrom(35);
const RACE = weekdayFrom(40);
const BUSY = weekdayFrom(50);
const QUIET = weekdayFrom(60);
const SUNDAY = sundayFrom(20);

let desk;

const person = async (label) => {
  const patient = await buildPatient({
    name: `${label} ${tag}`,
    phone: `7${String(Math.random()).slice(2, 11)}`,
  });
  patients.push(patient);
  return patient;
};

const ask = async (
  label,
  { service = "diabetes", name = "Diabetes doctor", kind = "doctor" } = {},
) => {
  const patient = await person(label);
  const request = await one(
    `INSERT INTO app_service_requests (patient_id, service_id, service_name, category, requested_date)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [patient.id, service, name, kind, ASKED],
  );
  const app = await patientApi(patient);
  contexts.push(app);
  return { patient, id: request.id, app };
};

const offer = (id, data = {}) =>
  desk.post(`/api/service-requests/${id}/offer`, {
    data: {
      date: DAY,
      doctor_name: doctor.name,
      time_slot: TEN,
      visit_type: "New Patient",
      ...data,
    },
  });

const sent = async (id, data) => {
  const res = await offer(id, data);
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).offer_id;
};

const accept = (who, offerId, app = who.app) =>
  app.post(`/api/patient/app/service-requests/${who.patient.id}/${who.id}/offer/${offerId}/accept`);

const fillSlot = async (label, day, slot) => {
  const patient = await person(label);
  await query(
    `INSERT INTO appointments (patient_id, patient_name, file_no, doctor_name, appointment_date,
                               time_slot, visit_type, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'New Patient', 'scheduled')`,
    [patient.id, patient.name, patient.file_no, doctor.name, day, slot],
  );
};

const offerRow = (id) =>
  one(`SELECT status, fail_reason FROM app_service_offers WHERE id = $1`, [id]);
const requestRow = (id) =>
  one(
    `SELECT status, requested_date::text AS day, appointment_id FROM app_service_requests WHERE id = $1`,
    [id],
  );
const bookingsOf = (who) => countRows("appointments", "patient_id = $1", [who.patient.id]);
const listed = async (status, who) => {
  const res = await desk.get(`/api/service-requests?status=${status}&q=${who.patient.file_no}`);
  return (await res.json()).items;
};

test.describe.serial("G37 the desk offers a slot and the patient's yes books it", () => {
  test.beforeAll(async () => {
    desk = await apiAs("admin");
    const res = await desk.post(`/api/doctors/${doctor.id}/slot-templates`, {
      data: {
        effective_from: isoAhead(0),
        template: {
          partialLast: "drop",
          hours: [1, 2, 3, 4, 5, 6].map((weekday) => ({
            weekday,
            start: "10:00",
            end: "12:00",
            slotMinutes: 60,
            capNew: 1,
            capFollowup: 2,
            capWalkin: 0,
          })),
          breaks: [],
        },
      },
    });
    expect(res.status(), await res.text()).toBe(201);
  });

  test.afterAll(async () => {
    const ids = patients.map((p) => p.id);
    await query(`DELETE FROM app_service_requests WHERE patient_id = ANY($1)`, [ids]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [ids]);
    await query(`DELETE FROM doctor_slot_templates WHERE doctor_id = $1`, [doctor.id]);
    await Promise.all([desk, ...contexts].map((c) => c?.dispose()));
  });

  test("1. the month shows booked out of total, full days and days off", async () => {
    await fillSlot("Busy one", BUSY, TEN);
    await fillSlot("Busy two", BUSY, ELEVEN);
    const month = async (from, to) => {
      const res = await desk.get("/api/availability/month", {
        params: { doctor: doctor.name, from, to, visit_type: "New Patient" },
      });
      expect(res.status(), await res.text()).toBe(200);
      return (await res.json()).days;
    };
    const busy = (await month(BUSY, BUSY))[BUSY];
    expect(busy).toMatchObject({ booked: 2, total: 6, open_slots: 0, closed: null });
    const free = (await month(DAY, DAY))[DAY];
    expect(free).toMatchObject({ booked: 0, total: 6, open_slots: 2, closed: null });
    expect((await month(SUNDAY, SUNDAY))[SUNDAY].closed).toBe("day_off");
    const tooLong = await desk.get("/api/availability/month", {
      params: { doctor: doctor.name, from: isoAhead(0), to: isoAhead(100) },
    });
    expect(tooLong.status()).toBe(400);
  });

  test("2. sending books nothing; the patient's yes books exactly what was offered", async () => {
    const who = await ask("Happy");
    const offerId = await sent(who.id, { note: "internal note" });
    expect(await bookingsOf(who)).toBe(0);
    expect(await listed("pending", who)).toHaveLength(0);
    expect((await listed("offered", who))[0].offer).toMatchObject({
      status: "waiting",
      date: DAY,
      time_slot: TEN,
    });
    const seen = await (
      await who.app.get(`/api/patient/app/service-requests/${who.patient.id}`)
    ).json();
    expect(seen.items[0]).toMatchObject({ status: "pending", offer: { date: DAY, id: offerId } });
    expect(JSON.stringify(seen)).not.toContain("internal note");

    const res = await accept(who, offerId);
    expect(res.status(), await res.text()).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "accepted",
      booked_date: DAY,
      doctor_name: doctor.name,
      time_slot: TEN,
    });
    expect((await requestRow(who.id)).day).toBe(DAY);
    expect((await accept(who, offerId)).status()).toBe(409);
    expect(await bookingsOf(who)).toBe(1);
  });

  test("3. a slot filled before the answer books nothing and returns to the desk", async () => {
    const who = await ask("Late");
    const offerId = await sent(who.id, { time_slot: ELEVEN });
    await fillSlot("Filler", DAY, ELEVEN);
    const res = await accept(who, offerId);
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toContain("just taken");
    expect(await bookingsOf(who)).toBe(0);
    expect((await listed("pending", who))[0].offer.status).toBe("slot_taken");
    expect((await offer(who.id, { time_slot: ELEVEN })).status()).toBe(409);
  });

  test("4. two patients accepting the last place: only one is booked", async () => {
    const pair = [await ask("Race one"), await ask("Race two")];
    const offers = [];
    for (const who of pair) offers.push(await sent(who.id, { date: RACE }));
    const answers = await Promise.all(pair.map((who, i) => accept(who, offers[i])));
    expect(answers.map((r) => r.status()).sort()).toEqual([200, 409]);
    expect((await bookingsOf(pair[0])) + (await bookingsOf(pair[1]))).toBe(1);
  });

  test("5. a new date, a withdrawal, a decline and a cancel all end the offer", async () => {
    const moved = await ask("Moved");
    const movedOffer = await sent(moved.id, { date: FREE });
    const asked = await moved.app.post(
      `/api/patient/app/service-requests/${moved.patient.id}/${moved.id}/date`,
      { data: { date: weekdayFrom(8) } },
    );
    expect(asked.status()).toBe(200);
    expect((await offerRow(movedOffer)).status).toBe("replaced");
    expect((await accept(moved, movedOffer)).status()).toBe(409);
    expect(await listed("pending", moved)).toHaveLength(1);

    const gone = await ask("Withdrawn");
    const goneOffer = await sent(gone.id, { date: FREE });
    await gone.app.post(`/api/patient/app/service-requests/${gone.patient.id}/${gone.id}/cancel`);
    expect((await offerRow(goneOffer)).status).toBe("replaced");

    const refused = await ask("Declined");
    const refusedOffer = await sent(refused.id, { date: FREE });
    await desk.post(`/api/service-requests/${refused.id}/decline`, { data: { note: "Away" } });
    expect((await offerRow(refusedOffer)).status).toBe("replaced");

    const stopped = await ask("Stopped");
    const stoppedOffer = await sent(stopped.id, { date: FREE });
    const cancel = await desk.post(`/api/service-requests/${stopped.id}/offer/cancel`);
    expect(cancel.status()).toBe(200);
    expect((await accept(stopped, stoppedOffer)).status()).toBe(409);
    for (const who of [moved, gone, refused, stopped]) expect(await bookingsOf(who)).toBe(0);
  });

  test("6. another patient cannot accept, and an ended offer cannot be used", async () => {
    const owner = await ask("Owner");
    const stranger = await ask("Stranger");
    const offerId = await sent(owner.id, { date: FREE });
    expect((await accept(owner, offerId, stranger.app)).status()).toBe(403);
    const crossed = await stranger.app.post(
      `/api/patient/app/service-requests/${stranger.patient.id}/${owner.id}/offer/${offerId}/accept`,
    );
    expect(crossed.status()).toBe(404);
    await query(`UPDATE app_service_offers SET offer_date = $2 WHERE id = $1`, [
      offerId,
      isoAhead(0),
    ]);
    expect((await accept(owner, offerId)).status()).toBe(409);
    expect((await listed("pending", owner))[0].offer.status).toBe("expired");
    expect(await bookingsOf(owner)).toBe(0);
  });

  test("7. a doctor request needs a doctor and slot; therapy needs only a date", async () => {
    const who = await ask("Strict");
    expect((await offer(who.id, { doctor_name: "" })).status()).toBe(400);
    expect((await offer(who.id, { time_slot: "" })).status()).toBe(400);
    expect((await offer(who.id, { date: SUNDAY })).status()).toBe(409);
    expect((await offer(who.id, { date: isoAhead(0) })).status()).toBe(400);
    const physio = await ask("Physio", {
      service: "physio",
      name: "Physiotherapy",
      kind: "therapy",
    });
    const offerId = await sent(physio.id, { doctor_name: "", time_slot: "", visit_type: "OPD" });
    const res = await accept(physio, offerId);
    expect(res.status(), await res.text()).toBe(200);
    expect(await res.json()).toMatchObject({ doctor_name: "Physiotherapy", booked_date: DAY });
  });

  test("8. booking straight away works on a changed date and ends the offer", async () => {
    const who = await ask("Phoned");
    const offerId = await sent(who.id, { date: FREE });
    const day = weekdayFrom(37);
    const res = await desk.post(`/api/service-requests/${who.id}/accept`, {
      data: { date: day, doctor_name: doctor.name, time_slot: TEN, visit_type: "New Patient" },
    });
    expect(res.status(), await res.text()).toBe(200);
    expect(await requestRow(who.id)).toMatchObject({ status: "accepted", day });
    expect((await offerRow(offerId)).status).toBe("replaced");
    expect((await accept(who, offerId)).status()).toBe(409);
    expect(await bookingsOf(who)).toBe(1);
  });

  const dayName = (iso) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    });
  const showMonth = async (page, iso) => {
    const title = new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    const calendar = page.locator(".fu-cal");
    for (let i = 0; i < 4; i += 1) {
      if ((await calendar.locator(".fu-cal__month").textContent()) === title) break;
      await calendar.getByRole("button", { name: "Next month" }).click();
    }
    await expect(calendar.locator(".fu-cal__month")).toHaveText(title);
    return calendar;
  };
  const dayButton = (calendar, iso) =>
    calendar.getByRole("button", { name: new RegExp(`^${dayName(iso)}: `) });

  test("9. the desk sees booked/total, picks a slot and sends it from the page", async ({
    page,
  }) => {
    const who = await ask("Screen");
    await loginAs(page, "reception");
    await gotoReady(page, "/desk-requests?tab=services", () => page.getByText(who.patient.name));
    await page.getByRole("button", { name: `Offer a slot to ${who.patient.name}` }).click();
    const dialog = page.getByRole("dialog", { name: "" }).first();
    const send = dialog.getByRole("button", { name: "Send to patient" });
    await expect(send).toBeDisabled();
    await expect(send).toBeInViewport({ ratio: 1 });

    await dialog.getByRole("button", { name: /^Doctor/ }).click();
    await page.getByRole("option", { name: doctor.name }).click();
    await dialog.getByText("New Patient", { exact: true }).click();
    await dialog.getByRole("button", { name: /^Booking date/ }).click();

    let calendar = await showMonth(page, BUSY);
    await expect(dayButton(calendar, BUSY)).toContainText("2/6");
    await expect(dayButton(calendar, BUSY)).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.locator(".fu-cal")).toHaveCount(0);
    await expect(send).toBeVisible();

    await dialog.getByRole("button", { name: /^Booking date/ }).click();
    calendar = await showMonth(page, SUNDAY);
    await expect(dayButton(calendar, SUNDAY)).toBeDisabled();
    await expect(dayButton(calendar, SUNDAY)).toContainText("Off");
    await page.keyboard.press("Escape");

    await dialog.getByRole("button", { name: /^Booking date/ }).click();
    calendar = await showMonth(page, FREE);
    await dayButton(calendar, FREE).click();
    await expect(dialog).toContainText("Patient asked for");
    await dialog.getByRole("button", { name: /^Time slot/ }).click();
    await expect(page.getByRole("option", { name: TEN })).toContainText("0/1 · 1 left");
    await page.screenshot({ path: "e2e/.artifacts/G37-slots.png" });
    await page.getByRole("option", { name: TEN }).click();
    await expect(dialog).toContainText("The patient will see:");
    await page.screenshot({ path: "e2e/.artifacts/G37-dialog.png" });
    await send.click();
    await expect(dialog).toHaveCount(0);
    expect(await bookingsOf(who)).toBe(0);

    await gotoReady(page, "/desk-requests?tab=services", () =>
      page
        .getByRole("button", { name: /^Status/ })
        .or(page.getByLabel("Status"))
        .first(),
    );
    const saved = (await listed("offered", who))[0].offer;
    expect(saved).toMatchObject({ date: FREE, time_slot: TEN, doctor_name: doctor.name });
  });

  test("10. the calendar and dialog fit a tablet", async ({ page }) => {
    const who = await ask("Tablet");
    await page.setViewportSize({ width: 768, height: 1024 });
    await loginAs(page, "admin");
    await gotoReady(page, "/desk-requests?tab=services", () => page.getByText(who.patient.name));
    await page.getByRole("button", { name: `Offer a slot to ${who.patient.name}` }).click();
    await page.getByRole("button", { name: /^Booking date/ }).click();
    const box = await page.locator(".fu-cal").boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(768);
    await expect(page.locator(".fu-cal__eyebrow")).toHaveText("Clinic follow-ups booked");
    await page.screenshot({ path: "e2e/.artifacts/G37-tablet.png" });
  });

  test("11. the desk is told how the patient was reached, and a refusal is respected", async () => {
    const unreachable = await ask("Unreachable");
    const taken = await offer(unreachable.id);
    expect((await taken.json()).code).toBe("slot_full");
    const first = await offer(unreachable.id, { date: QUIET });
    expect(first.status(), await first.text()).toBe(201);
    expect((await first.json()).notice).toBe("none");

    const refuser = await ask("Refuser");
    await query(
      `INSERT INTO patient_consents (patient_id, purpose, status, notice_version, captured_by)
       VALUES ($1, 'messages', 'declined', 'e2e', $2)`,
      [refuser.patient.id, doctor.id],
    );
    const res = await offer(refuser.id, { date: QUIET });
    expect(res.status(), await res.text()).toBe(201);
    expect((await res.json()).notice).toBe("refused");
  });

  test("12. a request whose day has passed asks the desk for another date", async ({ page }) => {
    const who = await ask("Overdue");
    await query(`UPDATE app_service_requests SET requested_date = $2 WHERE id = $1`, [
      who.id,
      isoAhead(-2),
    ]);
    await loginAs(page, "reception");
    await gotoReady(page, "/desk-requests?tab=services", () => page.getByText(who.patient.name));
    await page.getByRole("button", { name: `Offer a slot to ${who.patient.name}` }).click();
    await expect(page.getByText("The day the patient asked for has passed.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send to patient" })).toBeDisabled();
    await expect(page.getByRole("button", { name: /^Patient agreed on call/ })).toBeDisabled();
  });

  test("13. the offer shows in the app's notification centre until it is dealt with", async () => {
    const who = await ask("Bell");
    const stranger = await ask("Nosy");
    const url = `/api/patient/app/notifications/${who.patient.id}`;
    const inbox = async () => (await (await who.app.get(url)).json()).items;
    expect(await inbox()).toEqual([]);

    await sent(who.id, { date: QUIET, time_slot: ELEVEN });
    const [first] = await inbox();
    expect(first).toMatchObject({
      alert_type: "service_offer",
      status: "pending",
      data: { requestId: who.id },
    });
    expect(first.message).not.toContain(doctor.name);

    expect((await stranger.app.get(url)).status()).toBe(403);
    const read = (app, ids) => app.post(`${url}/read`, { data: { ids } });
    expect((await read(stranger.app, [first.id])).status()).toBe(403);
    expect((await read(who.app, [])).status()).toBe(400);
    expect(await (await read(who.app, [first.id])).json()).toEqual({ read: 1 });
    expect((await inbox())[0].status).toBe("read");

    await sent(who.id, { date: weekdayFrom(65) });
    const latest = await sent(who.id, { date: weekdayFrom(66) });
    expect((await inbox()).map((n) => n.status)).toEqual(["pending", "read", "read"]);

    const res = await accept(who, latest);
    expect(res.status(), await res.text()).toBe(200);
    expect((await inbox()).every((n) => n.status === "read")).toBe(true);
  });
});
