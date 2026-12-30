import pool from "../../config/db.js";
import { labReportState } from "../lab/labReportIssue.js";
import { sortByMachine } from "../lab/labMachineOrder.js";
import { printChoices } from "./labTypedReport.js";
import { orderedGroups, recordedResults, unapprovedValues } from "./labResultDrafts.js";
import { casePatientValues, orderPatientValues } from "./labResults.js";

export async function isMachineOrder(orderId, db = pool) {
  const { rows } = await db.query(`SELECT kind FROM giniflow_lab_orders WHERE id = $1`, [orderId]);
  return rows[0]?.kind === "machine";
}

export async function resultsForm(target, { withDrafts }, db = pool) {
  const { orderId, caseNo } = target;
  const suggestions = await orderedGroups(target, db);
  const [results, patientValues, report] = await Promise.all([
    recordedResults(target, db, suggestions),
    caseNo ? casePatientValues(caseNo, db) : orderPatientValues(orderId, db),
    labReportState(target, db),
  ]);
  if (!withDrafts || (orderId && (await isMachineOrder(orderId, db)))) {
    return { results, suggestions, patientValues, report };
  }
  const [{ draft, machine, typed }, printing, ordered] = await Promise.all([
    unapprovedValues(target, db, suggestions),
    printChoices(target, db),
    sortByMachine(suggestions, (group) => group.test, db),
  ]);
  return {
    results,
    suggestions: ordered,
    patientValues,
    report,
    printing,
    lab: {
      machine,
      typed,
      clearedIds: draft?.clearedIds ?? [],
      draftVersion: draft?.version ?? null,
      savedBy: draft?.savedBy ?? null,
      savedAt: draft?.savedAt ?? null,
    },
  };
}
