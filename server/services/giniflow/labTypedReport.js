import pool from "../../config/db.js";
import { reportDataFor, reportFileName } from "../lab/labReportData.js";
import { currentIssuedReport, issuedReportFile } from "../lab/labReportIssue.js";
import { renderLabReportPdf } from "../lab/labReportLayout.js";
import { labReportDesign } from "../lab/labReportSettings.js";

const WATERMARK = "Provisional Report";

async function typedReport(target, db) {
  const data = await reportDataFor(target, db);
  if (!data.sections.length) {
    throw Object.assign(
      new Error("No values have been saved yet — save the results before generating a report"),
      { status: 409 },
    );
  }
  const filename = reportFileName(data.patient);
  const issued = await currentIssuedReport(target, data.fingerprint, db);
  if (issued) return { pdf: await issuedReportFile(issued), filename };
  const pdf = await renderLabReportPdf({
    ...data,
    ...(await labReportDesign(db)),
    watermark: WATERMARK,
    footerNote: `Generated ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} from values entered at the lab. Not valid until verified and signed.`,
  });
  return { pdf, filename };
}

export const typedOrderReport = (orderId, db = pool) => typedReport({ orderId }, db);

export const typedCaseReport = (caseNo, db = pool) => typedReport({ caseNo }, db);
