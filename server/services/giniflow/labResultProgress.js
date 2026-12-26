import pool from "../../config/db.js";
import { LAB_SIDE } from "../../../shared/labRoute.js";
import { LAB_RUNGS } from "../../../shared/labStages.js";
import { machineRouter } from "../labBridge/machines.js";
import { catalogRowsFor } from "./labCatalog.js";
import { draftsReady } from "./labDraftStore.js";
import { fileOnlyTests } from "./labResults.js";
import { missingValues, resultsForTest, valueCount } from "./labResultRules.js";

const CACHE_MS = 60_000;
const MAX_ROUTERS = 20;
const FINISHED_ORDERS = ["uploaded", "reported", "sent_outside", "cancelled"];
const LAB_BUCKETS = [...new Set(LAB_RUNGS.map((rung) => rung.bucket))];

const groupCache = new Map();
const routerCache = new Map();

const isFresh = (entry) => entry && Date.now() - entry.at < CACHE_MS;

async function groupsFor(tests, db) {
  const stale = tests.filter((test) => !isFresh(groupCache.get(test)));
  if (stale.length) {
    const params = await catalogRowsFor(stale, {}, db);
    const asFile = await fileOnlyTests(stale, db);
    for (const test of stale) {
      groupCache.set(test, {
        at: Date.now(),
        group: {
          test,
          asFile: asFile.has(test),
          params: params.get(test) || [{ testName: test }],
        },
      });
    }
  }
  return new Map(tests.map((test) => [test, groupCache.get(test).group]));
}

async function routerFor(testNames, caseNos, db) {
  const key = JSON.stringify([[...testNames].sort(), [...caseNos].sort()]);
  const cached = routerCache.get(key);
  if (isFresh(cached)) return cached.router;
  const router = await machineRouter({ testNames, caseNos }, db);
  if (routerCache.size >= MAX_ROUTERS) routerCache.clear();
  routerCache.set(key, { at: Date.now(), router });
  return router;
}

const keyBy = (rows, idOf) => {
  const byId = new Map();
  for (const row of rows) byId.set(idOf(row), [...(byId.get(idOf(row)) || []), row]);
  return byId;
};

const caseKey = (caseNo) => `case:${caseNo}`;

async function savedValues(orderIds, caseNos, db) {
  const { rows } = await db.query(
    `SELECT lab_order_id, lab_case_no, test_name, canonical_name, panel_name,
            COALESCE(result::text, result_text) AS value, unit, flag, is_critical
       FROM lab_results
      WHERE lab_order_id = ANY($1::uuid[]) OR lab_case_no = ANY($2::text[])
      ORDER BY id`,
    [orderIds, caseNos],
  );
  return keyBy(
    rows.map((row) => ({
      owner: row.lab_order_id ?? caseKey(row.lab_case_no),
      testName: row.test_name,
      canonicalName: row.canonical_name,
      panelName: row.panel_name,
      value: row.value,
      unit: row.unit,
      flag: row.flag,
      critical: row.is_critical === true,
    })),
    (row) => row.owner,
  );
}

async function arrivedValues(orderIds, caseByLabNo, db) {
  const { rows } = await db.query(
    `SELECT r.lab_order_id, r.lab_case_no, c.name AS test_name,
            concat(r.comparator, r.value_text) AS value, r.unit, r.range_flag, r.is_critical,
            a.name AS analyzer_name
       FROM lab_analyzer_results r
       JOIN lab_analyzers a ON a.id = r.analyzer_id
       JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
      WHERE r.status = 'pending'
        AND (r.lab_order_id = ANY($1::uuid[]) OR r.lab_case_no = ANY($2::text[]))
      ORDER BY r.id`,
    [orderIds, [...caseByLabNo.keys()]],
  );
  return keyBy(
    rows.map((row) => ({
      owner: row.lab_order_id ?? caseKey(caseByLabNo.get(row.lab_case_no)),
      testName: row.test_name,
      value: row.value,
      unit: row.unit,
      flag: row.range_flag === "N" ? null : row.range_flag,
      critical: row.is_critical === true,
      machine: row.analyzer_name,
      needsApproval: true,
    })),
    (row) => row.owner,
  );
}

async function draftValues(orderIds, caseNos, db) {
  if (!(await draftsReady(db))) return new Map();
  const { rows } = await db.query(
    `SELECT lab_order_id, lab_case_no, rows FROM lab_result_drafts
      WHERE lab_order_id = ANY($1::uuid[]) OR lab_case_no = ANY($2::text[])`,
    [orderIds, caseNos],
  );
  return new Map(
    rows.map((row) => [
      row.lab_order_id ?? caseKey(row.lab_case_no),
      row.rows.map((value) => ({
        testName: value.testName,
        panelName: value.panelName,
        value: String(value.value ?? value.valueText ?? ""),
        unit: value.unit,
        flag: value.flag ?? null,
        critical: value.isCritical === true,
        needsApproval: true,
      })),
    ]),
  );
}

const withDrafts = (arrived, drafts) => {
  const all = new Map(arrived);
  for (const [owner, values] of drafts) {
    const machine = arrived.get(owner) || [];
    const names = new Set(machine.map((value) => value.testName));
    all.set(owner, [...machine, ...values.filter((value) => !names.has(value.testName))]);
  }
  return all;
};

const TEST_STATE = { IN: "in", REVIEW: "review", PARTIAL: "partial", WAITING: "waiting" };

