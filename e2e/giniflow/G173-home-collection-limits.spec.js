import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient, insertRow, unique } from "../helpers/builders.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { patientApi } from "../helpers/patientApi.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const LIMITS = "/api/giniflow/home-collection-limits";
const LOAD = "/api/giniflow/home-collection-load";
const tag = unique("HCL");
const patients = [];
const ADDRESS = {
  address_house: "12",
  address_street: "Phase 7",
  address_landmark: "Park",
  address_pincode: "160062",
};

const isoAhead = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const shift = (iso, n) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + n);
  return at.toISOString().slice(0, 10);
};
const weekdayFrom = (n) => {
  let day = isoAhead(n);
  while ([0, 5, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) day = shift(day, 1);
  return day;
};

const D = weekdayFrom(40);
const OPEN = shift(D, 1);
const RACE = weekdayFrom(60);

const person = async (label) => {
  const patient = await buildPatient({
    name: `${label} ${tag}`,
    phone: `7${String(Math.random()).slice(2, 11)}`,
  });
  patients.push(patient.id);
  return patient;
};

const booking = async (label, collectOn = null, extra = {}) => {
  const patient = await person(label);
  const appointment = await insertRow("appointments", {
    patient_id: patient.id,
    file_no: patient.file_no,
    patient_name: patient.name,
    phone: patient.phone,
    doctor_name: "Dr E2E Banshali",
    appointment_date: shift(D, 10),
    status: "scheduled",
    visit_type: "Follow-Up",
    home_collection: true,
    home_collection_date: collectOn,
    ...extra,
  });
  return { patient, id: appointment.id };
};

const labRequest = async (label, day, collection = "home") => {
  const patient = await person(label);
  const row = await insertRow("lab_test_requests", {
    patient_id: patient.id,
    test_names: ["HbA1c"],
    collection_type: collection,
    preferred_collection_date: day,
    ...(collection === "home" ? ADDRESS : {}),
  });
  return { patient, id: row.id };
};

const dateRequest = async (made, day) =>
  (
    await insertRow("app_date_requests", {
      patient_id: made.patient.id,
      kind: "lab",
      appointment_id: made.id,
      collection: "home",
      from_date: OPEN,
      requested_date: day,
    })
  ).id;

const setLimits = async (allowedPerDay, maxPerDay) => {
  const res = await (await apiAs("admin")).put(LIMITS, { data: { allowedPerDay, maxPerDay } });
  expect(res.status(), await res.text()).toBe(200);
};
const bookedOn = async (day, role = "lab_admin", patientId) => {
  const api = await apiAs(role);
  const res = await api.get(LOAD, {
    params: { from: day, to: day, ...(patientId ? { patientId } : {}) },
  });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()).days[day] || 0;
};
const approve = async (id, data = {}, role = "lab_admin") =>
  (await apiAs(role)).post(`/api/lab-app-requests/${id}/approve`, { data });
const expectFull = async (res) => {
  expect(res.status(), await res.text()).toBe(409);
  expect((await res.json()).error).toContain("is full for home collection");
};
const appointmentsOf = async (patientId) =>
  (await query(`SELECT id FROM appointments WHERE patient_id = $1`, [patientId])).rows.length;

