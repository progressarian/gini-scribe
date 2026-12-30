import pool from "../../config/db.js";
import { TYPED_BY_HAND_SQL, alarmNote, blockedReason } from "../labBridge/resultChecks.js";
import { getDraft } from "./labDraftStore.js";
import { getCaseResults, getResults, suggestedCaseRows, suggestedRows } from "./labResults.js";
import { flattenName, orderedResults } from "./labResultRules.js";

export const orderedGroups = ({ orderId, caseNo }, db = pool) =>
  caseNo ? suggestedCaseRows(caseNo, db) : suggestedRows(orderId, db);

export function testIdFinder(groups) {
  const fields = groups.flatMap((group) =>
    group.params
      .filter((param) => param.testId && !param.isGroup)
      .map((param) => ({
        id: String(param.testId),
        name: flattenName(param.testName),
        panel: flattenName(group.test),
      })),
  );
  return (testName, panelName) => {
    const named = fields.filter((field) => field.name === flattenName(testName));
    const own = named.find((field) => field.panel === flattenName(panelName));
    if (own) return own.id;
    const ids = new Set(named.map((field) => field.id));
    return ids.size === 1 ? [...ids][0] : null;
  };
}

export async function recordedResults(target, db = pool, groups = null) {
  const [results, ordered] = await Promise.all([
    target.caseNo ? getCaseResults(target.caseNo, db) : getResults(target.orderId, db),
    groups ?? orderedGroups(target, db),
  ]);
  const testIdOf = testIdFinder(ordered);
  return results.map((result) => ({
    ...result,
    testId: testIdOf(result.testName, result.panelName),
  }));
}

const MACHINE_ROWS = `
  SELECT DISTINCT ON (r.lab_test_catalog_id) r.*, c.name AS test_name,
         COALESCE(r.unit, c.unit) AS shown_unit,
         a.name AS analyzer_name, m.value_factor, COALESCE(m.qualitative, FALSE) AS text_allowed,
         ${TYPED_BY_HAND_SQL} AS typed_by_hand
    FROM lab_analyzer_results r
    JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
    JOIN lab_analyzers a ON a.id = r.analyzer_id
    LEFT JOIN lab_analyzer_test_map m ON m.id = r.map_id
   WHERE r.status = 'pending'`;

export async function machineResults(target, db = pool, groups = null) {
  const { orderId, caseNo } = target;
  const { rows } = await db.query(
    `${MACHINE_ROWS} AND ${
      caseNo
        ? "r.lab_case_no = (SELECT patient_case_no FROM lab_cases WHERE case_no = $1)"
        : "r.lab_order_id = $1"
    }
      ORDER BY r.lab_test_catalog_id, r.id DESC`,
    [caseNo || orderId],
  );
  if (!rows.length) return [];
  const results = rows.map((row) => ({
    id: Number(row.id),
    testId: String(row.lab_test_catalog_id),
    testName: row.test_name,
    value: row.value_text,
    comparator: row.comparator,
    text: `${row.comparator || ""}${row.value_text ?? ""}`,
    unit: row.shown_unit,
    refRange: row.ref_range,
    flag: row.range_flag,
    critical: row.is_critical === true,
    machine: row.analyzer_name,
    analyzerName: row.analyzer_name,
    analyzerUnit: row.analyzer_unit,
    hostCode: row.host_code,
    accession: row.accession_no,
    measuredAt: row.measured_at,
    textAllowed: row.text_allowed,
    blocked: blockedReason(row),
    alarm: alarmNote(row) && `${alarmNote(row)} — check the value before approving`,
  }));
  return orderedResults(groups ?? (await orderedGroups(target, db)), results);
}

export const sameField = (a, b) =>
  a.testId && b.testId
    ? String(a.testId) === String(b.testId)
    : flattenName(a.testName) === flattenName(b.testName) &&
      (!a.panelName || !b.panelName || flattenName(a.panelName) === flattenName(b.panelName));

const textOf = (row) => String(row.value ?? row.valueText ?? "").trim();

export const sameValue = (a, b) => {
  const [x, y] = [textOf(a), textOf(b)];
  return x === y || (x !== "" && y !== "" && Number(x) === Number(y));
};

export const changesFrom = (entries, recorded) =>
  entries.filter(
    (entry) => !recorded.some((result) => sameField(entry, result) && sameValue(entry, result)),
  );

export async function unapprovedValues(target, db = pool, groups = null) {
  const [draft, machine] = await Promise.all([
    getDraft(target, db),
    machineResults(target, db, groups),
  ]);
  const typed = (draft?.rows || []).filter(
    (row) => !machine.some((result) => sameField(row, result)),
  );
  return { draft, machine, typed };
}
