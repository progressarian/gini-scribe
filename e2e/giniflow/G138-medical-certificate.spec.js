import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { closePdfViewer, pdfViewer } from "../helpers/pdfViewer.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const { buildMedicalCertificateHtml } =
  await import("../../server/templates/medicalCertificateTemplate.js");

const tag = newTag();
const doctorId = CONSULTANTS.banshali.id;
let ids;
let made;
let other;
let issued;

const base = (patient = made.patient) => `/api/visit/${patient}/medical-certificates`;
const certificate = (extra = {}) => ({
  visitId: made.visit,
  body: `Rest advised for three days ${tag}.`,
  ...extra,
});
const rows = async () =>
  (await query(`SELECT * FROM medical_certificates WHERE patient_id = $1`, [made.patient])).rows;

test.describe.serial("G138 a consultant types and prints a medical certificate", () => {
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
    await query(`UPDATE doctors SET license_no = NULL WHERE id = $1`, [doctorId]);
  });

  test.afterAll(async () => {
    for (const visit of [made, other].filter(Boolean)) {
      await query(`DELETE FROM medical_certificates WHERE patient_id = $1`, [visit.patient]);
    }
    await tearDown(ids);
  });

  test("1. the print carries the typed text and room to sign, escaped and without Aadhaar", () => {
    const html = buildMedicalCertificateHtml({
      certificate: { number: "MC-1", title: "T", body: "<script>x</script>", issuedOn: null },
      patient: { name: "Asha", aadhaar: "999988887777" },
      doctor: { name: "Dr Sample" },
    });
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>x");
    expect(html).toContain("Signature &amp; stamp");
    expect(html).not.toContain("Reg. No.");
    expect(html).not.toContain("999988887777");
  });

  test("2. a consultant with no registration number on record can still print one", async () => {
    const doctor = await apiAs("banshali");
    const context = await (await doctor.get(`${base()}?visitId=${made.visit}`)).json();
    expect(context).toMatchObject({ canIssue: true, blockedReason: null, certificates: [] });
  });

  test("3. only the patient's consultant can save one, with text and nothing forged", async () => {
    for (const role of ["admin", "rahul", "nurse"]) {
      const api = await apiAs(role);
      const res = await api.post(base(), { data: certificate() });
      expect(res.status(), role).toBe(403);
    }
    const doctor = await apiAs("banshali");
    for (const data of [
      certificate({ body: "  " }),
      certificate({ body: "x".repeat(4001) }),
      certificate({ doctorName: "Someone else" }),
    ]) {
      expect((await doctor.post(base(), { data })).status()).toBe(400);
    }
    expect((await doctor.post(base(other.patient), { data: certificate() })).status()).toBe(404);
    expect(await rows()).toHaveLength(0);
  });

  test("4. a certificate is saved with its own identity snapshot, printable and audited", async () => {
    const doctor = await apiAs("banshali");
    const res = await doctor.post(base(), { data: certificate() });
    expect(res.status(), await res.text()).toBe(201);
    issued = await res.json();
    expect(issued.number).toMatch(/^MC-\d{4}-\d{6}$/);

    const [row] = await rows();
    expect(row.body).toBe(certificate().body);
    expect(row.doctor_snapshot).toMatchObject({
      name: CONSULTANTS.banshali.name,
      registrationNumber: null,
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
      expect((await doctor.post(base(), { data: certificate() })).ok()).toBe(false);
      expect(await rows()).toHaveLength(1);
    } finally {
      await query(`UPDATE patients SET is_blocked = false WHERE id = $1`, [made.patient]);
    }
  });

  test("6. on screen: type, print after finalize, and reopen an earlier one", async ({ page }) => {
    await query(`UPDATE giniflow_visits SET current_status = 'rx_pending' WHERE id = $1`, [
      made.visit,
    ]);
    await loginAs(page, "banshali");
    const section = () => page.locator("#s-certificate");
    const print = () => section().getByRole("button", { name: "🖨 Save & print certificate" });
    const text = () => section().getByLabel(/^Certificate text/);
    const rendered = () => pdfViewer(page).locator("canvas.pdf-js-page").first();
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, print);
    await expect(section()).toContainText(issued.number);
    await expect(print()).toBeDisabled();

    await text().fill(`Typed by the doctor ${tag}`);
    await page.getByRole("button", { name: "← Patients" }).click();
    await expect(page.getByText("a medical certificate is typed but not printed")).toBeVisible();
    await page.getByRole("button", { name: "Keep editing" }).click();

    await print().click();
    await expect(rendered()).toBeVisible({ timeout: 30000 });
    await closePdfViewer(page);
    await expect(section().getByRole("listitem")).toHaveCount(2);
    await expect(text()).toHaveValue("");

    await section()
      .getByRole("button", { name: `View or print certificate ${issued.number}` })
      .click();
    await expect(rendered()).toBeVisible({ timeout: 30000 });
    await closePdfViewer(page);
    expect((await rows()).map((r) => r.body)).toContain(`Typed by the doctor ${tag}`);
  });
});
