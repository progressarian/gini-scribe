import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { buildPatient, insertRow, unique } from "../helpers/builders.mjs";
import { query } from "../helpers/db.mjs";
import { patientApi } from "../helpers/patientApi.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { notifyPatient } = await import("../../server/services/patientApp/notifications.js");
const { setCategory } = await import("../../server/services/patientApp/notificationRules.js");
const { notifyReportReady, notifySyncedReport } =
  await import("../../server/services/patientApp/reportLinks.js");

const tag = unique("G175");
const patients = [];
const isoAhead = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const weekdayFrom = (n) => {
  let ahead = n;
  while (new Date(`${isoAhead(ahead)}T00:00:00Z`).getUTCDay() === 0) ahead += 1;
  return isoAhead(ahead);
};
const DAY = weekdayFrom(21);
const LATER = weekdayFrom(24);
const MEDICINE = "Metformin";

const person = async (label) => {
  const patient = await buildPatient({
    name: `${label} ${tag}`,
    phone: `7${String(Math.random()).slice(2, 11)}`,
  });
  patients.push(patient.id);
  return patient;
};

const serviceRequest = async (label, extra = {}) => {
  const patient = await person(label);
  const row = await insertRow("app_service_requests", {
    patient_id: patient.id,
    service_id: "diabetes",
    service_name: "Diabetes doctor",
    category: "doctor",
    requested_date: DAY,
    ...extra,
  });
  return { patient, id: row.id };
};

const get = async (patient, path = `notifications/${patient.id}`) => {
  const api = await patientApi(patient);
  const res = await api.get(`/api/patient/app/${path}`);
  const body = await res.json();
  await api.dispose();
  return { status: res.status(), body };
};
const inbox = async (patient) => (await get(patient)).body.items;
const onlyNotice = async (patient) => {
  await expect.poll(async () => (await inbox(patient)).length).toBe(1);
  return (await inbox(patient))[0];
};
const send = async (method, role, url, data) => {
  const api = await apiAs(role);
  const res = await api[method](url, { data });
  expect(res.status(), await res.text()).toBe(200);
};

const withPhone = async (patient, work) => {
  await insertRow("patient_push_tokens", {
    patient_id: patient.id,
    fcm_token: `ExponentPushToken[${unique(tag)}]`,
    platform: "ios",
  });
  const realFetch = globalThis.fetch;
  const pushes = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("exp.host")) pushes.push(...JSON.parse(init.body));
    return Response.json({ data: [{ status: "ok" }] });
  };
  try {
    await work(pushes);
  } finally {
    globalThis.fetch = realFetch;
  }
};
const labReport = (patient, extra = {}) =>
  insertRow("documents", {
    patient_id: patient.id,
    doc_type: "lab_report",
    title: "HbA1c",
    doc_date: isoAhead(0),
    source: "lab_healthray",
    notes: `lab_case:${unique(tag)}`,
    ...extra,
  });

