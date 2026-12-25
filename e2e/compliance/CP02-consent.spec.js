import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, unique } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";

const GRANTED = { care_records: "granted", messages: "granted" };

const registration = (extra = {}) => ({
  name: unique("E2E Consent"),
  age: 40,
  sex: "Male",
  registration: "desk",
  referral_source: { answer_type: "none_self" },
  ...extra,
});

const consentRows = async (patientId) =>
  (await query("SELECT * FROM patient_consents WHERE patient_id = $1 ORDER BY id", [patientId]))
    .rows;

const answer = (api, patientId, data) => api.post(`/api/patients/${patientId}/consents`, { data });

const visitFor = async (patientId, status = "with_pharmacy") =>
  one(
    `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
     VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, $2) RETURNING id`,
    [patientId, status],
  );

test("registration needs an answer for every purpose", async () => {
  const api = await apiAs("reception");
  const body = registration();
  for (const consents of [undefined, { care_records: "granted" }]) {
    const response = await api.post("/api/patients", { data: { ...body, consents } });
    expect(response.status()).toBe(400);
    expect((await response.json()).fields.consent_messages).toBeTruthy();
  }
  expect(await one("SELECT 1 FROM patients WHERE name = $1", [body.name])).toBeNull();
});

test("declining both still registers the patient and keeps who asked", async () => {
  const api = await apiAs("reception");
  const response = await api.post("/api/patients", {
    data: registration({ consents: { care_records: "declined", messages: "declined" } }),
  });
  const patient = await response.json();
  expect(response.ok(), patient.error).toBe(true);
  const rows = await consentRows(patient.id);
  expect(rows.map((r) => r.status)).toEqual(["declined", "declined"]);
  expect(rows.every((r) => r.captured_by && r.notice_version)).toBe(true);
});

test("answers are added to a history that can't be rewritten", async () => {
  const api = await apiAs("reception");
  const patient = await buildPatient();
  expect((await answer(api, patient.id, { messages: "withdrawn" })).status()).toBe(409);
  expect((await answer(api, patient.id, GRANTED)).ok()).toBe(true);
  const after = await (await answer(api, patient.id, { messages: "withdrawn" })).json();
  expect(after.current.messages.status).toBe("withdrawn");
  expect(after.current.care_records.status).toBe("granted");
  expect(after.history).toHaveLength(3);
  expect((await answer(api, patient.id, {})).status()).toBe(400);
  expect((await answer(api, patient.id, { messages: "maybe" })).status()).toBe(400);
  await expect(
    query("UPDATE patient_consents SET status = 'granted' WHERE patient_id = $1", [patient.id]),
  ).rejects.toThrow(/append-only/);
});

test("a declined patient isn't sent the medicine card; others are unaffected", async () => {
  const api = await apiAs("admin");
  const declined = await buildPatient();
  const unasked = await buildPatient();
  await query("UPDATE patients SET phone = '9000012345' WHERE id = ANY($1)", [
    [declined.id, unasked.id],
  ]);
  await answer(api, declined.id, { care_records: "granted", messages: "declined" });
  const send = async (patientId) => {
    const visit = await visitFor(patientId);
    return api.post(`/api/giniflow/stations/pharmacy/${visit.id}/send-card`, { data: {} });
  };
  const refused = await send(declined.id);
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error).toContain("declined messages");
  expect((await send(unasked.id)).ok()).toBe(true);
});

test("check-in goes through without WhatsApp when messages are declined", async () => {
  const api = await apiAs("reception");
  const patient = await buildPatient();
  await query("UPDATE patients SET phone = '9000012346' WHERE id = $1", [patient.id]);
  const type = await one("SELECT id FROM flow_visit_types ORDER BY id LIMIT 1");
  const step = await one("SELECT id, name FROM flow_step_catalog ORDER BY id LIMIT 1");
  const body = {
    patient_id: patient.file_no,
    patient_db_id: patient.id,
    patient_name: patient.name,
    patient_phone: "9000012346",
    visit_type_id: type.id,
    send_whatsapp: true,
    journey_steps: [{ step_catalog_id: step.id, step_name: step.name, planned_duration_min: 5 }],
  };
  await answer(api, patient.id, { care_records: "granted", messages: "declined" });
  const response = await api.post("/api/flow/checkin", { data: body });
  const result = await response.json();
  expect(response.status(), result.error).toBe(201);
  expect(result.whatsapp_sent).toBe(false);
  expect(result.whatsapp_refused).toBe(true);
});

