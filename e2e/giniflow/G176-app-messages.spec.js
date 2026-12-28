import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, insertRow, unique } from "../helpers/builders.mjs";
import { query } from "../helpers/db.mjs";
import { patientApi } from "../helpers/patientApi.mjs";
import { pickOption } from "../helpers/pickers.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { audienceIds } = await import("../../server/services/patientApp/campaignAudience.js");
const { runDueCampaigns } = await import("../../server/services/patientApp/campaigns.js");
const { notifyPatient } = await import("../../server/services/patientApp/notifications.js");
const { setCategory } = await import("../../server/services/patientApp/notificationRules.js");

const tag = unique("G176");
const BASE = "/api/app-notifications";
const doctor = Object.values(CONSULTANTS)[0];
const patients = [];
const day = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const newPhone = () => `7${String(Math.random()).slice(2, 11)}`;

const person = async (label, extra = {}, { app = "android" } = {}) => {
  const patient = await buildPatient({ name: `${label} ${tag}`, phone: newPhone(), ...extra });
  patients.push(patient.id);
  if (app)
    await insertRow("patient_push_tokens", {
      patient_id: patient.id,
      fcm_token: `ExponentPushToken[${unique(tag)}]`,
      platform: app,
    });
  return patient;
};
const appointment = (patient, extra = {}) =>
  insertRow("appointments", {
    patient_id: patient.id,
    patient_name: patient.name,
    appointment_date: day(0),
    doctor_id: doctor.id,
    doctor_name: doctor.name,
    visit_type: "OPD",
    status: "scheduled",
    ...extra,
  });

const call = async (role, method, path, data) => {
  const api = await apiAs(role);
  const res = await api[method](`${BASE}/${path}`, { data });
  const body = await res.json();
  await api.dispose();
  return { status: res.status(), body };
};
const message = (filters, extra = {}) => ({
  request_key: crypto.randomUUID(),
  category: "general",
  title: `Closed ${tag}`,
  message: "The hospital is closed on Friday.",
  filters,
  ...extra,
});
const create = async (filters, extra) => {
  const { status, body } = await call("admin", "post", "campaigns", message(filters, extra));
  expect(status, JSON.stringify(body)).toBe(200);
  return body;
};
const results = async (id) =>
  Object.fromEntries(
    (
      await query(
        `SELECT patient_id, result FROM app_notification_recipients WHERE campaign_id = $1`,
        [id],
      )
    ).rows.map((r) => [r.patient_id, r.result]),
  );
const received = async (patient) =>
  (
    await query(`SELECT title FROM patient_notifications WHERE patient_id = $1 ORDER BY id`, [
      patient.id,
    ])
  ).rows.length;
const makeDue = (id, ago = "1 minute") =>
  query(`UPDATE app_notification_campaigns SET scheduled_at = NOW() - $2::interval WHERE id = $1`, [
    id,
    ago,
  ]);
const runSending = async () => {
  const realFetch = globalThis.fetch;
  const pushes = [];
  globalThis.fetch = async (url, init) => {
    const sent = String(url).includes("exp.host") ? JSON.parse(init.body) : [];
    pushes.push(...sent);
    return Response.json({ data: sent.map(() => ({ status: "ok" })) });
  };
  try {
    await runDueCampaigns();
  } finally {
    globalThis.fetch = realFetch;
  }
  return pushes;
};

