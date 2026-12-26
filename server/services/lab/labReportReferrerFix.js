import pool from "../../config/db.js";
import { storeReportObject } from "../giniflow/labStation.js";
import { reportLinkUrl } from "../patientApp/reportLinks.js";
import { reportDataFor, reportFileName } from "./labReportData.js";
import { auditLabReport, currentIssuedReport, lockedTransaction } from "./labReportIssue.js";
import { renderLabReportPdf } from "./labReportLayout.js";
import { sortByMachine } from "./labMachineOrder.js";
import { labReportDesign } from "./labReportSettings.js";

export async function referrerCorrection(target, db = pool) {
  const data = await reportDataFor(target, db);
  const report = await currentIssuedReport(target, data.fingerprint, db);
  const was = report?.snapshot.patient.referrer ?? "";
  const now = data.patient.referrer;
  if (!report || !now || now === was) return null;
  const { patient } = report.snapshot;
  return {
    target,
    report,
    was,
    now,
    patientId: data.patientId,
    details: data.details,
    snapshot: { ...report.snapshot, patient: { ...patient, referrer: now } },
  };
}

export async function correctedReportPdf(
  { report, snapshot, details },
  { signatures = 2 } = {},
  db = pool,
) {
  const { layout, images } = await labReportDesign(db);
  return renderLabReportPdf({
    ...snapshot,
    layout,
    images: {
      ...images,
      signatures: images.signatures.map((image, index) => (index < signatures ? image : null)),
    },
    details,
    sections: await sortByMachine(snapshot.sections, (section) => section.groupName, db),
    qrUrl: report.qr_token && reportLinkUrl(report.qr_token),
    signed: true,
  });
}

export async function applyReferrerCorrection(correction, pdf, { actorId = null } = {}, db = pool) {
  const { target, report, was, now, patientId, snapshot } = correction;
  const file = await storeReportObject({
    base64: pdf.toString("base64"),
    fileName: reportFileName(snapshot.patient),
    mediaType: "application/pdf",
    kind: "lab",
    patientId,
    folder: "giniflow/lab-reports",
  });
  return lockedTransaction(target, db, async (client) => {
    const newest = await referrerCorrection(target, client);
    if (newest?.report.id !== report.id || newest.now !== now)
      throw Object.assign(new Error("This report changed while it was being corrected"), {
        status: 409,
      });
    const { rows } = await client.query(
      `INSERT INTO lab_reports
         (patient_id, lab_order_id, lab_case_no, version, fingerprint, snapshot, document_id,
          storage_path, verified_by, verified_at)
       SELECT patient_id, lab_order_id, lab_case_no, version + 1, fingerprint, $2::jsonb,
              document_id, $3, verified_by, verified_at
         FROM lab_reports WHERE id = $1
       RETURNING id, version, document_id`,
      [report.id, JSON.stringify(snapshot), file.storagePath],
    );
    const [saved] = rows;
    const { rowCount } = await client.query(
      `UPDATE documents SET storage_path = $2, file_name = $3 WHERE id = $1 AND patient_id = $4`,
      [saved.document_id, file.storagePath, file.safeName, patientId],
    );
    if (rowCount !== 1) throw new Error("The report document was not found");
    await auditLabReport(client, {
      actorId,
      action: "correct_lab_report_referrer",
      reportId: saved.id,
      details: {
        source: target.caseNo || target.orderId,
        version: saved.version,
        documentId: saved.document_id,
        was,
        now,
      },
    });
    return { reportId: saved.id, version: saved.version, documentId: saved.document_id };
  });
}
