import pool from "../../config/db.js";
import { reportDataFor } from "../lab/labReportData.js";
import { currentIssuedReport } from "../lab/labReportIssue.js";
import { assertCaseReportable, assertOrderReportable } from "./labResults.js";

export const assertReportable = ({ orderId, caseNo }, db = pool) =>
  caseNo ? assertCaseReportable(caseNo, db) : assertOrderReportable(orderId, db);

export async function reportHoldReason(target, db = pool) {
  try {
    await assertReportable(target, db);
    return null;
  } catch (e) {
    if (e.status === 409) return e.message;
    throw e;
  }
}

export async function signedReportOf(target, db = pool) {
  const { fingerprint } = await reportDataFor(target, db);
  return fingerprint ? currentIssuedReport(target, fingerprint, db) : null;
}
