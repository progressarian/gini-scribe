import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

const doctor = CONSULTANTS.rahul;
const PDF = [
  "%PDF-1.4",
  "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
  "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj",
  "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj",
  "trailer<</Root 1 0 R>>",
  "%%EOF",
].join("\n");

let patient;
let other;
let visit;
const made = {};

const addDoc = async (owner, daysAgo, source, extra = {}) =>
  (
    await one(
      `INSERT INTO documents (patient_id, doc_type, title, file_name, doc_date, source,
                              storage_path, file_url, extracted_data)
       VALUES ($1, $2, 'Prescription', 'rx.pdf',
               (NOW() AT TIME ZONE 'Asia/Kolkata')::date - $3::int, $4, $5, $6, $7::jsonb)
       RETURNING id`,
      [
        owner,
        extra.docType || "prescription",
        daysAgo,
        source,
        extra.storagePath === undefined ? "patients/test/rx.pdf" : extra.storagePath,
        extra.fileUrl || null,
        JSON.stringify(extra.data || {}),
      ],
    )
  ).id;

const panel = (page) => page.getByRole("region", { name: "🗂 Previous prescriptions" });

test.describe.serial("G143 the doctor station lists the patient's previous prescriptions", () => {
  test.beforeAll(async () => {
    patient = await buildPatient();
    other = await buildPatient();
    visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date, assigned_doctor_id, current_status)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, $2, 'with_doctor') RETURNING id`,
        [patient.id, doctor.id],
      )
    ).id;
    made.gini = await addDoc(patient.id, 30, "visit", { data: { doctor: { name: doctor.name } } });
    made.healthray = await addDoc(patient.id, 90, "healthray", {
      storagePath: null,
      fileUrl: "https://example.invalid/rx.pdf",
    });
    await addDoc(patient.id, 0, "visit");
    await addDoc(patient.id, 40, "opd_upload");
    await addDoc(patient.id, 50, "visit", { storagePath: null });
    await addDoc(patient.id, 60, "visit", { docType: "lab_report" });
    await addDoc(other.id, 20, "visit");
  });

  test.afterAll(async () => {
    if (visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [visit]);
    for (const p of [patient, other].filter(Boolean)) {
      await query(`DELETE FROM documents WHERE patient_id = $1`, [p.id]);
      await query(`DELETE FROM patients WHERE id = $1`, [p.id]);
    }
  });

  test("1. only earlier issued prescriptions of this patient, newest first", async () => {
    const api = await apiAs("admin");
    const reception = await apiAs("reception");
    try {
      const res = await api.get(`/api/giniflow/stations/doctor/${visit}/prescriptions`);
      expect(res.status()).toBe(200);
      const { prescriptions } = await res.json();
      expect(prescriptions.map((p) => p.id)).toEqual([made.gini, made.healthray]);
      expect(prescriptions[0].doctorName).toBe(doctor.name);
      expect(prescriptions[1].doctorName).toBeNull();
      const refused = await reception.get(`/api/giniflow/stations/doctor/${visit}/prescriptions`);
      expect(refused.status()).toBe(403);
    } finally {
      await api.dispose();
      await reception.dispose();
    }
  });

  test("2. the consult screen views and prints one from the list", async ({ page }) => {
    const asked = [];
    await page.route("**/api/documents/*/stream", (route) => {
      asked.push(route.request().url());
      return route.fulfill({ status: 200, contentType: "application/pdf", body: PDF });
    });
    await loginAs(page, "admin");
    await gotoReady(page, `/giniflow/station/doctor/${visit}`, () => panel(page));
    await expect(panel(page).getByRole("row")).toHaveCount(3);
    await expect(panel(page)).toContainText(doctor.name);
    await expect(panel(page)).toContainText("HealthRay");

    await panel(page)
      .getByRole("button", { name: /^View prescription/ })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(patient.name);
    await expect(dialog.getByRole("button", { name: "Print" })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);

    await panel(page)
      .getByRole("button", { name: /^Print prescription/ })
      .last()
      .click();
    await expect(page.locator("iframe.pdf-print-frame")).toHaveCount(1);
    expect(asked.at(-1)).toContain(`/api/documents/${made.healthray}/stream`);
  });

  test("3. the draft print button still prints", async ({ page }) => {
    await page.route("**/api/giniflow/stations/rx/*/print", (route) =>
      route.fulfill({ status: 200, contentType: "application/pdf", body: PDF }),
    );
    await loginAs(page, "admin");
    await gotoReady(page, `/giniflow/station/doctor/${visit}`, () => panel(page));
    await page.getByRole("button", { name: `Print ${patient.name}'s prescription` }).click();
    await expect(page.locator("iframe.pdf-print-frame")).toHaveCount(1);
  });

  test("4. a file that cannot be read says so", async ({ page }) => {
    await page.route("**/api/documents/*/stream", (route) =>
      route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: "No file attached" }),
      }),
    );
    await loginAs(page, "admin");
    await gotoReady(page, `/giniflow/station/doctor/${visit}`, () => panel(page));
    await panel(page)
      .getByRole("button", { name: /^View prescription/ })
      .first()
      .click();
    await expect(page.getByText("No file attached")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
