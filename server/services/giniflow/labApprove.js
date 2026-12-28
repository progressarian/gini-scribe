import pool from "../../config/db.js";
import { verifyResults } from "../labBridge/review.js";
import { reportDataFor } from "../lab/labReportData.js";
import { issueLabReport, labReportState } from "../lab/labReportIssue.js";
import { assertDraftVersion, dropDraft, saveDraft } from "./labDraftStore.js";
import { saveCompleteReport } from "./labPrintCopy.js";
import { formulaInputs } from "../../../shared/labFormula.js";
import {
  changesFrom,
  machineResults,
  orderedGroups,
  recordedResults,
  sameField,
} from "./labResultDrafts.js";
import { checkedEntries, saveCaseResults, saveResults } from "./labResults.js";

const bad = (message, status = 409, code = undefined) =>
  Object.assign(new Error(message), { status, code });

const valueOf = (text) => {
  const raw = String(text ?? "").trim();
  return raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw || null;
};

const withMachineValues = (rows, machine) =>
  rows.map((row) => {
    const result = machine.find((item) => sameField(row, item));
    return result ? { ...row, value: valueOf(result.text), valueText: null } : row;
  });

export async function saveLabDraft(
  target,
  { rows, clearedIds = [], draftVersion = null, actorId = null },
  db = pool,
) {
  const draft = await assertDraftVersion(target, draftVersion, db);
  const [machine, recorded] = await Promise.all([
    machineResults(target, db),
    recordedResults(target, db),
  ]);
  const isWord = (result) => typeof valueOf(result.text) !== "number";
  const words = machine.filter(isWord);
  const usable = rows.filter((row) => !words.some((result) => sameField(row, result)));
  const entries = await checkedEntries(target, withMachineValues(usable, machine), db);
  const changes = changesFrom(entries, recorded).filter(
    (entry) => !machine.some((result) => sameField(entry, result)),
  );
  const cleared = recorded.filter((result) => clearedIds.includes(result.id)).map((r) => r.id);
  if (changes.length || cleared.length) {
    await saveDraft(
      target,
      { rows: changes, clearedIds: cleared, version: draftVersion, actorId },
      db,
    );
  } else {
    await dropDraft(target, draft?.version, db);
  }
  return { saved: changes.length, cleared: cleared.length };
}

const assertSeen = (machine, machineIds) => {
  const current = new Set(machine.map((result) => result.id));
  if (machineIds.some((id) => !current.has(id)))
    throw bad(
      "A machine value changed since you opened this. Check the values shown now, then approve",
      409,
      "stale_results",
    );
};

const assertUsable = (results, reason) => {
  const blocked = results.find((result) => result.blocked);
  if (blocked) throw bad(`${blocked.testName}: ${blocked.blocked}`);
  const alarmed = results.find((result) => result.alarm);
  if (alarmed && !reason) throw bad(`${alarmed.testName}: ${alarmed.alarm}`, 409, "needs_reason");
};

const pickedIn = (only, field) => only.some((pick) => sameField(pick, field));

async function heldBackFrom(target, { rows, machine, only }, db) {
  const unread = machine.filter(
    (result) => typeof valueOf(result.text) !== "number" && !pickedIn(only, result),
  );
  const readable = rows.filter((row) => !unread.some((result) => sameField(row, result)));
  const [entries, recorded, groups] = await Promise.all([
    checkedEntries(target, withMachineValues(readable, machine), db),
    recordedResults(target, db),
    orderedGroups(target, db),
  ]);
  const changes = changesFrom(entries, recorded);
  const waiting = [
    ...changes,
    ...machine.filter((result) => !changes.some((entry) => sameField(entry, result))),
  ];
  if (only.some((pick) => !waiting.some((item) => sameField(pick, item))))
    throw bad(
      "The results changed since you opened them. Check the values shown now, then approve",
      409,
      "stale_results",
    );
  const held = waiting.filter((item) => !pickedIn(only, item));
  const formulas = new Map(
    groups
      .flatMap((group) => group.params)
      .filter((param) => param.testId && param.formula)
      .map((param) => [String(param.testId), param.formula]),
  );
  for (const pick of only) {
    const inputs = formulaInputs(formulas.get(String(pick.testId))).map(String);
    const needed = held.find((item) => inputs.includes(String(item.testId)));
    if (needed) throw bad(`Approve ${needed.testName} too: ${pick.testName} is worked out from it`);
  }
  return held;
}

