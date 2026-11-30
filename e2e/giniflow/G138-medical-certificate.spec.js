import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { closePdfViewer, pdfViewer } from "../helpers/pdfViewer.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const { certificateDraft } = await import("../../shared/medicalCertificate.js");
const { buildMedicalCertificateHtml } =
  await import("../../server/templates/medicalCertificateTemplate.js");

const tag = newTag();
const doctorId = CONSULTANTS.banshali.id;
const REGISTRATION = `PMC-${tag}`;
let ids;
let made;
let other;
let issued;

const base = (patient = made.patient) => `/api/visit/${patient}/medical-certificates`;
const sickLeave = (extra = {}) => ({
  visitId: made.visit,
  type: "sick_leave",
  title: "Medical certificate — sick leave",
  body: `Rest advised ${tag}.`,
  diagnosis: "Viral fever",
  fromDate: "2026-11-30",
  toDate: "2026-12-02",
  ...extra,
});
const rows = async () =>
  (await query(`SELECT * FROM medical_certificates WHERE patient_id = $1`, [made.patient])).rows;

test.describe.serial("G138 a consultant issues a medical certificate", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Cert", { healthray: false });
    other = await extraVisit(ids, "Certother", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
      made.visit,
    ]);
    await query(`UPDATE patients SET aadhaar = $2, address = 'Phase 8, Mohali' WHERE id = $1`, [
      made.patient,
      "999988887777",
    ]);
    await query(
      `INSERT INTO diagnoses (patient_id, diagnosis_id, label, status, is_active)
       VALUES ($1, 'viral_fever', 'Viral fever', 'Present', true)`,
      [made.patient],
    );
    await query(`UPDATE doctors SET license_no = NULL WHERE id = $1`, [doctorId]);
  });

  test.afterAll(async () => {
    for (const visit of [made, other].filter(Boolean)) {
      await query(`DELETE FROM medical_certificates WHERE patient_id = $1`, [visit.patient]);
      await query(`DELETE FROM diagnoses WHERE patient_id = $1`, [visit.patient]);
    }
    await query(`UPDATE doctors SET license_no = NULL WHERE id = $1`, [doctorId]);
    await tearDown(ids);
  });

  test("1. the templates fill the patient, diagnosis and dates, and leave a blank diagnosis out", () => {
    const details = {
      patient: { name: "Asha", age: 40, sex: "Female", fileNo: "P_1" },
      diagnosis: "Viral fever",
      visitDate: "2026-11-30",
      fromDate: "2026-11-30",
      toDate: "2026-12-02",
      resumeDate: "2026-12-03",
    };
    expect(certificateDraft("sick_leave", details).body).toBe(
      "This is to certify that Asha, 40 years, female, File No. P_1, was examined by me on 30 November 2026.\n\nDiagnosis: Viral fever.\n\nThe patient is advised rest and leave from work from 30 November 2026 to 2 December 2026 (3 days).",
    );
    expect(certificateDraft("fitness", details).body).toContain(
      "medically fit to resume work from 3 December 2026",
    );
    expect(certificateDraft("sick_leave", { ...details, diagnosis: " " }).body).not.toContain(
      "Diagnosis",
    );
    expect(certificateDraft("custom", details).body).toBe("");

    const html = buildMedicalCertificateHtml({
      certificate: { number: "MC-1", title: "T", body: "<script>x</script>", issuedOn: null },
      patient: { name: "Asha", aadhaar: "999988887777" },
      doctor: { name: "Dr Sample", registrationNumber: "R-9" },
    });
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>x");
    expect(html).toContain("Reg. No. R-9");
    expect(html).not.toContain("999988887777");
  });

  test("2. nothing can be issued until the registration number is recorded by an admin", async () => {
    const doctor = await apiAs("banshali");
    const context = await (await doctor.get(`${base()}?visitId=${made.visit}`)).json();
    expect(context).toMatchObject({ canIssue: false, diagnosis: "Viral fever" });
    expect(context.blockedReason).toMatch(/registration number/i);
    const refused = await doctor.post(base(), { data: sickLeave() });
    expect(refused.status()).toBe(409);

    expect((await doctor.get(`/api/doctors/${doctorId}/letterhead`)).status()).toBe(403);
    const admin = await apiAs("admin");
    const saved = await admin.patch(`/api/doctors/${doctorId}`, {
      data: { license_no: REGISTRATION },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    const letterhead = await (await admin.get(`/api/doctors/${doctorId}/letterhead`)).json();
    expect(letterhead.license_no).toBe(REGISTRATION);
    expect(await rows()).toHaveLength(0);
  });

  test("3. only the patient's consultant can issue, with complete and honest details", async () => {
    for (const role of ["admin", "rahul", "nurse"]) {
      const api = await apiAs(role);
      const res = await api.post(base(), { data: sickLeave() });
      expect(res.status(), role).toBe(403);
    }
    const doctor = await apiAs("banshali");
    for (const data of [
      sickLeave({ toDate: null }),
      sickLeave({ toDate: "2026-11-01" }),
      sickLeave({ body: "  " }),
      sickLeave({ type: "fitness" }),
      sickLeave({ doctorName: "Someone else" }),
    ]) {
      expect((await doctor.post(base(), { data })).status()).toBe(400);
    }
    expect((await doctor.post(base(other.patient), { data: sickLeave() })).status()).toBe(404);
    expect(await rows()).toHaveLength(0);
  });

  test("4. an issued certificate is saved with its own identity snapshot, printable and audited", async () => {
    const doctor = await apiAs("banshali");
    const res = await doctor.post(base(), { data: sickLeave() });
    expect(res.status(), await res.text()).toBe(201);
    issued = await res.json();
    expect(issued.number).toMatch(/^MC-\d{4}-\d{6}$/);

    const [row] = await rows();
    expect(row.doctor_snapshot).toMatchObject({
      name: CONSULTANTS.banshali.name,
      registrationNumber: REGISTRATION,
    });
    expect(row.patient_snapshot.address).toBe("Phase 8, Mohali");
    expect(JSON.stringify(row.patient_snapshot)).not.toContain("999988887777");

    const pdf = await doctor.get(`${base()}/${issued.id}/pdf`);
    expect(pdf.status(), await pdf.text()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
    expect((await doctor.get(`${base(other.patient)}/${issued.id}/pdf`)).status()).toBe(404);

    const { rows: audit } = await query(
      `SELECT action FROM audit_log WHERE entity_type = 'medical_certificate' AND entity_id = $1
        ORDER BY id`,
      [issued.id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "medical_certificate_issued",
      "medical_certificate_printed",
    ]);
  });

  test("5. a blocked patient gets no certificate", async () => {
    await query(`UPDATE patients SET is_blocked = true WHERE id = $1`, [made.patient]);
    try {
      const doctor = await apiAs("banshali");
      expect((await doctor.post(base(), { data: sickLeave() })).ok()).toBe(false);
      expect(await rows()).toHaveLength(1);
    } finally {
      await query(`UPDATE patients SET is_blocked = false WHERE id = $1`, [made.patient]);
    }
  });

  test("6. on screen: issue a fitness certificate after finalize, and reopen an earlier one", async ({
    page,
  }) => {
    await query(`UPDATE giniflow_visits SET current_status = 'rx_pending' WHERE id = $1`, [
      made.visit,
    ]);
    await loginAs(page, "banshali");
    const section = () => page.locator("#s-certificate");
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () =>
      section().getByRole("button", { name: "Issue certificate" }),
    );
    await expect(section()).toContainText(issued.number);

    await section().getByLabel("Fitness to resume").check();
    await expect(section().getByRole("button", { name: "Issue certificate" })).toBeDisabled();
    await section().getByLabel("Fit to resume from").fill("2026-12-03");
    await expect(section().getByLabel(/^Certificate text/)).toHaveValue(
      /medically fit to resume work from 3 December 2026/,
    );

    await section()
      .getByLabel(/^Certificate text/)
      .fill(`Typed by the doctor ${tag}`);
    await page.getByRole("button", { name: "← Patients" }).click();
    await expect(page.getByText("a medical certificate is written but not issued")).toBeVisible();
    await page.getByRole("button", { name: "Keep editing" }).click();

    await section().getByRole("button", { name: "Issue certificate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Issue certificate" }).click();
    await expect(pdfViewer(page)).toBeVisible();
    await closePdfViewer(page);
    await expect(section().getByRole("listitem")).toHaveCount(2);

    await section()
      .getByRole("button", { name: `View or print certificate ${issued.number}` })
      .click();
    await expect(pdfViewer(page)).toBeVisible();
    await closePdfViewer(page);
    expect((await rows()).map((r) => r.body)).toContain(`Typed by the doctor ${tag}`);
  });
});
