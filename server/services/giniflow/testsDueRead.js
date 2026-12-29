import crypto from "node:crypto";
import pool from "../../config/db.js";
import { TESTS_DUE, needsTestHistory } from "../../../shared/testsDue.js";
import { machineFor, machinesOnBillLine } from "../../../shared/machineStages.js";
import { billedStepIds, isLiveBillItem } from "./patientBill.js";
import { getMachines } from "./machineCatalog.js";
import { ONLINE_VISIT_SQL } from "./rxFollowups.js";
import { IST_TODAY } from "./istDay.js";

export const fail = (status, message) => Object.assign(new Error(message), { status });

const addMonths = (ymd, months) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(d, lastDay));
  return date.toISOString().slice(0, 10);
};

const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b);

const flatName = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

function testsWithMachines(machines) {
  return TESTS_DUE.map((test) => {
    const machine = machineFor(machines, test.key);
    return {
      ...test,
      orderName: machine?.tests?.[0] || null,
      names: (machine?.tests || []).map(flatName).filter(Boolean),
      docTypes: [...new Set([...test.docTypes, ...(machine?.docTypes || [])])],
    };
  }).filter((test) => test.orderName);
}

export const VISIT_COLUMNS = (v) => `${v}.id, ${v}.patient_id, ${v}.visit_date::text AS visit_date,
       ${ONLINE_VISIT_SQL(v)} AS online`;

const VISITS_CTE = `vv AS (SELECT * FROM jsonb_to_recordset($1::jsonb)
                             AS x(id uuid, patient_id int, visit_date date))`;

const visitsJson = (visits) =>
  JSON.stringify(
    visits.map((v) => ({ id: v.id, patient_id: v.patient_id, visit_date: v.visit_date })),
  );

