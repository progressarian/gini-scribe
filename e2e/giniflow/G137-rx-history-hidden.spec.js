import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const { buildPrescriptionHtml } = await import("../../server/templates/prescriptionTemplate.js");
const { buildPrescriptionRenderHtml } =
  await import("../../server/services/prescriptionHtmlPdf.js");
const { getConsult } = await import("../../server/services/giniflow/doctorStation.js");

const hidden = CONSULTANTS.beant;
const shown = CONSULTANTS.rahul;
const NOTE = ["Diagnosis", "TYPE 2 DM", "", "PAST H/O", "STENT IN 2012", "", "TREATMENT :"].join(
  "\r\n",
);
const REFERRAL = { type: "referral", specialty: "Cardiology", reason: "Chest pain on exertion" };

let patient;
let appointment;
let visit;

const render = (doctor, extra = {}) =>
  buildPrescriptionRenderHtml({
    patient: { id: patient.id, name: patient.name, age: 60, sex: "Male" },
    doctor: { name: doctor },
    activeDx: [{ label: "Type 2 DM", since_year: "2008", status: "Present" }],
    complaints: ["Breathlessness"],
    referrals: [REFERRAL],
    ...extra,
  });

test.describe.serial("G137 a doctor's prescription can leave clinical history off", () => {
  test.beforeAll(async () => {
    patient = await buildPatient();
    appointment = (
      await one(
        `INSERT INTO appointments (patient_id, patient_name, appointment_date, doctor_name, status, healthray_clinical_notes)
         VALUES ($1, $2, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, $3, 'checkedin', $4) RETURNING id`,
        [patient.id, patient.name, hidden.name, NOTE],
      )
    ).id;
    visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date, appointment_id, assigned_doctor_id, current_status)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, $2, $3, 'with_doctor') RETURNING id`,
        [patient.id, appointment, hidden.id],
      )
    ).id;
    await query(`UPDATE doctors SET rx_hide_history = false WHERE id = ANY($1)`, [
      [hidden.id, shown.id],
    ]);
  });

  test.afterAll(async () => {
    await query(`UPDATE doctors SET rx_hide_history = false WHERE id = $1`, [hidden.id]);
    if (visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [visit]);
    if (patient) {
      await query(`DELETE FROM appointments WHERE patient_id = $1`, [patient.id]);
      await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
    }
  });

  test("1. only an admin switches it on, with a true or false value", async () => {
    const doctorApi = await apiAs("beant");
    const adminApi = await apiAs("admin");
    try {
      const refused = await doctorApi.patch(`/api/doctors/${hidden.id}`, {
        data: { rx_hide_history: true },
      });
      expect(refused.status()).toBe(403);
      const invalid = await adminApi.patch(`/api/doctors/${hidden.id}`, {
        data: { rx_hide_history: "yes" },
      });
      expect(invalid.status()).toBe(400);
      const saved = await adminApi.patch(`/api/doctors/${hidden.id}`, {
        data: { rx_hide_history: true },
      });
      expect(saved.status()).toBe(200);
      expect((await saved.json()).rx_hide_history).toBe(true);
      const list = await (await adminApi.get("/api/doctors")).json();
      expect(list.find((d) => d.id === hidden.id).rx_hide_history).toBe(true);
      expect(list.find((d) => d.id === shown.id).rx_hide_history).toBe(false);
    } finally {
      await doctorApi.dispose();
      await adminApi.dispose();
    }
  });

  test("2. written, HealthRay and diagnosis history all stay off that doctor's print", async () => {
    for (const extra of [{ history: "Written by the doctor" }, {}, { hideHistory: false }]) {
      const html = await render(hidden.name, extra);
      expect(html).not.toContain("Clinical history");
      expect(html).not.toContain("Written by the doctor");
      expect(html).not.toContain("STENT IN 2012");
      expect(html).toContain("Breathlessness");
      expect(html).toContain(">Diagnosis<");
      expect(html).toContain("Chest pain on exertion");
    }
    const spelled = await render(hidden.name.replace("Dr ", "Dr. "), { history: "Written" });
    expect(spelled).not.toContain("Clinical history");
  });

  test("3. another doctor's print keeps the history", async () => {
    const html = await render(shown.name, { history: "Written by the doctor" });
    expect(html).toContain("Clinical history");
    expect(html).toContain("Written by the doctor");
    expect(await render(shown.name)).toContain("STENT IN 2012");
  });

  test("4. a new-patient workup keeps allergies and examination but no history", async () => {
    const data = {
      patient: { name: "Workup Patient" },
      doctor: { name: hidden.name },
      workup: {
        history: { complaints: "Fatigue for 3 months" },
        allergy: { allergy_status: "known", allergy_note: "Sulfa" },
        exam: { head_neck: { acanthosis: { value: "2" } } },
      },
    };
    const html = buildPrescriptionHtml({ ...data, hideHistory: true });
    expect(html).not.toContain(">History</div>");
    expect(html).not.toContain("Fatigue for 3 months");
    expect(html).toContain(">Allergies</div>");
    expect(html).toContain("Known — Sulfa");
    expect(html).toContain(">Examination</div>");
    expect(buildPrescriptionHtml(data)).toContain("Fatigue for 3 months");
  });

  test("5. the consult screen says whether history prints", async ({ page }) => {
    expect((await getConsult(visit, getPool())).historyOnRx).toBe(false);
    await loginAs(page, "admin");
    const section = () => page.locator("#s-complaints");
    await gotoReady(page, `/giniflow/station/doctor/${visit}`, section);
    await expect(section()).toContainText("not printed on the prescription");
    await query(`UPDATE doctors SET rx_hide_history = false WHERE id = $1`, [hidden.id]);
    expect((await getConsult(visit, getPool())).historyOnRx).toBe(true);
    await page.reload();
    await expect(section()).toContainText("printed on the prescription under the complaints");
  });
});
