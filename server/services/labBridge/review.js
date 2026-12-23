import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import {
  completeCaseIfAllIn,
  completeOrderIfAllIn,
  saveCaseResults,
  saveResults,
} from "../giniflow/labResults.js";
import { reresolveUnmatched } from "./process.js";
import { BLOCKING_INSTRUMENT_FLAGS, MASKED_VALUE, unitsDiffer } from "../../../shared/labBridge.js";
import { addCalculatedTests } from "./calculated.js";
import { lastOrderTimes } from "./orderSends.js";

const MAX_TUBES = 200;

const RESULT_COLUMNS = `
  r.id, r.accession_no, r.host_code, r.value_text, r.value_numeric, r.comparator, r.unit,
  r.instrument_flag, r.range_flag, r.ref_range, r.is_critical, r.alarms, r.sample_warnings,
  r.is_rerun, r.status, r.qualitative, r.analyzer_unit, r.match_method, r.override_reason,
  r.sample_id, r.unmatched_reason,
  r.measured_at AT TIME ZONE 'Asia/Kolkata' AS measured_at, r.created_at, r.lab_order_id, r.lab_case_no, r.patient_id,
  r.lab_test_catalog_id, c.name AS test_name, a.name AS analyzer_name, a.model_id,
  (SELECT count(*) FROM lab_analyzer_results h
    WHERE (h.sample_id = r.sample_id OR (r.sample_id IS NULL AND h.accession_no = r.accession_no))
      AND h.lab_test_catalog_id = r.lab_test_catalog_id
      AND h.status = 'superseded') AS earlier_runs,
  EXISTS (SELECT 1 FROM lab_analyzer_test_map m
           WHERE m.model_id = a.model_id AND m.host_code = r.host_code AND m.is_active) AS code_mapped,
  COALESCE((SELECT m.qualitative FROM lab_analyzer_test_map m WHERE m.id = r.map_id), FALSE)
    AS text_allowed,
  (SELECT m.value_factor FROM lab_analyzer_test_map m WHERE m.id = r.map_id) AS value_factor`;

const noValue = (row) =>
  !String(row.value_text ?? "").trim() &&
  (row.qualitative === null || row.qualitative === undefined);

export const blockedReason = (row) => {
  if (MASKED_VALUE.test(row.value_text ?? "")) {
    return `The analyzer gave no value (${row.value_text}) — rerun the tube or reject this result`;
  }
  if (noValue(row)) return "The analyzer sent no value — rerun the tube or reject this result";
  if (BLOCKING_INSTRUMENT_FLAGS.includes(row.instrument_flag)) {
    return "The analyzer reported an error on this result — rerun the tube or reject it";
  }
  if (unitsDiffer(row.analyzer_unit, row.unit, row.value_factor)) {
    return `The analyzer sent the unit ${row.analyzer_unit} but the code list says ${row.unit} — check the code list before verifying`;
  }
  return null;
};

export const alarmReason = (row) =>
  row.alarms?.length
    ? `Analyzer alarm ${row.alarms.join(", ")} — rerun the tube, reject it, or verify anyway with a reason`
    : null;

const resultShape = (row) => ({
  id: Number(row.id),
  hostCode: row.host_code,
  testId: row.lab_test_catalog_id === null ? null : String(row.lab_test_catalog_id),
  testName: row.test_name,
  value: row.value_text,
  comparator: row.comparator,
  unit: row.unit,
  instrumentFlag: row.instrument_flag,
  flag: row.range_flag,
  refRange: row.ref_range,
  critical: row.is_critical,
  alarms: row.alarms,
  blocked: blockedReason(row),
  alarm: alarmReason(row),
  analyzerUnit: row.analyzer_unit,
  overrideReason: row.override_reason,
  matchMethod: row.match_method,
  codeMapped: row.code_mapped,
  textAllowed: row.text_allowed,
  rerun: row.is_rerun,
  earlierRuns: Number(row.earlier_runs),
  status: row.status,
  reason: row.unmatched_reason,
  analyzerName: row.analyzer_name,
  modelId: row.model_id,
  measuredAt: row.measured_at,
  receivedAt: row.created_at,
});

