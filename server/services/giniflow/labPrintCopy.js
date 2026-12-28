import pool from "../../config/db.js";
import { LAB_PRINT_COPY_SOURCE } from "../../../shared/labReportLayout.js";
import { reportDataFor } from "../lab/labReportData.js";
import { auditLabReport, currentIssuedReport, lockedTransaction } from "../lab/labReportIssue.js";
import { printCopyFolder } from "./labPrintCopyFiles.js";
import { orderedGroups, recordedResults } from "./labResultDrafts.js";
import { waitingTests } from "./labResultRules.js";
import { storeReportObject } from "./labStation.js";
import { printChoices, typedCaseReport, typedOrderReport } from "./labTypedReport.js";

const NAME_MAX = 190;

const dayText = (day) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

export function printCopyName({ patient, reportDate }, tests) {
  const who = `${patient.name}${patient.uhid ? ` (${patient.uhid})` : ""}`.slice(0, 90);
  const day = reportDate ? ` - ${dayText(reportDate)}` : "";
  const room = NAME_MAX - who.length - day.length - 3;
  const list = tests.join(", ");
  const names = list.length > room ? `${list.slice(0, room - 3).trimEnd()}...` : list;
  return `${who} - ${names}${day}`;
}

const bad = (message, code = undefined) => Object.assign(new Error(message), { status: 409, code });

const savedAtText = (at) =>
  new Date(at).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });

async function assertNotSaved(target, patientId, since, db) {
  const { rows } = await db.query(
    `SELECT created_at FROM documents
      WHERE patient_id = $1 AND source = $2 AND starts_with(storage_path, $3)
        AND created_at >= $4
      ORDER BY id DESC LIMIT 1`,
    [patientId, LAB_PRINT_COPY_SOURCE, `${printCopyFolder(target)}/`, since],
  );
  if (rows[0])
    throw bad(
      `This report was already saved as a file on ${savedAtText(rows[0].created_at)}.`,
      "already_saved",
    );
}

async function finalReport(target, db) {
  const data = await reportDataFor(target, db);
  const issued = data.fingerprint && (await currentIssuedReport(target, data.fingerprint, db));
  if (!issued) throw bad("Issue the report first. Only a final report is saved as a file");
  return { data, issued };
}

export async function savePrintCopy(
  target,
  { tests, settings, leaveOut = [], again = false, printedBy = null, actorId = null },
  db = pool,
) {
  const { data, issued } = await finalReport(target, db);
  if (!again) await assertNotSaved(target, data.patientId, issued.verified_at, db);
  const options = { tests, settings, leaveOut, printedBy, values: "all" };
  const { pdf, filename, final } = target.caseNo
    ? await typedCaseReport(target.caseNo, options, db)
    : await typedOrderReport(target.orderId, options, db);
  if (!final) throw bad("Some values are not approved yet. Approve them, then save the file");
  const name = printCopyName(data, tests);
  const file = await storeReportObject({
    base64: pdf.toString("base64"),
    fileName: filename,
    mediaType: "application/pdf",
    kind: "lab",
    patientId: data.patientId,
    folder: printCopyFolder(target),
  });
  return lockedTransaction(target, db, async (client) => {
    if (!again) await assertNotSaved(target, data.patientId, issued.verified_at, client);
    const { rows } = await client.query(
      `INSERT INTO documents
         (patient_id, doc_type, title, file_name, storage_path, mime_type, doc_date, source)
       VALUES ($1, 'lab_report', $2, $3, $4, 'application/pdf', $5::date, $6)
       RETURNING id`,
      [
        data.patientId,
        name,
        `${name.replace(/[\\/:*?"<>|]+/g, "-")}.pdf`,
        file.storagePath,
        data.reportDate,
        LAB_PRINT_COPY_SOURCE,
      ],
    );
    await auditLabReport(client, {
      actorId,
      action: "save_lab_report_copy",
      reportId: issued.id,
      details: {
        source: target.caseNo || target.orderId,
        version: issued.version,
        documentId: rows[0].id,
        again,
      },
    });
    return { documentId: rows[0].id };
  });
}

async function hasEveryValue(target, db) {
  const groups = (await orderedGroups(target, db)).filter((group) => !group.asFile);
  return !waitingTests(groups, await recordedResults(target, db, groups)).length;
}

export async function saveCompleteReport(
  target,
  { actorId = null, printedBy = null } = {},
  db = pool,
) {
  try {
    const { values, settings } = await printChoices(target, db);
    if (!values.all.signed || !(await hasEveryValue(target, db)))
      return { fileSaved: false, fileError: null };
    await savePrintCopy(
      target,
      { tests: values.all.tests, settings, again: true, printedBy, actorId },
      db,
    );
    return { fileSaved: true, fileError: null };
  } catch (e) {
    console.error("Lab report file save after issue failed:", e.message);
    return {
      fileSaved: false,
      fileError:
        "The file could not be saved. Open Print and tick “Save as file in patient record”",
    };
  }
}