async function publish(target, { rows, machine, chosen, cleared, actorId, actorRole, reason }, db) {
  const entries = await checkedEntries(target, withMachineValues(rows, chosen), db);
  const changes = changesFrom(entries, await recordedResults(target, db));
  const skipped = [];
  let waitingFor = [];
  if (chosen.length) {
    const done = await verifyResults(
      chosen.map((result) => result.id),
      actorId,
      { overrideReason: reason },
      db,
    );
    skipped.push(...done.skipped.map((item) => item.testName));
  }
  if (changes.length || cleared.length) {
    const left = machine.filter((result) => !chosen.includes(result));
    const body = {
      rows: withMachineValues(rows, chosen).filter(
        (row) => !left.some((result) => sameField(row, result)),
      ),
      clearedIds: cleared,
      actorId,
      actorRole,
    };
    const saved = target.caseNo
      ? await saveCaseResults(target.caseNo, body, db)
      : await saveResults(target.orderId, body, db);
    skipped.push(...saved.skipped);
    waitingFor = saved.waitingFor || [];
  }
  return { approved: changes.length, skipped: [...new Set(skipped)], waitingFor };
}

const NOT_FILED = { fileSaved: false, fileError: null };

async function issueIfDue(target, { actorId, printedBy, updateOnly = false }, db) {
  const state = await labReportState(target, db);
  if (updateOnly && !state.qrActive) return { issued: false, reportError: null, ...NOT_FILED };
  if (!state.issuable || !state.fingerprint || state.status === "verified") {
    return { issued: false, reportError: null, ...NOT_FILED };
  }
  try {
    await issueLabReport(target, { fingerprint: state.fingerprint, actorId }, db);
  } catch (e) {
    console.error("Lab report issue after approval failed:", e.message);
    return {
      issued: false,
      reportError: e.status ? e.message : "The report could not be made. Please try again",
      ...NOT_FILED,
    };
  }
  return {
    issued: true,
    reportError: null,
    ...(await saveCompleteReport(target, { actorId, printedBy }, db)),
  };
}

export async function approveLabResults(
  target,
  {
    rows,
    only = null,
    clearedIds = [],
    machineIds = [],
    draftVersion = null,
    fingerprint = null,
    overrideReason = null,
    actorId = null,
    actorRole = "lab",
    printedBy = null,
  },
  db = pool,
) {
  const draft = await assertDraftVersion(target, draftVersion, db);
  const seen = await reportDataFor(target, db);
  if ((seen.fingerprint ?? null) !== fingerprint)
    throw bad(
      "The results changed since you opened them. Check the values shown now, then approve",
      409,
      "stale_results",
    );
  const machine = await machineResults(target, db);
  assertSeen(machine, machineIds);
  const held = only ? await heldBackFrom(target, { rows, machine, only }, db) : [];
  const isHeld = (item) => held.some((other) => sameField(item, other));
  const chosen = machine.filter((result) => machineIds.includes(result.id) && !isHeld(result));
  assertUsable(chosen, overrideReason);
  const recorded = await recordedResults(target, db);
  const cleared = only ? [] : recorded.filter((r) => clearedIds.includes(r.id)).map((r) => r.id);
  const done = await publish(
    target,
    {
      rows: rows.filter((row) => !isHeld(row)),
      machine,
      chosen,
      cleared,
      actorId,
      actorRole,
      reason: overrideReason,
    },
    db,
  );
  if (only) {
    await saveLabDraft(
      target,
      {
        rows: rows.filter((row) => !done.skipped.includes(row.testName)),
        clearedIds,
        draftVersion: draft?.version ?? null,
        actorId,
      },
      db,
    );
  } else {
    await dropDraft(target, draft?.version, db);
  }
  return {
    ...done,
    cleared: cleared.length,
    waiting: held.length,
    ...(await issueIfDue(target, { actorId, printedBy, updateOnly: held.length > 0 }, db)),
  };
}

async function targetsOf(ids, db) {
  const { rows } = await db.query(
    `SELECT DISTINCT r.lab_order_id::text AS "orderId", c.case_no AS "caseNo"
       FROM lab_analyzer_results r
       LEFT JOIN LATERAL (
         SELECT case_no FROM lab_cases
          WHERE r.lab_order_id IS NULL AND patient_case_no = r.lab_case_no
          ORDER BY case_date DESC LIMIT 1
       ) c ON TRUE
      WHERE r.id = ANY($1::bigint[])`,
    [ids],
  );
  return rows
    .filter(({ orderId, caseNo }) => orderId || caseNo)
    .map(({ orderId, caseNo }) => (orderId ? { orderId } : { caseNo }));
}

export async function verifyAndUpdateReports(
  ids,
  actorId,
  { overrideReason = null, mayIssue = false, printedBy = null } = {},
  db = pool,
) {
  const done = await verifyResults(ids, actorId, { overrideReason }, db);
  if (!mayIssue || !done.verified) return done;
  try {
    for (const target of await targetsOf(ids, db)) {
      if (!(await labReportState(target, db)).qrActive) continue;
      const { reportError } = await issueIfDue(target, { actorId, printedBy }, db);
      if (reportError) return { ...done, reportError };
    }
  } catch (e) {
    console.error("Lab report update after verifying failed:", e.message);
    return { ...done, reportError: "The report could not be updated" };
  }
  return done;
}