export async function pendingReview({ analyzerId = null } = {}, db = pool) {
  const { rows } = await db.query(
    `SELECT ${RESULT_COLUMNS}, p.name AS patient_name, p.health_id, p.file_no, p.sex,
            COALESCE(p.age, date_part('year', age(p.dob))::int) AS age
       FROM lab_analyzer_results r
       JOIN lab_analyzers a ON a.id = r.analyzer_id
       LEFT JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
       LEFT JOIN patients p ON p.id = r.patient_id
      WHERE r.status IN ('pending', 'unmatched') AND ($1::int IS NULL OR r.analyzer_id = $1::int)
      ORDER BY r.created_at, r.id`,
    [analyzerId],
  );
  const tubes = new Map();
  for (const row of rows) {
    const key = row.patient_id ? row.accession_no : `unmatched:${row.accession_no}`;
    if (!tubes.has(key)) {
      tubes.set(key, {
        accession: row.accession_no,
        patient: row.patient_id
          ? {
              id: row.patient_id,
              name: row.patient_name,
              healthId: row.health_id,
              fileNo: row.file_no,
              sex: row.sex,
              age: row.age,
            }
          : null,
        caseNo: row.lab_case_no,
        labOrderId: row.lab_order_id,
        matchMethod: row.match_method,
        firstReceivedAt: row.created_at,
        warnings: [],
        results: [],
        calculated: [],
      });
    }
    const tube = tubes.get(key);
    tube.results.push(resultShape(row));
    for (const warning of row.sample_warnings || []) {
      if (!tube.warnings.includes(warning)) tube.warnings.push(warning);
    }
  }
  const list = [...tubes.values()];
  return {
    tubes: await addCalculatedTests(list.slice(0, MAX_TUBES), db),
    total: list.length,
    counts: {
      pending: rows.filter((r) => r.status === "pending").length,
      unmatched: rows.filter((r) => r.status === "unmatched").length,
      critical: rows.filter((r) => r.status === "pending" && r.is_critical).length,
    },
  };
}

const rowFor = (result) => {
  const numeric =
    result.comparator || result.value_numeric === null ? null : Number(result.value_numeric);
  return {
    testId: String(result.lab_test_catalog_id),
    testName: result.test_name,
    value: numeric,
    valueText:
      numeric === null
        ? `${result.comparator || ""}${result.value_text ?? ""}`.trim() || null
        : null,
    unit: result.unit,
  };
};

async function caseNoFor(patientCaseNo, db) {
  const { rows } = await db.query(
    `SELECT case_no FROM lab_cases WHERE patient_case_no = $1 ORDER BY case_date DESC LIMIT 1`,
    [patientCaseNo],
  );
  if (!rows[0]) throw httpError(409, `Case ${patientCaseNo} is not in Scribe yet`);
  return rows[0].case_no;
}

async function loadPending(ids, overrideReason, db) {
  const { rows } = await db.query(
    `SELECT r.*, c.name AS test_name, m.value_factor FROM lab_analyzer_results r
       JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
       LEFT JOIN lab_analyzer_test_map m ON m.id = r.map_id
      WHERE r.id = ANY($1::bigint[])`,
    [ids],
  );
  if (rows.length !== ids.length) throw httpError(404, "Some of these results no longer exist");
  const notPending = rows.filter((row) => row.status !== "pending");
  if (notPending.length) {
    throw httpError(
      409,
      `${notPending.length} of these results ${
        notPending.length === 1 ? "was" : "were"
      } already handled or replaced by a rerun. Reload to see the latest`,
    );
  }
  const blocked = rows.filter((row) => blockedReason(row));
  if (blocked.length) {
    const first = blocked[0];
    throw httpError(
      409,
      `${first.test_name} on tube ${first.accession_no}: ${blockedReason(first)}${
        blocked.length > 1 ? ` (${blocked.length - 1} more like it)` : ""
      }`,
    );
  }
  const alarmed = rows.filter((row) => alarmReason(row));
  if (alarmed.length && !overrideReason) {
    const first = alarmed[0];
    throw Object.assign(
      httpError(409, `${first.test_name} on tube ${first.accession_no}: ${alarmReason(first)}`),
      { code: "needs_reason" },
    );
  }
  return { rows, alarmed };
}

