import pool from "../../config/db.js";
import { orderedGroups } from "../giniflow/labResultDrafts.js";
import { assertCaseReportable, assertOrderReportable } from "../giniflow/labResults.js";
import { storeReportObject } from "../giniflow/labStation.js";
import {
  liveQrToken,
  newShareToken,
  notifyReportReadyQuietly,
  reportLinkUrl,
  revokeQr,
  saveQrToken,
} from "../patientApp/reportLinks.js";
import { reportDataFor, reportFileName } from "./labReportData.js";
import { renderLabReportPdf } from "./labReportLayout.js";
import { sortByMachine } from "./labMachineOrder.js";
import { printedSections } from "./labSharedRows.js";
import { labReportDesign } from "./labReportSettings.js";

const TITLE_MAX = 200;

const bad = (message, status = 409, code = undefined) =>
  Object.assign(new Error(message), { status, code });

const sourceOf = ({ orderId, caseNo }) =>
  caseNo ? { column: "lab_case_no", ref: caseNo } : { column: "lab_order_id", ref: orderId };

async function latestReport(target, db) {
  const { column, ref } = sourceOf(target);
  const { rows } = await db.query(
    `SELECT r.*, d.name AS verified_by_name,
            (SELECT l.token FROM report_share_links l
              WHERE l.document_id = r.document_id AND l.purpose = 'print_qr'
                AND l.revoked_at IS NULL) AS qr_token,
            EXISTS (SELECT 1 FROM report_share_links l
                     WHERE l.document_id = r.document_id AND l.purpose = 'print_qr'
                       AND l.revoked_at >= r.verified_at) AS qr_stopped
       FROM lab_reports r LEFT JOIN doctors d ON d.id = r.verified_by
      WHERE r.${column} = $1
      ORDER BY r.version DESC LIMIT 1`,
    [ref],
  );
  return rows[0] ?? null;
}

const isCurrent = (report, fingerprint) =>
  !!report?.document_id && !report.qr_stopped && report.fingerprint === fingerprint;

export const liveQrOf = async (target, db = pool) =>
  (await latestReport(target, db))?.qr_token ?? null;

export async function currentIssuedReport(target, fingerprint, db = pool) {
  const report = await latestReport(target, db);
  return isCurrent(report, fingerprint) ? report : null;
}

export async function issuedReportDoc(target, db = pool) {
  const report = await latestReport(target, db);
  if (!report?.document_id) return null;
  const { rows } = await db.query(`SELECT title FROM documents WHERE id = $1`, [
    report.document_id,
  ]);
  return {
    reportId: report.id,
    docId: report.document_id,
    title: rows[0].title,
    uploadedAt: report.verified_at,
  };
}

export async function issuedReportFile(report) {
  const { resolveDocumentUrl } = await import("../../routes/documents.js");
  const file = await resolveDocumentUrl(report.document_id);
  if (file.error) throw bad("The verified report could not be opened. Please try again.", 502);
  if (file.buffer) return file.buffer;
  const response = await fetch(file.url);
  if (!response.ok) throw bad("The verified report could not be opened. Please try again.", 502);
  return Buffer.from(await response.arrayBuffer());
}

export async function labReportState(target, db = pool) {
  const [data, report] = await Promise.all([reportDataFor(target, db), latestReport(target, db)]);
  const status = !report
    ? "provisional"
    : !report.document_id
      ? "removed"
      : isCurrent(report, data.fingerprint)
        ? "verified"
        : report.qr_stopped && report.fingerprint === data.fingerprint
          ? "qr_stopped"
          : "changed";
  return {
    status,
    issuable: data.issuable,
    fingerprint: data.fingerprint,
    version: report?.version ?? 0,
    verifiedBy: report?.verified_by_name ?? null,
    verifiedAt: report?.verified_at ?? null,
    qrActive: !!report?.qr_token,
    hasPdf: !!report?.document_id,
  };
}

const testNames = (sections) =>
  [
    ...new Set(sections.flatMap(({ groupName, rows }) => groupName || rows.map((r) => r.name))),
  ].join(", ");

async function saveDocument(client, { data, documentId, title, file }) {
  const values = [data.patientId, title, file.safeName, file.storagePath, data.reportDate];
  if (documentId) {
    const { rows } = await client.query(
      `UPDATE documents SET title = $2, file_name = $3, storage_path = $4, doc_date = $5::date,
                            reviewed = FALSE
        WHERE id = $6 AND patient_id = $1 RETURNING id`,
      [...values, documentId],
    );
    if (rows.length) return rows[0].id;
  }
  const { rows } = await client.query(
    `INSERT INTO documents
       (patient_id, doc_type, title, file_name, storage_path, mime_type, doc_date, source)
     VALUES ($1, 'lab_report', $2, $3, $4, 'application/pdf', $5::date, 'scribe_lab')
     RETURNING id`,
    values,
  );
  return rows[0].id;
}