test.describe.serial("G173 home collection has a daily limit", () => {
  let mover;

  test.beforeAll(async () => {
    await booking("First", D);
    await booking("Second", D);
    await booking("Default", null, { appointment_date: shift(D, 1) });
    await booking("Refused", D, { home_collection_refused_at: new Date() });
    await booking("Cancelled", D, { status: "cancelled" });
    await booking("NotHome", null, { home_collection: false, appointment_date: shift(D, 1) });
    const twice = await booking("Twice", null, { appointment_date: shift(D, 1) });
    await insertRow("appointments", {
      patient_id: twice.patient.id,
      file_no: twice.patient.file_no,
      patient_name: twice.patient.name,
      doctor_name: "Dr E2E Banshali",
      appointment_date: isoAhead(-20),
      follow_up_date: shift(D, 1),
      status: "completed",
      home_collection: true,
    });
    mover = await booking("Mover", OPEN);
  });

  test.afterAll(async () => {
    await query(
      `UPDATE giniflow_home_collection_limits
          SET allowed_per_day = NULL, max_per_day = NULL, updated_by = NULL`,
    );
    const mine = `(SELECT id FROM appointments WHERE patient_id = ANY($1))`;
    await query(`DELETE FROM app_date_requests WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM lab_test_requests WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM appointment_change_log WHERE appointment_id IN ${mine}`, [patients]);
    await query(`DELETE FROM giniflow_visits WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM obt_call_assignments WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM auth_sessions WHERE patient_ref = ANY($1::text[])`, [
      patients.map(String),
    ]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [patients]);
  });

  test("1. only an admin sets the limits, and they are validated", async () => {
    const lab = await apiAs("lab_admin");
    expect((await lab.get(LIMITS)).status()).toBe(403);
    expect((await lab.put(LIMITS, { data: { allowedPerDay: 1, maxPerDay: 2 } })).status()).toBe(
      403,
    );
    const admin = await apiAs("admin");
    for (const data of [
      { allowedPerDay: 5, maxPerDay: 2 },
      { allowedPerDay: 0, maxPerDay: 2 },
      { allowedPerDay: 1.5, maxPerDay: 2 },
    ]) {
      expect((await admin.put(LIMITS, { data })).status()).toBe(400);
    }
    await setLimits(null, null);
    expect((await (await admin.get(LIMITS)).json()).limits).toEqual({
      allowedPerDay: null,
      maxPerDay: null,
    });
  });

  test("2. the count matches the lab's Home list, without refusals", async () => {
    const res = await (
      await apiAs("lab")
    ).get("/api/giniflow/stations/lab/home-plan", { params: { date: D } });
    const listed = (await res.json()).rows.filter((r) => !r.home_collection_refused_at);
    expect(listed.filter((r) => r.name.includes(tag))).toHaveLength(4);
    expect(await bookedOn(D)).toBe(listed.length);
    expect(await bookedOn(OPEN, "obt_one", mover.patient.id)).toBe((await bookedOn(OPEN)) - 1);
    expect((await (await apiAs("pharmacy")).get(LOAD)).status()).toBe(403);
    expect((await (await apiAs("lab")).get(LOAD)).status()).toBe(400);
  });

  test("3. over the allowed number is still accepted", async () => {
    const booked = await bookedOn(D);
    await setLimits(1, booked + 1);
    const api = await apiAs("lab");
    const url = `/api/giniflow/stations/lab/home-plan/${mover.id}/collection-date`;
    const res = await api.put(url, { data: { date: D } });
    expect(res.status(), await res.text()).toBe(200);
    expect(await bookedOn(D)).toBe(booked + 1);
    expect((await api.put(url, { data: { date: OPEN } })).status()).toBe(200);
    expect(await bookedOn(D)).toBe(booked);
  });

  test("4. a full day is refused wherever a date is set", async () => {
    await setLimits(1, await bookedOn(D));
    await expectFull(
      await (
        await apiAs("lab")
      ).put(`/api/giniflow/stations/lab/home-plan/${mover.id}/collection-date`, {
        data: { date: D },
      }),
    );
    await expectFull(
      await (
        await apiAs("obt_one")
      ).put(`/api/ghm-appointments/${mover.id}/home-collection-date`, { data: { date: D } }),
    );
    const change = await dateRequest(mover, D);
    await expectFull(await (await apiAs("lab_admin")).post(`/api/date-requests/${change}/approve`));
    expect((await one(`SELECT status FROM app_date_requests WHERE id = $1`, [change])).status).toBe(
      "pending",
    );
    const saved = await one(
      `SELECT home_collection_date::text AS d FROM appointments WHERE id = $1`,
      [mover.id],
    );
    expect(saved.d).toBe(OPEN);
  });

  test("5. a refused approval books nothing, and another day works", async () => {
    const asked = await labRequest("Asked", D);
    await expectFull(await approve(asked.id));
    expect(await appointmentsOf(asked.patient.id)).toBe(0);
    const row = await one(`SELECT status FROM lab_test_requests WHERE id = $1`, [asked.id]);
    expect(row.status).toBe("pending");
    const moved = await approve(asked.id, { date: OPEN });
    expect(moved.status(), await moved.text()).toBe(200);
    const made = await one(
      `SELECT home_collection_date::text AS d FROM appointments WHERE patient_id = $1`,
      [asked.patient.id],
    );
    expect(made.d).toBe(OPEN);
  });

  test("6. two approvals at once cannot pass the maximum", async () => {
    await setLimits(null, (await bookedOn(RACE)) + 1);
    const pair = [await labRequest("RaceA", RACE), await labRequest("RaceB", RACE)];
    const codes = (await Promise.all(pair.map((r) => approve(r.id)))).map((r) => r.status());
    expect(codes.sort()).toEqual([200, 409]);
  });

  test("7. hospital samples are never limited", async () => {
    await setLimits(1, 1);
    const hospital = await labRequest("Hospital", D, "hospital");
    const res = await approve(hospital.id);
    expect(res.status(), await res.text()).toBe(200);
  });

  test("8. the desk answers home requests only", async () => {
    await setLimits(null, null);
    const home = await labRequest("DeskHome", OPEN);
    const hospital = await labRequest("DeskHosp", OPEN, "hospital");
    const desk = await apiAs("reception");
    const res = await desk.get("/api/lab-app-requests", {
      params: { status: "pending", collection: "hospital", q: tag },
    });
    const ids = (await res.json()).items.map((r) => r.id);
    expect(ids).toContain(home.id);
    expect(ids).not.toContain(hospital.id);
    expect((await approve(hospital.id, {}, "reception")).status()).toBe(403);
    expect(
      (
        await desk.post(`/api/lab-app-requests/${hospital.id}/reject`, { data: { note: "No" } })
      ).status(),
    ).toBe(403);
    const ok = await approve(home.id, {}, "reception");
    expect(ok.status(), await ok.text()).toBe(200);
  });

  test("9. the patient app sees full days, counts waiting requests and is refused", async () => {
    await setLimits(null, (await bookedOn(D)) + 1);
    const me = await person("AppPatient");
    const app = await patientApi(me);
    const order = (collection_type) =>
      app.post("/api/patient/app/lab-orders", {
        data: {
          patientId: me.id,
          tests: [{ test_name: "HbA1c" }],
          collection_type,
          preferred_collection_date: D,
          ...ADDRESS,
        },
      });
    await labRequest("Waiting", D);
    const refused = await order("home");
    expect(refused.status(), await refused.text()).toBe(409);
    expect((await refused.json()).error).toContain("choose another day");
    const accepted = await order("hospital");
    expect(accepted.status(), await accepted.text()).toBe(201);

    await setLimits(null, await bookedOn(D));
    for (const path of ["next-visit", "date-requests"]) {
      const body = await (await app.get(`/api/patient/app/${path}/${me.id}`)).json();
      expect(body.home_collection_full_days, path).toContain(D);
      expect(body.home_collection_full_days, path).not.toContain(shift(D, 45));
    }
    const earlier = await booking("Earlier", shift(D, -1));
    const change = await (
      await patientApi(earlier.patient)
    ).post("/api/patient/app/date-requests", {
      data: { patientId: earlier.patient.id, kind: "lab", date: D },
    });
    expect(change.status(), await change.text()).toBe(409);
    expect((await change.json()).error).toContain("choose another day");
  });

  const shot = (page, name) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

  test("10. an admin saves the limits in settings", async ({ page }) => {
    await setLimits(null, null);
    await loginAs(page, "admin");
    const card = page.getByRole("region", { name: "Home collections per day" });
    await gotoReady(page, "/settings/flow", () => card.getByLabel("Max per day"), {
      timeout: 30000,
    });
    await card.getByLabel("Allowed per day").fill("9");
    await card.getByLabel("Max per day").fill("4");
    await card.getByRole("button", { name: "Save home collection limits" }).click();
    await expect(card).toContainText("can't be more than Max per day");
    await card.getByLabel("Allowed per day").fill("2");
    await card.getByRole("button", { name: "Save home collection limits" }).click();
    await expect(page.getByText("Home collection limits saved")).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await shot(page, "settings");
  });

  test("11. approving shows the count, warns when yellow and closes when full", async ({
    page,
  }) => {
    const asked = await labRequest("Dialog", D);
    const booked = await bookedOn(D);
    await setLimits(1, booked + 1);
    await loginAs(page, "lab_admin");
    const table = page.getByRole("table", { name: "Lab tests booked in the app" });
    const open = async () => {
      await gotoReady(page, "/giniflow/station/lab/collection?view=requests", () => table, {
        timeout: 30000,
      });
      await table.getByRole("button", { name: `Approve ${asked.patient.name}'s` }).click();
      return page.getByRole("dialog").filter({ hasText: "Approve lab tests for" });
    };
    let dialog = await open();
    await expect(dialog).toContainText(`${booked} booked · allowed 1 · max ${booked + 1}`);
    await expect(dialog.getByRole("button", { name: "Approve anyway" })).toBeEnabled();
    await shot(page, "approve-yellow");

    await setLimits(1, booked);
    dialog = await open();
    await expect(dialog).toContainText("This day is full for home collection.");
    await expect(dialog.getByRole("button", { name: "Approve & add to Home" })).toBeDisabled();
    await dialog.getByRole("button", { name: /^Collection day/ }).click();
    const calendar = page.getByRole("dialog", { name: "Home collections booked per date" });
    await expect(calendar.getByRole("button", { name: /— full$/ }).first()).toBeVisible();
    await page.waitForTimeout(400);
    await expect(calendar).toBeInViewport({ ratio: 0.99 });
    await shot(page, "approve-full-calendar");
    const free = calendar.getByRole("button", { name: /: 0 home collections$/ }).first();
    await free.click();
    await expect(dialog).toContainText("0 booked");
    await dialog.getByRole("button", { name: "Approve & add to Home" }).click();
    await expect(page.getByText(/added to Home collection for/)).toBeVisible();
  });

  test("12. the Home list and the date change dialog show a full day", async ({ page }) => {
    await loginAs(page, "lab_admin");
    const picker = page.getByRole("button", {
      name: new RegExp(`^Collection date the patient asked for, ${mover.patient.name}`),
    });
    await gotoReady(page, `/giniflow/station/lab/collection?view=home&date=${OPEN}`, () => picker, {
      timeout: 30000,
    });
    await picker.click();
    const calendar = page.getByRole("dialog", { name: "Home collections booked per date" });
    await expect(calendar.getByRole("button", { name: /— full$/ }).first()).toBeDisabled();
    await shot(page, "home-calendar");

    const table = page.getByRole("table", { name: "Date change requests from the app" });
    await gotoReady(page, "/giniflow/station/lab/collection?view=requests", () => table);
    await table.getByRole("button", { name: new RegExp(`^Approve ${mover.patient.name}`) }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "home collection?" });
    await expect(dialog).toContainText("This day is full for home collection.");
    await expect(dialog.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
    await shot(page, "date-change-full");
  });

  test("13. the App bookings tab lists home lab requests for the desk", async ({ page }) => {
    const asked = await labRequest("DeskTab", OPEN);
    await loginAs(page, "reception");
    const table = page.getByRole("table", { name: "Home lab collection booked in the app" });
    await gotoReady(page, "/desk-requests?tab=services", () => table, { timeout: 30000 });
    const row = table.getByRole("row").filter({ hasText: asked.patient.name });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: /^Approve/ }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Approve lab tests for" });
    await expect(dialog).toContainText("booked");
    await shot(page, "desk-tab");
  });

  test("14. the Lab Requests page cannot approve a home collection past the limit", async ({
    page,
  }) => {
    await setLimits(1, 1);
    const day = shift(RACE, 7);
    await booking("OldFull", day);
    const waiting = await labRequest("OldPage", day);
    const reception = await apiAs("reception");
    const old = await reception.patch(`/api/lab-requests/${waiting.id}`, {
      data: { status: "approved" },
    });
    expect(old.status(), await old.text()).toBe(409);
    expect(
      (await one(`SELECT status FROM lab_test_requests WHERE id = $1`, [waiting.id])).status,
    ).toBe("pending");

    await loginAs(page, "reception");
    await page.goto("/lab-requests");
    const card = page.getByRole("article").filter({ hasText: waiting.patient.name });
    await card.getByRole("button", { name: "✓ Approve" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("1 booked · allowed 1 · max 1");
    await expect(dialog).toContainText("Not quoted");
    await expect(dialog.getByRole("button", { name: "Approve & add to Home" })).toBeDisabled();
    await page.waitForTimeout(300);
    await page.screenshot({ path: test.info().outputPath("lab-requests-full.png") });

    await setLimits(1, 3);
    await page.reload();
    await card.getByRole("button", { name: "✓ Approve" }).click();
    await dialog.getByRole("button", { name: "Approve anyway" }).click();
    await expect(dialog).toBeHidden();
    await expect(card).toBeHidden();
    expect(await bookedOn(day)).toBe(2);
  });

  test("15. a role that cannot book home visits is told who can, and hospital still works", async ({
    page,
  }) => {
    const home = await labRequest("LabHome", shift(RACE, 8));
    const hospital = await labRequest("LabHosp", shift(RACE, 8), "hospital");
    await loginAs(page, "lab");
    await page.goto("/lab-requests");
    const card = (made) => page.getByRole("article").filter({ hasText: made.patient.name });
    await expect(card(home).getByRole("button", { name: "✓ Approve" })).toBeDisabled();
    await expect(card(home)).toContainText("lab admin or reception approves home collections");
    await card(hospital).getByRole("button", { name: "✓ Approve" }).click();
    await card(hospital).getByRole("button", { name: "✓ Confirm approve" }).click();
    await expect(card(hospital)).toBeHidden();
  });
});