test.describe.serial("G176 staff messages to app patients", () => {
  test.afterEach(() => query(`DELETE FROM app_notification_categories`));
  test.afterAll(async () => {
    await query(`DELETE FROM app_notification_campaigns WHERE title LIKE $1`, [`%${tag}%`]);
    for (const table of [
      "patient_notifications",
      "app_service_requests",
      "lab_test_requests",
      "documents",
      "diagnoses",
      "appointments",
    ])
      await query(`DELETE FROM ${table} WHERE patient_id = ANY($1::int[])`, [patients]);
    // Consent answers are append-only, so a patient who gave one stays.
    await query(
      `DELETE FROM patients p WHERE id = ANY($1::int[])
         AND NOT EXISTS (SELECT 1 FROM patient_consents c WHERE c.patient_id = p.id)`,
      [patients],
    );
  });

  test("1. only patients who can open the app are reached", async () => {
    const phone = newPhone();
    const owner = await person("Owner", { phone });
    const child = await person("Child", { phone }, { app: null });
    const removed = await person("Removed", { phone }, { app: null });
    const stranger = await person("Stranger", {}, { app: null });
    const blocked = await person("Blocked", { is_blocked: true });
    const signedIn = await person("Signed in", {}, { app: null });
    await (await patientApi(signedIn)).dispose();
    await insertRow("patient_app_unlinks", {
      phone_last10: phone,
      patient_id: removed.id,
      reason: "test",
      requested_by: "test",
    });
    const ids = await audienceIds({ patient_ids: patients });
    expect(ids).toEqual([owner.id, child.id, signedIn.id]);
    expect(ids).not.toContain(stranger.id);
    expect(ids).not.toContain(blocked.id);
  });

  test("2. every filter picks the right patients", async () => {
    const a = await person("Ann", { sex: "Female", dob: "1950-01-01", address: "12, Mohali" });
    const b = await person(
      "Bob",
      { sex: "Male", age: 30, address: "Sector 9 Chandigarh" },
      {
        app: "ios",
      },
    );
    const all = [a.id, b.id];
    const pick = async (filters) => audienceIds({ patient_ids: all, ...filters });

    await appointment(a);
    await appointment(b, {
      appointment_date: day(1),
      visit_type: "Follow-Up",
      doctor_id: null,
      doctor_name: "Someone else",
    });
    await appointment(a, { appointment_date: day(1), status: "cancelled" });
    expect(await pick({ appointment: { when: "today" } })).toEqual([a.id]);
    expect(await pick({ appointment: { when: "tomorrow" } })).toEqual([b.id]);
    expect(await pick({ appointment: { when: "tomorrow", state: "cancelled" } })).toEqual([a.id]);
    expect(await pick({ appointment: { when: "range", from: day(0), to: day(3) } })).toEqual(all);
    const range = { when: "range", from: day(0), to: day(3) };
    expect(await pick({ appointment: { ...range, doctor_id: doctor.id } })).toEqual([a.id]);
    expect(await pick({ appointment: { ...range, visit_type: "Follow-Up" } })).toEqual([b.id]);
    expect(await pick({ appointment: { ...range, state: "no_show" } })).toEqual([]);

    await insertRow("app_service_requests", {
      patient_id: b.id,
      service_id: "physio",
      service_name: "Physiotherapy",
      category: "therapy",
      requested_date: day(5),
    });
    expect(await pick({ booking: {} })).toEqual([b.id]);
    expect(await pick({ booking: { service_id: "mri" } })).toEqual([]);
    expect(await pick({ booking: { status: "pending", from: day(5), to: day(5) } })).toEqual([
      b.id,
    ]);
    expect(await pick({ booking: { from: day(6) } })).toEqual([]);

    await insertRow("documents", {
      patient_id: a.id,
      doc_type: "lab_report",
      title: "CBC",
      doc_date: day(-1),
    });
    await insertRow("lab_test_requests", {
      patient_id: b.id,
      test_names: ["CBC"],
      collection_type: "hospital",
    });
    expect(await pick({ lab: { state: "report_ready", from: day(-2) } })).toEqual([a.id]);
    expect(await pick({ lab: { state: "report_ready", from: day(0) } })).toEqual([]);
    expect(await pick({ lab: { state: "request_pending", from: day(0), to: day(0) } })).toEqual([
      b.id,
    ]);

    await insertRow("diagnoses", { patient_id: a.id, diagnosis_id: "dm2", label: "Diabetes" });
    expect(await pick({ patient: { diagnosis_ids: ["dm2"] } })).toEqual([a.id]);
    expect(await pick({ patient: { age_from: 60 } })).toEqual([a.id]);
    expect(await pick({ patient: { age_to: 40 } })).toEqual([b.id]);
    expect(await pick({ patient: { sex: "Male" } })).toEqual([b.id]);
    expect(await pick({ patient: { city: "MOHALI" } })).toEqual([a.id]);
    expect(await pick({ patient: { scheme_codes: ["general"] } })).toEqual(all);
    expect(await pick({ patient: { no_upcoming: true } })).toEqual([]);
    await appointment(a, { appointment_date: day(-10), status: "seen" });
    expect(await pick({ patient: { not_seen_days: 30 } })).toEqual([b.id]);
    expect(await pick({ patient: { not_seen_days: 5 } })).toEqual(all);
    expect(await pick({ platform: "ios" })).toEqual([b.id]);
    expect(await pick({ platform: "android", patient: { sex: "Male" } })).toEqual([]);
  });

  test("3. the preview matches what is sent, once per patient", async () => {
    const yes = await person("Yes");
    const no = await person("No");
    const refused = await person("Refused");
    const family = await person("No phone", { phone: yes.phone }, { app: null });
    await insertRow("patient_notification_prefs", {
      patient_id: no.id,
      category: "general",
      push_enabled: false,
    });
    await query(
      `INSERT INTO patient_consents (patient_id, purpose, status, notice_version, captured_by, given_by)
       VALUES ($1, 'messages', 'withdrawn', 'test', $2, 'patient')`,
      [refused.id, doctor.id],
    );
    const filters = { patient_ids: [yes.id, no.id, refused.id, family.id] };
    const preview = await call("admin", "post", "preview", { category: "general", filters });
    expect(preview.body).toMatchObject({ matched: 4, alerts: 1, category_enabled: true });
    expect(preview.body.names).toHaveLength(4);

    const input = message(filters, { open_page: "labTests" });
    const first = await call("admin", "post", "campaigns", input);
    const again = await call("admin", "post", "campaigns", input);
    expect(again.body.id).toBe(first.body.id);

    const pushes = await runSending();
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      title: input.title,
      body: input.message,
      data: { type: "campaign", category: "general", patientId: yes.id, page: "labTests" },
    });
    const app = await patientApi(yes);
    const inbox = await (await app.get(`/api/patient/app/notifications/${yes.id}`)).json();
    await app.dispose();
    expect(inbox.items[0].data).toEqual({ page: "labTests" });
    expect(await runSending()).toHaveLength(0);
    expect(await results(first.body.id)).toEqual({
      [yes.id]: "sent",
      [no.id]: "not_allowed",
      [refused.id]: "not_allowed",
      [family.id]: "no_phone",
    });
    for (const p of [yes, no, refused, family]) expect(await received(p)).toBe(1);

    const list = (await call("admin", "get", "campaigns")).body;
    expect(list.items.find((c) => c.id === first.body.id)).toMatchObject({
      status: "sent",
      recipient_count: 4,
      alert_count: 1,
      read_count: 0,
      open_page: "labTests",
    });
  });

  test("4. scheduled, cancelled, late and stopped messages", async () => {
    const p = await person("Later");
    const q = await person("Later two");
    const filters = { patient_ids: [p.id, q.id] };
    const later = { scheduled_at: new Date(Date.now() + 3_600_000).toISOString() };

    const waiting = await create(filters, later);
    expect(await runSending()).toHaveLength(0);
    expect((await call("admin", "post", `campaigns/${waiting.id}/cancel`)).body.status).toBe(
      "cancelled",
    );
    await makeDue(waiting.id);
    expect(await runSending()).toHaveLength(0);
    expect((await call("admin", "post", `campaigns/${waiting.id}/cancel`)).status).toBe(409);

    const late = await create(filters, later);
    await makeDue(late.id, "7 hours");
    expect(await runSending()).toHaveLength(0);

    const off = await create(filters, later);
    await makeDue(off.id);
    await setCategory("general", false, null);
    expect(await runSending()).toHaveLength(0);
    expect((await call("admin", "post", "campaigns", message(filters))).status).toBe(409);
    await setCategory("general", true, null);
    expect(await received(p)).toBe(0);

    const stopped = await create(filters, later);
    await query(
      `UPDATE app_notification_campaigns SET status = 'sending', recipient_count = 2 WHERE id = $1`,
      [stopped.id],
    );
    await query(
      `INSERT INTO app_notification_recipients (campaign_id, patient_id, result)
       VALUES ($1, $2, 'sending'), ($1, $3, 'pending')`,
      [stopped.id, p.id, q.id],
    );
    const pushes = await runSending();
    expect(pushes.map((x) => x.data.patientId)).toEqual([q.id]);
    expect(await results(stopped.id)).toEqual({ [p.id]: "failed", [q.id]: "sent" });

    const status = Object.fromEntries(
      (await call("admin", "get", "campaigns")).body.items.map((c) => [c.id, c.status]),
    );
    expect(status).toMatchObject({
      [waiting.id]: "cancelled",
      [late.id]: "failed",
      [off.id]: "cancelled",
      [stopped.id]: "sent",
    });
  });

  test("5. bad input is refused and only Admin may use it", async () => {
    const p = await person("Rules", {}, { app: null });
    const status = async (body) => (await call("admin", "post", "campaigns", body)).status;
    expect(await status(message({ patient_ids: [p.id] }))).toBe(400);
    expect(await status(message({ unknown: 1 }))).toBe(400);
    expect(await status(message({}, { category: "lab_report" }))).toBe(400);
    expect(await status(message({}, { title: " " }))).toBe(400);
    expect(await status(message({}, { open_page: "https://example.com" }))).toBe(400);
    expect(await status(message({}, { scheduled_at: "2020-01-01T10:00:00+05:30" }))).toBe(400);
    for (const role of ["reception_admin", "reception"])
      for (const path of ["categories", "campaigns", "automatic", "options", "patients?q=a"])
        expect((await call(role, "get", path)).status, `${role} ${path}`).toBe(403);
    const patient = await patientApi(p);
    expect((await patient.get(`${BASE}/campaigns`)).status()).toBeGreaterThanOrEqual(401);
    await patient.dispose();
  });

  test("6. an admin sends, sees history and switches a category off", async ({ page }) => {
    const p = await person("Screen");
    await loginAs(page, "admin");
    await gotoReady(page, "/settings/app/notify-send", () =>
      page.getByRole("heading", { name: "Send a message" }),
    );
    const main = page.getByRole("region", { name: "Send a message" });
    const opens = main.getByRole("button", { name: /^Opens page/ });
    await expect(opens).toContainText("Notifications");
    await pickOption(main, "Category", "Offers");
    await expect(opens).toContainText("Book care");
    await pickOption(main, "Opens page", "Book lab tests");
    await pickOption(main, "Category", "Holidays and timings");
    await expect(opens).toContainText("Book lab tests");
    await main.getByRole("textbox", { name: /^Title/ }).fill(`Holi ${tag}`);
    await main.getByRole("textbox", { name: /^Message/ }).fill("We are closed on Friday.");
    await main.getByRole("radio", { name: "Chosen patients" }).check();
    await main.getByRole("textbox", { name: "Find app patients" }).fill(p.name);
    await main.getByRole("button", { name: `Add ${p.name}` }).click();
    await expect(main.getByText("1 patient matches")).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/g176-send.png", fullPage: true });
    await main.getByRole("button", { name: "Review and send" }).click();
    await expect(page.getByRole("dialog")).toContainText("Book lab tests");
    await page.screenshot({ path: "e2e/.artifacts/g176-review.png" });
    await page.getByRole("dialog").getByRole("button", { name: "Send to 1 patient" }).click();
    await expect(page).toHaveURL(/notify-history$/);
    const row = page.getByRole("row").filter({ hasText: `Holi ${tag}` });
    await expect(row).toContainText("Waiting");
    await expect(row).toContainText("Opens Book lab tests");
    expect(await runSending()).toHaveLength(1);
    await expect(row).toContainText("Sent", { timeout: 15_000 });
    await page.screenshot({ path: "e2e/.artifacts/g176-history.png", fullPage: true });

    await page.getByRole("link", { name: "Notification categories" }).click();
    const offers = page.getByRole("switch", { name: /Offers/ });
    await offers.click();
    await expect(offers).toHaveAttribute("aria-checked", "false");
    await page.screenshot({ path: "e2e/.artifacts/g176-categories.png", fullPage: true });
    const saved = (await call("admin", "get", "categories")).body;
    expect(saved.find((c) => c.category === "offer")).toMatchObject({ enabled: false });
  });

  test("7. a Reception Admin keeps offers but has no Notifications group", async ({ page }) => {
    await loginAs(page, "reception_admin");
    await gotoReady(page, "/settings/app/notify-send", () =>
      page.getByRole("heading", { name: "Booking offers" }),
    );
    await expect(page.getByRole("link", { name: "Send a message" })).toHaveCount(0);
  });

  test("8. automatic notifications can be searched by patient and category", async ({ page }) => {
    const p = await person("Auto", {}, { app: null });
    const other = await person("Other", {}, { app: null });
    await notifyPatient(p.id, { kind: "refill", title: `Refill ${tag}`, message: "Ready" });
    await notifyPatient(other.id, { kind: "refill", title: `Refill ${tag}`, message: "Ready" });
    await loginAs(page, "admin");
    await gotoReady(page, "/settings/app/notify-automatic", () =>
      page.getByRole("heading", { name: "Automatic notifications" }),
    );
    const rows = page.getByRole("row").filter({ hasText: `Refill ${tag}` });
    await expect(rows).toHaveCount(2);
    await page.getByRole("textbox", { name: "Search patients" }).fill(p.name);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Not yet");
    await pickOption(
      page.getByRole("region", { name: "Automatic notifications" }),
      "Category",
      "Offers",
    );
    await expect(page.getByText("Nothing found")).toBeVisible();
  });

  test("9. filters and a later time work from the page on a tablet", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const p = await person("Filtered", { address: `Lane ${tag}` });
    await appointment(p);
    await loginAs(page, "admin");
    await gotoReady(page, "/settings/app/notify-send", () =>
      page.getByRole("heading", { name: "Send a message" }),
    );
    const main = page.getByRole("region", { name: "Send a message" });
    const send = main.getByRole("button", { name: "Review and send" });
    await main.getByRole("textbox", { name: /^Title/ }).fill(`Later ${tag}`);
    await main.getByRole("textbox", { name: /^Message/ }).fill("Please come fasting.");
    await main.getByRole("radio", { name: "Use filters" }).check();
    await expect(main.getByText("Choose at least one filter")).toBeVisible();
    await expect(send).toBeDisabled();
    await pickOption(main, "Appointment day", "Today");
    await pickOption(main, "Doctor", doctor.name);
    await main.getByRole("textbox", { name: /^City or area/ }).fill(tag);
    await expect(main.getByText("1 patient matches")).toBeVisible();
    await main.getByRole("radio", { name: "Send later" }).check();
    await expect(send).toBeDisabled();
    await main.getByLabel(/^Day/).fill(day(1));
    await main.getByRole("button", { name: "Time" }).click();
    await page.getByRole("listbox").first().getByRole("option", { name: "09" }).click();
    await page.keyboard.press("Escape");
    await page.screenshot({ path: "e2e/.artifacts/g176-filters.png", fullPage: true });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await send.click();
    await page.getByRole("dialog").getByRole("button", { name: "Schedule" }).click();
    const row = page.getByRole("row").filter({ hasText: `Later ${tag}` });
    await expect(row).toContainText("Scheduled");
    await expect(row).toContainText(doctor.name);
    await row.getByRole("button", { name: `Cancel Later ${tag}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel message" }).click();
    await expect(row).toContainText("Cancelled by");
  });
});