export const auditLabReport = (client, { actorId, action, reportId, details }) =>
  client.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'lab_report', $3, $4::jsonb)`,
    [actorId, action, reportId, JSON.stringify(details)],
  );

export async function lockedTransaction(target, db, work) {
  const { column, ref } = sourceOf(target);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `lab_report:${column}:${ref}`,
    ]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

const assertUnchanged = (data, fingerprint) => {
  if (data.fingerprint !== fingerprint)
    throw bad("The results changed since you opened them. Check them again, then verify.", 409);
};

async function assertIssuable(target, data, db) {
  if (!data.sections.length) throw bad("Save the results before verifying the report");
  if (!data.issuable)
    throw bad("Only tests run in this lab, for a linked patient, can be verified here");
  await (target.caseNo
    ? assertCaseReportable(target.caseNo, db)
    : assertOrderReportable(target.orderId, db));
}

export async function issueLabReport(target, { fingerprint, actorId = null }, db = pool) {
  const data = await reportDataFor(target, db);
  await assertIssuable(target, data, db);
  assertUnchanged(data, fingerprint);

  const previous = await latestReport(target, db);
  if (isCurrent(previous, fingerprint)) throw bad("This report is already verified");
  const sections = printedSections(data.sections, await orderedGroups(target, db));
  if (!sections.length) throw bad("None of the saved results are set to print on the report");

  const design = await labReportDesign(db);
  const verifiedAt = new Date();
  const version = (previous?.version ?? 0) + 1;
  const amended = previous
    ? previous.snapshot.amended || previous.fingerprint !== fingerprint
    : false;
  const token = design.layout.qr.show ? previous?.qr_token || newShareToken() : null;
  const snapshot = {
    patient: data.patient,
    dates: { ...data.dates, reported: verifiedAt },
    sections,
    amended,
  };
  const pdf = await renderLabReportPdf({
    ...snapshot,
    ...design,
    details: data.details,
    sections: await sortByMachine(snapshot.sections, (section) => section.groupName, db),
    qrUrl: token && reportLinkUrl(token),
    signed: true,
  });
  const file = await storeReportObject({
    base64: pdf.toString("base64"),
    fileName: reportFileName(data.patient),
    mediaType: "application/pdf",
    kind: "lab",
    patientId: data.patientId,
    folder: "giniflow/lab-reports",
  });
  const title = `${amended ? "Amended lab report" : "Lab report"} — ${testNames(data.sections)}`;

  const documentId = await lockedTransaction(target, db, async (client) => {
    assertUnchanged(await reportDataFor(target, client), fingerprint);
    const newest = await latestReport(target, client);
    if (
      (newest?.version ?? 0) !== version - 1 ||
      (newest?.qr_token ?? null) !== (previous?.qr_token ?? null)
    )
      throw bad("Someone else just changed this report. Reload and check it.");
    const savedId = await saveDocument(client, {
      data,
      documentId: previous?.document_id,
      title: title.slice(0, TITLE_MAX),
      file,
    });
    const { column, ref } = sourceOf(target);
    const { rows } = await client.query(
      `INSERT INTO lab_reports
         (patient_id, ${column}, version, fingerprint, snapshot, document_id, storage_path,
          verified_by, verified_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9) RETURNING id`,
      [
        data.patientId,
        ref,
        version,
        fingerprint,
        JSON.stringify(snapshot),
        savedId,
        file.storagePath,
        actorId,
        verifiedAt,
      ],
    );
    if (token && (await liveQrToken(savedId, client)) !== token) {
      await saveQrToken(
        { token, patientId: data.patientId, documentId: savedId, createdBy: actorId },
        client,
      );
    }
    await auditLabReport(client, {
      actorId,
      action: "verify_lab_report",
      reportId: rows[0].id,
      details: { source: ref, version, documentId: savedId, amended },
    });
    return savedId;
  });

  notifyReportReadyQuietly({ documentId });
  return { ...(await labReportState(target, db)), documentId };
}

export async function stopLabReportQr(target, { reason, actorId = null }, db = pool) {
  await lockedTransaction(target, db, async (client) => {
    const report = await latestReport(target, client);
    if (!report?.qr_token) throw bad("This report has no working QR");
    await revokeQr(report.document_id, client);
    await auditLabReport(client, {
      actorId,
      action: "stop_lab_report_qr",
      reportId: report.id,
      details: { reason, version: report.version, documentId: report.document_id },
    });
  });
  return labReportState(target, db);
}

export async function renewLabReportQr(target, { reason, actorId = null }, db = pool) {
  const [data, { layout }] = await Promise.all([reportDataFor(target, db), labReportDesign(db)]);
  await assertIssuable(target, data, db);
  if (!layout.qr.show) throw bad("Turn on the QR in Lab settings, Report layout, first");
  await stopLabReportQr(target, { reason, actorId }, db);
  try {
    return await issueLabReport(target, { fingerprint: data.fingerprint, actorId }, db);
  } catch (e) {
    console.error("Lab report QR renewal failed after the old QR was stopped:", e.message);
    throw bad(
      "The old QR is stopped, but the new one could not be made. Close this and press Issue report",
      502,
    );
  }
}
