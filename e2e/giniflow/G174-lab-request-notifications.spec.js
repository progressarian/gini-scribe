import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { buildPatient, insertRow, unique } from "../helpers/builders.mjs";
import { query } from "../helpers/db.mjs";
import { patientApi } from "../helpers/patientApi.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { notifyLabApproved } from "../../server/services/patientApp/labNotice.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = unique("G174");
const patients = [];
const isoAhead = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const DAY = isoAhead(45);
const LATER = isoAhead(46);
const TEST_NAME = "HbA1c";

const person = async (label) => {
  const patient = await buildPatient({
    name: `${label} ${tag}`,
    phone: `7${String(Math.random()).slice(2, 11)}`,
  });
  patients.push(patient.id);
  return patient;
};
const labRequest = async (label, collection = "home") => {
  const patient = await person(label);
  const row = await insertRow("lab_test_requests", {
    patient_id: patient.id,
    test_names: [TEST_NAME],
    collection_type: collection,
    preferred_collection_date: DAY,
    address_house: collection === "home" ? "12" : null,
    address_street: collection === "home" ? "Phase 7" : null,
    address_landmark: collection === "home" ? "Park" : null,
    address_pincode: collection === "home" ? "160062" : null,
  });
  return { patient, id: row.id };
};
const dateRequest = async (label) => {
  const patient = await person(label);
  const booking = await insertRow("appointments", {
    patient_id: patient.id,
    file_no: patient.file_no,
    patient_name: patient.name,
    phone: patient.phone,
    doctor_name: "Dr E2E Banshali",
    appointment_date: isoAhead(60),
    status: "scheduled",
    visit_type: "Follow-Up",
    home_collection: true,
    home_collection_date: DAY,
  });
  const row = await insertRow("app_date_requests", {
    patient_id: patient.id,
    kind: "lab",
    appointment_id: booking.id,
    collection: "home",
    from_date: DAY,
    requested_date: LATER,
  });
  return { patient, id: row.id };
};

const inbox = async (patient) => {
  const api = await patientApi(patient);
  const res = await api.get(`/api/patient/app/notifications/${patient.id}`);
  expect(res.status(), await res.text()).toBe(200);
  const { items } = await res.json();
  await api.dispose();
  return items;
};
const onlyNotice = async (patient) => {
  await expect.poll(async () => (await inbox(patient)).length).toBe(1);
  return (await inbox(patient))[0];
};
const post = async (role, url, data) => {
  const res = await (await apiAs(role)).post(url, { data });
  expect(res.status(), await res.text()).toBe(200);
};
const dayText = (iso) => String(Number(iso.slice(8)));

test.describe("G174 the patient is told when a lab request is answered", () => {
  test.afterAll(async () => {
    const mine = `(SELECT id FROM appointments WHERE patient_id = ANY($1))`;
    await query(`DELETE FROM lab_test_requests WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM app_date_requests WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM patient_push_tokens WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM patient_notifications WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM appointment_change_log WHERE appointment_id IN ${mine}`, [
      patients,
    ]).catch(() => {});
  });

  test("1. approving a home collection tells the patient the day", async () => {
    const made = await labRequest("Home");
    await post("lab_admin", `/api/lab-app-requests/${made.id}/approve`, {
      date: LATER,
      note: "Please stay fasting.",
    });
    const notice = await onlyNotice(made.patient);
    expect(notice).toMatchObject({
      alert_type: "lab_request",
      title: "Home collection confirmed",
      status: "pending",
      data: { labRequestId: made.id, status: "approved" },
    });
    expect(notice.message).toContain(dayText(LATER));
    expect(notice.message).toContain("Please stay fasting.");
    expect(notice.data.requestId).toBeUndefined();
  });

  test("2. rejecting tells the patient why, and a failed approval says nothing", async () => {
    const made = await labRequest("Reject");
    const bad = await (
      await apiAs("lab_admin")
    ).post(`/api/lab-app-requests/${made.id}/approve`, { data: { date: isoAhead(-2) } });
    expect(bad.ok()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await inbox(made.patient)).toHaveLength(0);
    await post("reception", `/api/lab-app-requests/${made.id}/reject`, {
      note: "We do not visit this area.",
    });
    const notice = await onlyNotice(made.patient);
    expect(notice.title).toBe("Home collection not possible");
    expect(notice.message).toContain("We do not visit this area.");
  });

  test("3. the Lab Requests page tells the patient about hospital tests", async () => {
    const made = await labRequest("Hospital", "hospital");
    const res = await (
      await apiAs("lab")
    ).patch(`/api/lab-requests/${made.id}`, { data: { status: "approved" } });
    expect(res.status(), await res.text()).toBe(200);
    const notice = await onlyNotice(made.patient);
    expect(notice.title).toBe("Lab tests confirmed");
    expect(notice.message).toContain("Gini Hospital");
    expect(notice.message).toContain(dayText(DAY));
  });

  test("4. a home collection date change is answered in the app, and can be marked read", async () => {
    const yes = await dateRequest("DateYes");
    const no = await dateRequest("DateNo");
    await post("lab_admin", `/api/date-requests/${yes.id}/approve`, {});
    await post("lab_admin", `/api/date-requests/${no.id}/reject`, { note: "That day is full." });
    const moved = await onlyNotice(yes.patient);
    expect(moved).toMatchObject({
      alert_type: "lab_date",
      title: "Your new lab date is confirmed",
    });
    expect(moved.message).toContain(dayText(LATER));
    expect((await onlyNotice(no.patient)).message).toContain("That day is full.");

    const api = await patientApi(yes.patient);
    await api.post(`/api/patient/app/notifications/${yes.patient.id}/read`, {
      data: { ids: [moved.id] },
    });
    await api.dispose();
    expect((await onlyNotice(yes.patient)).status).toBe("read");
  });

  test("5. the phone gets a Firebase push without test names on the lock screen", async () => {
    const patient = await person("Push");
    await insertRow("patient_push_tokens", {
      patient_id: patient.id,
      fcm_token: `native-${tag}`,
      platform: "android",
    });
    const { privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const realFetch = globalThis.fetch;
    const realAccount = process.env.FIREBASE_SERVICE_ACCOUNT;
    const sent = [];
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
      project_id: "e2e",
      client_email: "e2e@example.test",
      private_key: privateKey,
    });
    globalThis.fetch = async (url, init) => {
      sent.push({ url: String(url), body: init.body });
      return Response.json({ access_token: "token", expires_in: 3600 });
    };
    try {
      const result = await notifyLabApproved(
        { id: 77, patient_id: patient.id, collection_type: "home", test_names: [TEST_NAME] },
        { date: DAY, note: "Private note" },
      );
      expect(result.sent).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
      if (realAccount === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT;
      else process.env.FIREBASE_SERVICE_ACCOUNT = realAccount;
    }
    const push = sent.find((s) => s.url.includes("fcm.googleapis.com"));
    const { message } = JSON.parse(push.body);
    expect(message.token).toBe(`native-${tag}`);
    expect(message.notification.title).toBe("Home collection confirmed");
    expect(message.data).toMatchObject({ type: "lab_request", patientId: String(patient.id) });
    expect(push.body).not.toContain(TEST_NAME);
    expect(push.body).not.toContain("Private note");
  });
});