test("the patient page shows, records and withdraws consent", async ({ page }) => {
  const patient = await buildPatient();
  await loginAs(page, "admin");
  await page.addInitScript(
    (id) => window.sessionStorage.setItem("gini_active_patient", String(id)),
    patient.id,
  );
  const panel = page.getByRole("region", { name: "Privacy consent" });
  await gotoReady(page, "/dashboard", () => panel);
  await expect(panel.getByText("Not recorded")).toHaveCount(2);

  await panel.getByRole("button", { name: "Record answers" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(patient.name);
  await dialog.getByRole("button", { name: "Save answers" }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(2);
  for (const radio of await dialog.getByLabel("Agreed").all()) await radio.check();
  await dialog.getByRole("button", { name: "Save answers" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByText("Agreed", { exact: true })).toHaveCount(2);

  await panel.getByRole("button", { name: "Withdraw messages consent" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw consent" }).click();
  await expect(panel.getByText("Withdrawn", { exact: true })).toBeVisible();
  expect((await consentRows(patient.id)).at(-1).status).toBe("withdrawn");
  await page.screenshot({ path: "e2e/.artifacts/consent-panel.png", fullPage: true });
});

test("reception can ask an arriving patient who was never asked", async ({ page }) => {
  const patient = await buildPatient();
  await visitFor(patient.id, "checked_in");
  await loginAs(page, "reception");
  const row = page.locator(".ar-row", { hasText: patient.name });
  await gotoReady(page, "/giniflow/station/reception", () => row);
  await row.getByRole("button", { name: "Consent not recorded" }).click();
  const dialog = page.getByRole("dialog");
  for (const radio of await dialog.getByLabel("Declined").all()) await radio.check();
  await page.screenshot({ path: "e2e/.artifacts/consent-dialog.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByRole("button", { name: "Save answers" })).toBeInViewport();
  await page.screenshot({ path: "e2e/.artifacts/consent-dialog-phone.png" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await dialog.getByRole("button", { name: "Save answers" }).click();
  await expect(row.getByRole("button", { name: "Consent not recorded" })).toHaveCount(0);
});

test("the registration form asks for both answers before saving", async ({ page }) => {
  await loginAs(page, "admin");
  const form = page.getByRole("region", { name: "Privacy consent" });
  await gotoReady(page, "/patient", () => form);
  await page.getByPlaceholder("Rajinder Singh").fill(unique("E2E Form"));
  await page.getByRole("button", { name: "Save & Continue" }).click();
  await expect(form.getByRole("alert")).toHaveCount(2);
  await expect(form.getByRole("link", { name: "Open the privacy notice" })).toHaveAttribute(
    "href",
    "/privacy.html",
  );
  for (const radio of await form.getByLabel("Agreed").all()) await radio.check();
  await expect(form.getByRole("alert")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await form.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "e2e/.artifacts/consent-form-phone.png" });
});

test("a patient under 18 needs a parent or guardian to answer", async () => {
  const api = await apiAs("reception");
  const child = registration({ age: 9, consents: GRANTED });
  const alone = await api.post("/api/patients", { data: child });
  expect(alone.status()).toBe(400);
  expect((await alone.json()).fields.consent_given_by).toContain("under 18");

  const guardian = { given_by: "guardian", guardian_name: "Asha Rani" };
  const noRelation = await api.post("/api/patients", {
    data: { ...child, consents: { ...GRANTED, ...guardian } },
  });
  expect((await noRelation.json()).fields.consent_guardian_relation).toBeTruthy();

  const saved = await api.post("/api/patients", {
    data: { ...child, consents: { ...GRANTED, ...guardian, guardian_relation: "Mother" } },
  });
  const patient = await saved.json();
  expect(saved.ok(), patient.error).toBe(true);
  expect((await consentRows(patient.id)).every((r) => r.guardian_name === "Asha Rani")).toBe(true);

  expect((await answer(api, patient.id, GRANTED)).status()).toBe(400);
  expect((await answer(api, patient.id, { messages: "withdrawn" })).ok()).toBe(true);
});

test("the questions can be read in Punjabi and a child's guardian is asked for", async ({
  page,
}) => {
  const child = await buildPatient({ age: 8 });
  await loginAs(page, "admin");
  await page.addInitScript(
    (id) => window.sessionStorage.setItem("gini_active_patient", String(id)),
    child.id,
  );
  const panel = page.getByRole("region", { name: "Privacy consent" });
  await gotoReady(page, "/dashboard", () => panel);
  await panel.getByRole("button", { name: "Record answers" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "ਪੰਜਾਬੀ" }).click();
  await expect(dialog.getByRole("link", { name: "Open the privacy notice" })).toHaveAttribute(
    "href",
    "/privacy-pa.html",
  );
  await expect(dialog.getByLabel("Parent or guardian", { exact: true })).toBeChecked();
  for (const radio of await dialog.getByLabel("Agreed").all()) await radio.check();
  await dialog.getByRole("button", { name: "Save answers" }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(2);
  await dialog.getByLabel("Parent or guardian's name").fill("Asha Rani");
  await dialog.getByLabel("Relation to the patient").selectOption("Mother");
  await page.screenshot({ path: "e2e/.artifacts/consent-guardian.png" });
  await dialog.getByRole("button", { name: "Save answers" }).click();
  await expect(panel.getByText("answered by Asha Rani (Mother)").first()).toBeVisible();
});