test.describe.serial("G175 what a patient is told, and what they allow", () => {
  test.afterAll(async () => {
    await query(`DELETE FROM app_notification_categories`);
    for (const table of [
      "app_service_requests",
      "app_date_requests",
      "medication_refill_requests",
      "medication_dose_change_requests",
      "patient_push_tokens",
      "report_share_links",
      "documents",
    ])
      await query(`DELETE FROM ${table} WHERE patient_id = ANY($1)`, [patients]);
  });

  test("1. booking, scan and decline answers reach the patient", async () => {
    const doctor = await serviceRequest("Doctor");
    await send("post", "admin", `/api/service-requests/${doctor.id}/accept`, {
      date: LATER,
      doctor_name: CONSULTANTS.rahul.name,
      visit_type: "New Patient",
      note: "Bring old reports.",
    });
    const booked = await onlyNotice(doctor.patient);
    expect(booked).toMatchObject({
      alert_type: "service_request",
      category: "booking",
      title: "Your booking is confirmed",
      data: { requestId: doctor.id, status: "approved" },
    });
    expect(booked.message).toContain(String(Number(LATER.slice(8))));
    expect(booked.message).toContain(CONSULTANTS.rahul.name);
    expect(booked.message).toContain("Bring old reports.");
    expect(booked.message).not.toMatch(/undefined|null/);

    const scan = await serviceRequest("Scan", {
      service_id: "xray",
      service_name: "X-ray",
      category: "test",
    });
    await send("post", "lab_admin", `/api/service-requests/${scan.id}/accept`, {});
    expect((await onlyNotice(scan.patient)).message).toContain("Your X-ray booking is confirmed");

    const no = await serviceRequest("Declined");
    await send("post", "admin", `/api/service-requests/${no.id}/decline`, { note: "Fully booked" });
    expect((await onlyNotice(no.patient)).message).toContain("Fully booked");
  });

  test("2. date change answers reach the patient", async () => {
    const changed = { status: "accepted", new_date: LATER, category: "test", service_id: "xray" };
    const yes = await serviceRequest("MoveYes", changed);
    const no = await serviceRequest("MoveNo", changed);
    await send("post", "lab_admin", `/api/service-requests/${yes.id}/approve-change`, {});
    await send("post", "lab_admin", `/api/service-requests/${no.id}/decline-change`, {
      note: "That day is full",
    });
    expect((await onlyNotice(yes.patient)).message).toContain(String(Number(LATER.slice(8))));
    const kept = await onlyNotice(no.patient);
    expect(kept.message).toContain(String(Number(DAY.slice(8))));
    expect(kept.message).toContain("That day is full");

    const visitor = await person("Visit");
    const row = await insertRow("app_date_requests", {
      patient_id: visitor.id,
      kind: "visit",
      from_date: DAY,
      requested_date: LATER,
    });
    await send("post", "admin", `/api/date-requests/${row.id}/reject`, { note: "Doctor is away" });
    expect(await onlyNotice(visitor)).toMatchObject({
      alert_type: "visit_date",
      category: "appointment",
      title: "Your visit date was not changed",
    });
  });

  test("3. medicine answers reach the patient once", async () => {
    const refill = await person("Refill");
    const row = await insertRow("medication_refill_requests", { patient_id: refill.id });
    for (let i = 0; i < 2; i += 1)
      await send("patch", "admin", `/api/refill-requests/${row.id}`, { status: "approved" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await onlyNotice(refill)).title).toBe("Refill approved");

    const dose = await person("Dose");
    const change = await insertRow("medication_dose_change_requests", {
      patient_id: dose.id,
      medication_id: "1",
      medication_name: MEDICINE,
      current_dose: "500",
      requested_dose: "1000",
    });
    await send("patch", "admin", `/api/dose-change-requests/${change.id}`, { status: "approved" });
    const notice = await onlyNotice(dose);
    expect(notice).toMatchObject({ category: "medicine", title: "Dose change approved" });
    expect(notice.message).toContain(MEDICINE);
    expect(notice.message).not.toContain("undefined");
  });

  test("4. a ready report is saved once, with no test name on the lock screen", async () => {
    const patient = await person("Report");
    const doc = await labReport(patient);
    await withPhone(patient, async (pushes) => {
      await notifyReportReady({ documentId: doc.id });
      expect(pushes).toHaveLength(1);
      expect(JSON.stringify([pushes[0].title, pushes[0].body])).not.toContain("HbA1c");
      expect(pushes[0].data).toMatchObject({ type: "lab_report", category: "lab_report" });
      expect(pushes[0].data.token).toBeTruthy();
    });
    const saved = await onlyNotice(patient);
    expect(saved.message).toContain("HbA1c");
    expect(saved.data).toEqual({ documentId: doc.id });

    const old = await person("OldReport");
    const past = await labReport(old, { doc_date: isoAhead(-30) });
    await notifySyncedReport({ documentId: past.id, caseNo: past.notes.slice(9) });
    expect(await inbox(old)).toHaveLength(0);
    const today = await labReport(old);
    await notifySyncedReport({ documentId: today.id, caseNo: today.notes.slice(9) });
    expect(await inbox(old)).toHaveLength(1);
  });

  test("5. admin off saves nothing, patient off saves without a push, offers need a yes", async () => {
    const patient = await person("Rules");
    const notice = (category) =>
      notifyPatient(patient.id, { kind: "campaign", category, title: category, message: "Text" });
    const api = await patientApi(patient);
    const prefs = `/api/patient/app/notification-prefs/${patient.id}`;
    const choose = (category, push_enabled) => api.put(prefs, { data: { category, push_enabled } });
    await withPhone(patient, async (pushes) => {
      expect(await notice("offer")).toMatchObject({ sent: 0, reason: "not-allowed" });
      expect((await choose("offer", true)).status()).toBe(200);
      expect((await notice("offer")).sent).toBe(1);
      expect((await notice("holiday")).sent).toBe(1);
      await choose("holiday", false);
      expect((await notice("holiday")).sent).toBe(0);
      expect(pushes).toHaveLength(2);
      expect(await inbox(patient)).toHaveLength(4);

      await setCategory("holiday", false, 9001);
      expect(await notice("holiday")).toMatchObject({ id: null, reason: "category-off" });
      expect(await inbox(patient)).toHaveLength(4);
    });
    const { items } = await (await api.get(prefs)).json();
    expect(items.map((i) => i.category)).not.toContain("holiday");
    expect(items.find((i) => i.category === "offer").push_enabled).toBe(true);
    expect((await choose("nonsense", true)).status()).toBe(400);
    await api.dispose();
  });

  test("6. the list filters, pages, and belongs to one patient", async () => {
    const patient = await person("Pages");
    const other = await person("Other");
    await query(
      `INSERT INTO patient_notifications (patient_id, kind, category, title, message)
       SELECT $1, 'campaign', CASE WHEN n % 7 = 0 THEN 'offer' ELSE 'general' END, 'N' || n, 'Text'
         FROM generate_series(1, 35) n`,
      [patient.id],
    );
    const first = (await get(patient)).body;
    expect(first.items).toHaveLength(30);
    expect(first.unread).toBe(35);
    const rest = (await get(patient, `notifications/${patient.id}?before=${first.next}`)).body;
    expect(rest.items.map((i) => i.title)).toEqual(["N5", "N4", "N3", "N2", "N1"]);
    expect(rest.next).toBeNull();
    const offers = (await get(patient, `notifications/${patient.id}?category=offer`)).body;
    expect(offers.items).toHaveLength(5);

    for (const path of ["notifications", "notification-prefs"])
      expect((await get(other, `${path}/${patient.id}`)).status).toBe(403);

    const api = await patientApi(patient);
    const read = await api.post(`/api/patient/app/notifications/${patient.id}/read`, {
      data: { all: true },
    });
    expect(await read.json()).toEqual({ read: 35 });
    await api.dispose();
    expect((await get(patient)).body.unread).toBe(0);
  });
});