const linkOf = (row) =>
  row.lab_order_id ? `order:${row.lab_order_id}` : `case:${row.lab_case_no}`;

async function recordOverrides(alarmed, reason, actorId, db) {
  if (!alarmed.length) return;
  await db.query(
    `UPDATE lab_analyzer_results SET override_reason = $2, override_by = $3
      WHERE id = ANY($1::bigint[]) AND status = 'verified'`,
    [alarmed.map((row) => row.id), reason, actorId],
  );
  await db.query(
    `INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after, actor_id)
     SELECT 'analyzer_result', r.id::text, 'verify_anyway', jsonb_build_object('alarms', r.alarms),
            jsonb_build_object('reason', $2::text), $3
       FROM lab_analyzer_results r WHERE r.id = ANY($1::bigint[]) AND r.status = 'verified'`,
    [alarmed.map((row) => row.id), reason, actorId],
  );
}

export async function verifyResults(ids, actorId, { overrideReason = null } = {}, db = pool) {
  const { rows, alarmed } = await loadPending(ids, overrideReason, db);
  const groups = new Map();
  for (const row of rows) {
    if (!row.lab_order_id && !row.lab_case_no) {
      throw httpError(409, `Tube ${row.accession_no} is not linked to an order or case`);
    }
    const key = linkOf(row);
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  const verified = [];
  const skipped = [];
  const completed = [];
  for (const group of groups.values()) {
    const first = group[0];
    const payload = { rows: group.map(rowFor), actorId, complete: false };
    const caseNo = first.lab_order_id ? null : await caseNoFor(first.lab_case_no, db);
    const saved = caseNo
      ? await saveCaseResults(caseNo, { ...payload, actorRole: "lab_admin" }, db)
      : await saveResults(first.lab_order_id, payload, db);
    const blocked = new Set(saved.skipped.map((name) => name.toLowerCase()));
    const done = group.filter((row) => !blocked.has(row.test_name.toLowerCase()));
    skipped.push(...group.filter((row) => blocked.has(row.test_name.toLowerCase())));
    if (done.length) {
      await db.query(
        `UPDATE lab_analyzer_results
            SET status = 'verified', verified_by = $2, verified_at = now(), updated_at = now()
          WHERE id = ANY($1::bigint[]) AND status = 'pending'`,
        [done.map((row) => row.id), actorId],
      );
      verified.push(...done);
    }
    const finished = caseNo
      ? await completeCaseIfAllIn(caseNo, { actorId, actorRole: "lab_admin" }, db)
      : await completeOrderIfAllIn(first.lab_order_id, actorId, db);
    if (finished) completed.push(first.accession_no);
  }
  await recordOverrides(alarmed, overrideReason, actorId, db);
  return {
    verified: verified.length,
    completed,
    skipped: skipped.map((row) => ({
      id: Number(row.id),
      testName: row.test_name,
      reason: "A result for this test is already on the patient's record for this date",
    })),
  };
}

export function rejectResults(ids, reason, actorId, db = pool) {
  return inTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE lab_analyzer_results
          SET status = 'rejected', rejected_reason = $2, verified_by = $3, verified_at = now(),
              updated_at = now()
        WHERE id = ANY($1::bigint[]) AND status IN ('pending', 'unmatched')
        RETURNING id`,
      [ids, reason, actorId],
    );
    if (rows.length !== ids.length) {
      throw httpError(409, "Some of these results were already handled. Reload to see the latest");
    }
    return { rejected: rows.length };
  }, db);
}

export async function retryUnmatched(db = pool) {
  return reresolveUnmatched({}, db);
}

export async function resultHistory(id, db = pool) {
  const { rows: base } = await db.query(
    `SELECT accession_no, lab_test_catalog_id FROM lab_analyzer_results WHERE id = $1`,
    [id],
  );
  if (!base[0]) throw httpError(404, "Result not found");
  const { rows } = await db.query(
    `SELECT ${RESULT_COLUMNS}, r.rejected_reason, d.name AS handled_by
       FROM lab_analyzer_results r
       JOIN lab_analyzers a ON a.id = r.analyzer_id
       LEFT JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
       LEFT JOIN doctors d ON d.id = r.verified_by
      WHERE r.accession_no = $1 AND r.lab_test_catalog_id IS NOT DISTINCT FROM $2
      ORDER BY r.created_at, r.id`,
    [base[0].accession_no, base[0].lab_test_catalog_id],
  );
  return rows.map((row) => ({
    ...resultShape(row),
    rejectedReason: row.rejected_reason,
    handledBy: row.handled_by,
  }));
}

export async function qcResults({ analyzerId = null, date }, db = pool) {
  const { rows } = await db.query(
    `SELECT q.id, q.control_name, q.host_code, q.value_text, q.value_numeric, q.comparator, q.unit,
            q.instrument_flag, q.alarms,
            q.measured_at AT TIME ZONE 'Asia/Kolkata' AS measured_at, q.created_at, a.name AS analyzer_name,
            c.name AS test_name
       FROM lab_analyzer_qc_results q
       JOIN lab_analyzers a ON a.id = q.analyzer_id
       LEFT JOIN lab_test_catalog c ON c.id = q.lab_test_catalog_id
      WHERE ($1::int IS NULL OR q.analyzer_id = $1::int)
        AND (COALESCE(q.measured_at, q.created_at AT TIME ZONE 'Asia/Kolkata'))::date = $2::date
      ORDER BY a.name, q.control_name, c.name NULLS LAST, q.measured_at NULLS LAST, q.id`,
    [analyzerId, date],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    analyzerName: row.analyzer_name,
    controlName: row.control_name,
    hostCode: row.host_code,
    testName: row.test_name,
    value: row.value_text,
    comparator: row.comparator,
    unit: row.unit,
    instrumentFlag: row.instrument_flag,
    alarms: row.alarms,
    measuredAt: row.measured_at,
  }));
}

export async function benchStatus(db = pool) {
  const { rows } = await db.query(
    `SELECT a.id, a.name, a.mode, a.link_state, a.last_seen_at, b.name AS bridge_name,
            b.last_heartbeat_at, b.heartbeat->'outbox' AS outbox,
            (b.heartbeat->'discarded'->>a.id::text)::int AS missed,
            b.heartbeat->'contact'->a.id::text AS contact,
            (SELECT count(*)::int FROM lab_analyzer_qc_results q
              WHERE q.analyzer_id = a.id
                AND (q.created_at AT TIME ZONE 'Asia/Kolkata')::date
                    = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS qc_today,
            b.last_heartbeat_at IS NOT NULL AND b.last_heartbeat_at > now() - interval '5 minutes'
              AS bridge_online
       FROM lab_analyzers a JOIN lab_bridges b ON b.id = a.bridge_id
      WHERE a.is_active AND b.is_active AND a.mode <> 'off'
      ORDER BY a.name`,
  );
  const lastOrderAt = await lastOrderTimes(db);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    mode: row.mode,
    bridgeName: row.bridge_name,
    bridgeOnline: row.bridge_online,
    bridgeSeenAt: row.last_heartbeat_at,
    linkState: row.bridge_online ? row.link_state : null,
    contact: row.bridge_online ? (row.contact?.state ?? null) : null,
    heardAt: row.contact?.heardAt ?? null,
    lastOrderAt: lastOrderAt.get(row.id) ?? null,
    lastMessageAt: row.last_seen_at,
    unsent: row.outbox?.dead ?? 0,
    missed: row.missed ?? 0,
    qcToday: row.qc_today,
  }));
}
