import { test, expect } from "@playwright/test";
import { anonymousApi, apiAs } from "../helpers/auth.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { one } from "../helpers/db.mjs";
import { patientApi } from "../helpers/patientApi.mjs";

const documentFor = (patientId) =>
  insertRow("documents", { patient_id: patientId, doc_type: "other", title: "E2E report" });

const distinctPhone = () => `7${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

test("capital letters in an address don't get past the login or the role check", async () => {
  const patient = await buildPatient();
  const anonymous = await anonymousApi();
  for (const url of [
    `/api/patients/${patient.id}`,
    `/api/Patients/${patient.id}`,
    `/api/PATIENTS/${patient.id}/Consents`,
  ]) {
    expect((await anonymous.get(url)).status(), url).toBe(401);
  }
  const upper = await anonymous.get(`/API/patients/${patient.id}`);
  expect(await upper.text()).not.toContain(patient.name);

  const reception = await apiAs("reception");
  expect((await reception.get("/api/Patient-Blocks")).status()).toBe(403);
  expect((await reception.get("/api/Privacy/Requests")).status()).toBe(403);
});

test("an app patient can't list, read or change anyone else's record", async () => {
  const me = await buildPatient({ phone: distinctPhone() });
  const other = await buildPatient({ phone: distinctPhone() });
  const theirs = await documentFor(other.id);
  const api = await patientApi(me);
  const refused = [
    ["get", "/api/patients?q=E2E"],
    ["get", `/api/patients/${other.id}`],
    ["get", `/api/patients/${me.id}`],
    ["put", `/api/patients/${other.id}`, { name: "CHANGED" }],
    ["get", `/api/visit/${other.id}`],
    ["get", `/api/patients/${other.id}/lab-requests`],
    ["get", `/api/patients/${other.id}/care-team`],
    ["post", `/api/patients/${other.id}/documents`, { doc_type: "other", title: "x" }],
    ["get", `/api/documents/${theirs.id}`],
    ["get", `/api/documents/${theirs.id}/stream`],
    ["delete", `/api/documents/${theirs.id}`],
    ["post", "/api/lab-requests", { patient_id: other.id, test_names: ["HbA1c"] }],
    ["post", "/api/ai/agent", { scribePatientId: other.id, message: "ok" }],
    ["post", "/api/ai/bulk-log", { scribePatientId: other.id, kind: "food", items: [{}] }],
    ["post", "/api/ai/bulk-log", { scribePatientId: me.id, document_id: theirs.id, items: [{}] }],
    ["get", "/api/lab-requests"],
    ["get", "/api/ai/deepgram-key"],
    ["get", "/api/Patients?q=E2E"],
  ];
  for (const [method, url, data] of refused) {
    const response = await api[method](url, data ? { data } : undefined);
    expect(response.status(), `${method} ${url}`).toBe(403);
  }
  const { name } = await one("SELECT name FROM patients WHERE id = $1", [other.id]);
  expect(name).toBe(other.name);
  expect(await one("SELECT 1 AS kept FROM documents WHERE id = $1", [theirs.id])).toBeTruthy();
});

test("the app still works for the patient and their linked family", async () => {
  const phone = distinctPhone();
  const me = await buildPatient({ phone });
  const family = await buildPatient({ phone: `+91${phone}` });
  const api = await patientApi(me);
  for (const { id } of [me, family]) {
    const created = await api.post(`/api/patients/${id}/documents`, {
      data: { doc_type: "other", title: "From the app", source: "patient_upload" },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const document = await created.json();
    expect((await api.get(`/api/documents/${document.id}`)).ok()).toBe(true);
    expect((await api.get(`/api/patients/${id}/lab-requests`)).ok()).toBe(true);
    expect((await api.get(`/api/patients/${id}/care-team`)).ok()).toBe(true);
    expect((await api.get(`/api/patient/app/clinical/${id}`)).ok()).toBe(true);
    const push = await api.post("/api/push-tokens", {
      data: { patient_id: id, fcm_token: `e2e-${id}` },
    });
    expect(push.ok()).toBe(true);
    const agent = await api.post("/api/ai/agent", { data: { scribePatientId: id } });
    expect([400, 503]).toContain(agent.status());
    expect((await api.delete(`/api/documents/${document.id}`)).ok()).toBe(true);
  }
  expect((await api.get("/api/patient/auth/me")).ok()).toBe(true);
});

test("addresses the app no longer uses need a login; today's app calls stay open", async () => {
  const patient = await buildPatient();
  const anonymous = await anonymousApi();
  const base = `/api/patients/${patient.id}`;
  expect((await anonymous.get(`${base}/appointments`)).status()).toBe(401);
  for (const path of [
    "conversations/ensure",
    "side-effects/notify",
    "appointments/1/pre-visit-compliance",
  ]) {
    expect((await anonymous.post(`${base}/${path}`, { data: {} })).status(), path).toBe(401);
  }
  expect((await anonymous.get(`${base}/care-team`)).status()).toBe(200);
});

test("the old test phone number no longer opens other patients", async () => {
  const tester = await buildPatient({ phone: "9999999001" });
  const other = await buildPatient({ phone: distinctPhone() });
  const api = await patientApi(tester);
  expect((await api.get(`/api/patient/app/clinical/${other.id}`)).status()).toBe(403);
  expect((await api.get("/api/patient/app/dev/patients")).status()).toBe(403);
});
