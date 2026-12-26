import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { approveTyped } from "../helpers/labResults.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { pdfText } from "../helpers/pdf.mjs";

process.env.SUPABASE_URL ||= "http://storage.invalid";
process.env.SUPABASE_SERVICE_KEY ||= "e2e";

const { issueLabReport, labReportState } =
  await import("../../server/services/lab/labReportIssue.js");
const { applyReferrerCorrection, correctedReportPdf, referrerCorrection } =
  await import("../../server/services/lab/labReportReferrerFix.js");
const { publicReport } = await import("../../server/services/patientApp/publicReport.js");

const uploads = [];
const realFetch = globalThis.fetch;
let patient;
let visitId;
let orderId;
let token;

const target = () => ({ orderId });
const reports = async () =>
  (await query(`SELECT * FROM lab_reports WHERE lab_order_id = $1 ORDER BY version`, [orderId]))
    .rows;

test.describe.serial("G217 a wrong referring doctor on an issued report is corrected", () => {
  test.beforeAll(async () => {
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes("/storage/v1/object/")) return realFetch(url, init);
      uploads.push(Buffer.from(init.body));
      return new Response("{}", { status: 200 });
    };
    patient = await buildPatient({ name: "Gtwoseventeen Patient" });
    ({ id: visitId } = await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date, current_status, assigned_doctor_id)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'checked_in', $2) RETURNING id`,
      [patient.id, CONSULTANTS.beant.id],
    ));
    ({ id: orderId } = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, ordered_by, payment_status, sample_status, kind)
       VALUES ($1, $2, 'paid', 'processing', 'lab') RETURNING id`,
      [visitId, USERS.reception.id],
    ));
    await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
      orderId,
      "HbA1c",
    ]);
    await approveTyped(orderId, [
      { testName: "HbA1c", value: 7.4, unit: "%", refRange: "4.0 - 5.6" },
    ]);
    const { fingerprint, status } = await labReportState(target());
    if (status !== "verified")
      await issueLabReport(target(), { fingerprint, actorId: USERS.lab_admin.id });
    ({ token } = await one(`SELECT token FROM report_share_links WHERE patient_id = $1 LIMIT 1`, [
      patient.id,
    ]));
  });

  test.afterAll(async () => {
    globalThis.fetch = realFetch;
    for (const table of [
      "report_share_links",
      "lab_reports",
      "patient_notifications",
      "documents",
      "lab_results",
    ])
      await query(`DELETE FROM ${table} WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM giniflow_visits WHERE id = $1`, [visitId]);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
  });

  test("1. a report with the right doctor is left alone", async () => {
    expect(await referrerCorrection(target())).toBeNull();
  });

  test("2. only the doctor changes; approver, issue time, values and link stay", async () => {
    await query(
      `UPDATE lab_reports SET snapshot = jsonb_set(snapshot, '{patient,referrer}', '"DR. KOMAL"')
        WHERE lab_order_id = $1`,
      [orderId],
    );
    expect((await publicReport(token)).report.referrer).toBe("DR. KOMAL");
    const notices = async () =>
      (
        await one(`SELECT count(*)::int AS n FROM patient_notifications WHERE patient_id = $1`, [
          patient.id,
        ])
      ).n;
    const told = await notices();
    const correction = await referrerCorrection(target());
    expect(correction.was).toBe("DR. KOMAL");
    const pdf = await correctedReportPdf(correction);
    const saved = await applyReferrerCorrection(correction, pdf);

    const text = await pdfText(uploads.at(-1));
    expect(text).toContain(correction.now);
    expect(text).not.toContain("KOMAL");
    expect(text).toContain("7.4");

    const [before, after] = (await reports()).slice(-2);
    expect(after.version).toBe(before.version + 1);
    for (const key of ["fingerprint", "document_id", "verified_by", "verified_at"])
      expect(after[key], key).toEqual(before[key]);
    expect(after.snapshot).toEqual({
      ...before.snapshot,
      patient: { ...before.snapshot.patient, referrer: correction.now },
    });
    const shown = await publicReport(token);
    expect(shown.report.referrer).toBe(correction.now);
    expect(shown.amended).toBe(false);
    const doc = await one(`SELECT storage_path FROM documents WHERE id = $1`, [saved.documentId]);
    expect(doc.storage_path).toBe(after.storage_path);
    expect(await labReportState(target())).toMatchObject({ status: "verified", qrActive: true });
    expect(await notices()).toBe(told);
  });

  test("3. a second run finds nothing, and a stale correction is refused", async () => {
    expect(await referrerCorrection(target())).toBeNull();
    const [latest] = (await reports()).slice(-1);
    const stale = {
      target: target(),
      report: latest,
      was: "DR. KOMAL",
      now: "DR. SOMEONE",
      patientId: patient.id,
      snapshot: latest.snapshot,
    };
    await expect(applyReferrerCorrection(stale, Buffer.from("%PDF-1.4"))).rejects.toThrow();
    expect((await reports()).at(-1).id).toBe(latest.id);
  });
});