export const groupBy = (rows, key = "visit_id") => {
  const groups = new Map();
  for (const row of rows) {
    const id = String(row[key]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
};

const lastByKey = (rows) => new Map(rows.map((r) => [r.key, r.last_done]));

export async function loadVisit(db, visitId) {
  const { rows } = await db.query(
    `SELECT ${VISIT_COLUMNS("v")} FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) throw fail(404, "Visit not found");
  return rows[0];
}

async function lastReports(db, visits, tests) {
  const wanted = tests.map((t) => ({
    key: t.key,
    doc_types: t.docTypes,
    pattern: t.docPattern || null,
  }));
  const { rows } = await db.query(
    `WITH ${VISITS_CTE}
     SELECT vv.id AS visit_id, w.key,
            MAX(COALESCE(d.doc_date, d.created_at::date))::text AS last_done
       FROM vv
      CROSS JOIN jsonb_to_recordset($2::jsonb) AS w(key text, doc_types jsonb, pattern text)
       JOIN documents d
         ON d.patient_id = vv.patient_id
        AND d.doc_type IN (SELECT jsonb_array_elements_text(w.doc_types))
        AND COALESCE(d.doc_date, d.created_at::date) <= vv.visit_date
        AND (w.pattern IS NULL
             OR concat_ws(' ', d.title, d.file_name, left(d.extracted_text, 20000)) ~* w.pattern)
      GROUP BY vv.id, w.key`,
    [visitsJson(visits), JSON.stringify(wanted)],
  );
  return groupBy(rows);
}

async function machineOrders(db, visits, names) {
  const { rows } = await db.query(
    `WITH ${VISITS_CTE}
     SELECT vv.id AS visit_id,
            regexp_replace(lower(t.test_name), '[^a-z0-9]+', '', 'g') AS flat_name,
            v.visit_date::text AS visit_date, v.id = vv.id AS this_visit
       FROM vv
       JOIN giniflow_visits v ON v.patient_id = vv.patient_id
       JOIN giniflow_lab_orders o ON o.visit_id = v.id
       JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE regexp_replace(lower(t.test_name), '[^a-z0-9]+', '', 'g') = ANY($2)
        AND ((v.id = vv.id AND o.sample_status <> 'cancelled')
             OR (v.visit_date < vv.visit_date
                 AND (o.sample_status = 'reported' OR t.status = 'reported')))`,
    [visitsJson(visits), names],
  );
  return groupBy(rows);
}

async function lastResults(db, visits, tests) {
  const wanted = tests.flatMap((t) => (t.resultNames || []).map((name) => ({ key: t.key, name })));
  if (!wanted.length) return new Map();
  const { rows } = await db.query(
    `WITH ${VISITS_CTE}
     SELECT vv.id AS visit_id, w.key, MAX(r.test_date)::text AS last_done
       FROM vv
      CROSS JOIN jsonb_to_recordset($2::jsonb) AS w(key text, name text)
       JOIN lab_results r
         ON r.patient_id = vv.patient_id
        AND COALESCE(r.canonical_name, r.test_name) = w.name
        AND (r.result IS NOT NULL OR NULLIF(BTRIM(r.result_text), '') IS NOT NULL)
        AND r.test_date <= vv.visit_date
      GROUP BY vv.id, w.key`,
    [visitsJson(visits), JSON.stringify(wanted)],
  );
  return groupBy(rows);
}

async function billedLines(db, visits) {
  const { rows } = await db.query(
    `WITH ${VISITS_CTE}
     SELECT vv.id AS visit_id, i AS item, b.bill_date::text AS billed_on
       FROM vv
       JOIN giniflow_patient_bills b
         ON b.patient_id = vv.patient_id AND b.status = 'billed' AND b.bill_date <= vv.visit_date
      CROSS JOIN LATERAL jsonb_array_elements(b.items) i
     UNION ALL
     SELECT vv.id, jsonb_build_object('desc', l.bill_name), v.visit_date::text
       FROM vv
       JOIN giniflow_visits v ON v.patient_id = vv.patient_id AND v.visit_date <= vv.visit_date
       JOIN bill_lines l ON l.visit_id = v.id
       JOIN bills b ON b.id = l.bill_id
      WHERE l.is_live AND b.status = 'final'`,
    [visitsJson(visits)],
  );
  return groupBy(rows);
}

async function decidedKeys(db, visitIds) {
  const { rows } = await db.query(
    `SELECT visit_id, test_key FROM giniflow_tests_due_decisions WHERE visit_id = ANY($1::uuid[])`,
    [visitIds],
  );
  return groupBy(rows);
}

function dueForVisit(visit, tests, machines, found) {
  const id = String(visit.id);
  const reports = lastByKey(found.reports.get(id) || []);
  const results = lastByKey(found.results.get(id) || []);
  const decided = new Set((found.decided.get(id) || []).map((r) => r.test_key));

  const orderedNow = new Set();
  const floorLast = new Map();
  const keyOfName = new Map(tests.flatMap((t) => t.names.map((n) => [n, t.key])));
  for (const row of found.orders.get(id) || []) {
    const key = keyOfName.get(row.flat_name);
    if (!key) continue;
    if (row.this_visit) orderedNow.add(key);
    else floorLast.set(key, later(floorLast.get(key), row.visit_date));
  }

  const billLast = new Map();
  for (const { item, billed_on: billedOn } of found.bills.get(id) || []) {
    if (!item?.desc || !isLiveBillItem(item)) continue;
    for (const key of machinesOnBillLine(machines, item.desc))
      billLast.set(key, later(billLast.get(key), billedOn));
  }

  return tests.flatMap((test) => {
    if (orderedNow.has(test.key) || decided.has(test.key)) return [];
    const recorded = [
      ["result", results.get(test.key)],
      ["floor", floorLast.get(test.key)],
      ["bill", billLast.get(test.key)],
    ].reduce((best, entry) => (entry[1] && (!best || entry[1] > best[1]) ? entry : best), null);
    const report = reports.get(test.key) || null;
    const [source, lastDone] =
      recorded && !(report && report > recorded[1]) ? recorded : report ? ["report", report] : [];
    if (!lastDone || addMonths(lastDone, test.months) > visit.visit_date) return [];
    return [
      {
        key: test.key,
        label: test.label,
        months: test.months,
        testName: test.orderName,
        lastDone,
        source,
      },
    ];
  });
}

export async function dueForVisits(db, visits) {
  const inPerson = visits.filter((v) => !v.online);
  const due = new Map(visits.map((v) => [String(v.id), []]));
  if (!inPerson.length) return due;
  const machines = await getMachines(db);
  const tests = testsWithMachines(machines);
  if (!tests.length) return due;

  const [reports, results, bills, orders, decided] = await Promise.all([
    lastReports(db, inPerson, tests),
    lastResults(db, inPerson, tests),
    billedLines(db, inPerson),
    machineOrders(
      db,
      inPerson,
      tests.flatMap((t) => t.names),
    ),
    decidedKeys(
      db,
      inPerson.map((v) => v.id),
    ),
  ]);
  const found = { reports, results, bills, orders, decided };
  for (const visit of inPerson) {
    due.set(String(visit.id), dueForVisit(visit, tests, machines, found));
  }
  return due;
}

export async function getTestsDue(visitId, db = pool) {
  const visit = await loadVisit(db, visitId);
  if (visit.online) return { due: [] };
  const due = await dueForVisits(db, [visit]);
  return { due: due.get(String(visit.id)) || [], visitDate: visit.visit_date };
}

async function orderedKeys(db, visit) {
  const tests = testsWithMachines(await getMachines(db));
  const orders = await machineOrders(
    db,
    [visit],
    tests.flatMap((t) => t.names),
  );
  const names = new Set(
    (orders.get(String(visit.id)) || []).filter((r) => r.this_visit).map((r) => r.flat_name),
  );
  return tests.filter((t) => t.names.some((name) => names.has(name))).map((t) => t.key);
}

export async function historyTestsToPlan(visit, db = pool) {
  const due = await dueForVisits(db, [visit]);
  const ordered = await orderedKeys(db, visit);
  const keys = [...(due.get(String(visit.id)) || []).map((t) => t.key), ...ordered];
  return [...new Set(keys)].filter(needsTestHistory);
}

export async function historyTestsForPatient(patientId, visitId = null, db = pool) {
  if (visitId) {
    const visit = await loadVisit(db, visitId);
    if (visit.patient_id !== patientId) throw fail(404, "Visit not found");
    return historyTestsToPlan(visit, db);
  }
  const { rows } = await db.query(`SELECT ${IST_TODAY}::text AS today`);
  return historyTestsToPlan(
    { id: crypto.randomUUID(), patient_id: patientId, visit_date: rows[0].today },
    db,
  );
}

export async function withoutUnneededTests(steps, visit, bill, machines, db = pool) {
  const isTemplateTest = (s) => s.source === "template" && needsTestHistory(s.catalogId);
  if (!steps.some(isTemplateTest)) return steps;
  const keep = new Set([
    ...(await historyTestsToPlan(visit, db)),
    ...(bill?.status === "billed" ? billedStepIds(bill, machines) : []),
  ]);
  return steps.filter((s) => !isTemplateTest(s) || keep.has(s.catalogId));
}