function stateOf({ total, waiting, missing }) {
  if (!waiting.length) return TEST_STATE.IN;
  if (!missing.length) return TEST_STATE.REVIEW;
  return missing.length < total ? TEST_STATE.PARTIAL : TEST_STATE.WAITING;
}

const shownValue = ({ testName, value, unit, flag, critical, machine, needsApproval }) => ({
  testName,
  value,
  unit,
  flag,
  critical,
  machine: machine ?? null,
  needsApproval: !!needsApproval,
});

function testProgress(group, saved, arrived, machines) {
  const total = valueCount(group);
  const waiting = missingValues(group, saved);
  const missing = missingValues(group, [...saved, ...arrived]);
  const own = resultsForTest(group, saved);
  const savedNames = new Set(own.map((value) => value.testName));
  const unapproved = resultsForTest(group, arrived).filter((v) => !savedNames.has(v.testName));
  return {
    name: group.test,
    state: stateOf({ total, waiting, missing }),
    asFile: !!group.asFile,
    total,
    got: total - waiting.length,
    toApprove: waiting.length - missing.length,
    missing,
    machines,
    values: [...own, ...unapproved].map(shownValue),
  };
}

const sumOf = (tests, field) => tests.reduce((sum, test) => sum + test[field], 0);

function progressOf(tests) {
  const done = tests.filter((test) => test.state === TEST_STATE.IN).length;
  return {
    total: tests.length,
    done,
    complete: tests.length > 0 && done === tests.length,
    started: tests.some((test) => test.values.length > 0),
    valuesIn: sumOf(tests, "got"),
    valuesTotal: sumOf(tests, "total"),
    toApprove: sumOf(tests, "toApprove"),
    tests,
  };
}

const inHouseTests = (order) =>
  order.tests
    .filter((test) => order.outsourced || test.side !== LAB_SIDE.OUTSIDE)
    .map((test) => test.name);

const caseIsOpen = (item) =>
  !item.reported &&
  !item.hasReport &&
  !item.sentOutside &&
  !(item.actions || []).some((action) => action.action === "report_uploaded");

const finishedWithoutReport = (queue) => [
  ...LAB_BUCKETS.flatMap((bucket) => queue[bucket] || [])
    .filter((order) => order.sampleStatus === "uploaded" && !order.reportUrl)
    .map((order) => ({
      target: order,
      owner: order.orderId,
      labNo: order.labNo,
      tests: inHouseTests(order),
      finished: true,
    })),
  ...(queue.healthray || [])
    .flatMap((row) => row.caseList || [])
    .filter((item) => !caseIsOpen(item) && !item.reported && !item.hasReport && !item.sentOutside)
    .map((item) => ({
      target: item,
      owner: caseKey(item.caseNo),
      labNo: item.labNo,
      tests: item.tests,
      finished: true,
    })),
];

const jobsIn = (queue) => [
  ...LAB_BUCKETS.flatMap((bucket) => queue[bucket] || [])
    .filter((order) => !FINISHED_ORDERS.includes(order.sampleStatus))
    .map((order) => ({
      target: order,
      owner: order.orderId,
      labNo: order.labNo,
      tests: inHouseTests(order),
      running: ["processing", "results_ready"].includes(order.sampleStatus),
    })),
  ...(queue.healthray || [])
    .flatMap((row) => row.caseList || [])
    .filter(caseIsOpen)
    .map((item) => ({
      target: item,
      owner: caseKey(item.caseNo),
      labNo: item.labNo,
      tests: item.tests,
      running: !item.synced && ["processing", "results"].includes(item.stage?.key),
    })),
];

export async function withResultProgress(queue, db = pool) {
  const jobs = [...jobsIn(queue), ...finishedWithoutReport(queue)];
  if (!jobs.length) return queue;
  const orderIds = jobs.filter((job) => job.target.orderId).map((job) => job.owner);
  const cases = jobs.filter((job) => job.target.caseNo);
  const caseByLabNo = new Map(cases.map((job) => [job.labNo, job.target.caseNo]));
  const saved = await savedValues(
    orderIds,
    cases.map((job) => job.target.caseNo),
    db,
  );
  const arrived = withDrafts(
    await arrivedValues(orderIds, caseByLabNo, db),
    await draftValues(
      orderIds,
      cases.map((job) => job.target.caseNo),
      db,
    ),
  );
  const shown = jobs.filter((job) => job.running || saved.has(job.owner) || arrived.has(job.owner));
  if (!shown.length) return queue;
  const names = [...new Set(shown.flatMap((job) => job.tests))];
  const groups = await groupsFor(names, db);
  const open = shown.filter((job) => !job.finished);
  const router = await routerFor(
    [...new Set(open.flatMap((job) => job.tests))],
    open.map((job) => job.labNo).filter(Boolean),
    db,
  );
  const machineName = new Map(router.machines.map((machine) => [machine.modelId, machine.name]));
  for (const job of shown) {
    const tests = job.tests.map((test) =>
      testProgress(
        groups.get(test),
        saved.get(job.owner) || [],
        arrived.get(job.owner) || [],
        job.finished ? [] : router.route(test, job.labNo).modelIds.map((id) => machineName.get(id)),
      ),
    );
    if (job.finished) {
      job.target.finishedStates = Object.fromEntries(tests.map((t) => [t.name, t.state]));
    } else {
      job.target.resultProgress = progressOf(tests);
    }
  }
  return queue;
}
