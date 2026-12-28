import pool from "../../config/db.js";
import { patientAgeSql } from "../patientAgeSql.js";
import { httpError } from "../billing/transaction.js";
import { countBills, listBills, pharmacyBillPdf } from "./bills.js";
import { approvedLabReport, countLabReports, listLabReports } from "./labReports.js";
import { patientMoney } from "./money.js";
import { countOtherReports, listOtherReports } from "./otherReports.js";
import { countPrescriptions, listPrescriptions } from "./prescriptions.js";

export const BILLS_SECTION = "bills";

const SECTIONS = {
  [BILLS_SECTION]: { count: countBills, list: listBills },
  prescriptions: { count: countPrescriptions, list: listPrescriptions },
  "lab-reports": { count: countLabReports, list: listLabReports },
  "other-reports": { count: countOtherReports, list: listOtherReports },
};

export const HISTORY_SECTIONS = Object.keys(SECTIONS);

async function patientOf(patientId, db) {
  const { rows } = await db.query(
    `SELECT id, name, file_no, ref_no, phone, ${patientAgeSql("patients")} AS age, sex
       FROM patients WHERE id = $1 AND NOT COALESCE(is_blocked, FALSE)`,
    [patientId],
  );
  if (!rows.length) throw httpError(404, "That patient could not be found");
  return rows[0];
}

export async function patientHistory(patientId, db = pool, { withBills = true } = {}) {
  const patient = await patientOf(patientId, db);
  const sections = HISTORY_SECTIONS.filter((section) => withBills || section !== BILLS_SECTION);
  const [money, ...counts] = await Promise.all([
    withBills ? patientMoney(patientId, db) : null,
    ...sections.map((section) => SECTIONS[section].count(patientId, db)),
  ]);
  return {
    patient,
    money,
    counts: Object.fromEntries(sections.map((section, i) => [section, counts[i]])),
  };
}

export async function historySection(patientId, section, page, db = pool) {
  await patientOf(patientId, db);
  return SECTIONS[section].list(patientId, page, db);
}

export async function historyPharmacyBill(patientId, billId, db = pool) {
  await patientOf(patientId, db);
  return pharmacyBillPdf(patientId, billId, db);
}

export async function historyLabReport(patientId, target, db = pool) {
  await patientOf(patientId, db);
  return approvedLabReport(patientId, target, db);
}
