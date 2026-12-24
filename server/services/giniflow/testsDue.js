import pool from "../../config/db.js";
import { TESTS_DUE } from "../../../shared/testsDue.js";
import { machineFor, machinesOnBillLine } from "../../../shared/machineStages.js";
import { isLiveBillItem } from "./patientBill.js";
import { getBookedWithoutVisit } from "./bookedForDay.js";
import { getMachines } from "./machineCatalog.js";
import { orderTests } from "./moStation.js";
import { ONLINE_VISIT_SQL } from "./rxFollowups.js";

const NOT_COMING = ["no_show", "cancelled"];

const fail = (status, message) => Object.assign(new Error(message), { status });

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

const VISIT_COLUMNS = (v) => `${v}.id, ${v}.patient_id, ${v}.visit_date::text AS visit_date,
       ${ONLINE_VISIT_SQL(v)} AS online`;

const VISITS_CTE = `vv AS (SELECT * FROM jsonb_to_recordset($1::jsonb)
                             AS x(id uuid, patient_id int, visit_date date))`;

const visitsJson = (visits) =>
  JSON.stringify(
    visits.map((v) => ({ id: v.id, patient_id: v.patient_id, visit_date: v.visit_date })),
  );

const groupBy = (rows, key = "visit_id") => {
  const groups = new Map();
  for (const row of rows) {
    const id = String(row[key]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
};

const lastByKey = (rows) => new Map(rows.map((r) => [r.key, r.last_done]));

async function loadVisit(db, visitId) {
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

async function dueForVisits(db, visits) {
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

export async function decideTestsDue(
  visitId,
  { order = [], decline = [], urgency = null, actorId = null, station },
  db = pool,
) {
  const keys = [...order, ...decline];
  if (!keys.length) throw fail(400, "Choose the tests to order or decline");
  if (new Set(keys).size !== keys.length) throw fail(400, "A test is listed twice");
  if (order.length && !urgency) throw fail(400, "Choose when the tests are for");

  const { due } = await getTestsDue(visitId, db);
  const byKey = new Map(due.map((t) => [t.key, t]));
  const gone = keys.filter((k) => !byKey.has(k));
  if (gone.length)
    throw fail(
      409,
      "These tests are no longer due — they may have been ordered or answered from another screen",
    );

  const ordered = order.length
    ? await orderTests(
        visitId,
        { urgency, tests: order.map((k) => byKey.get(k).testName), actorId },
        db,
      )
    : null;
  const orderIdOf = (testName) =>
    ordered?.orders?.find((o) => o.tests.includes(testName))?.orderId ?? null;

  const visit = await loadVisit(db, visitId);
  const rows = keys.map((key) => {
    const test = byKey.get(key);
    const isOrder = order.includes(key);
    return {
      test_key: key,
      last_done: test.lastDone,
      decision: isOrder ? "ordered" : "declined",
      urgency: isOrder ? urgency : null,
      lab_order_id: isOrder ? orderIdOf(test.testName) : null,
    };
  });
  await db.query(
    `INSERT INTO giniflow_tests_due_decisions
       (visit_id, patient_id, test_key, last_done, decision, urgency, lab_order_id, decided_by, station)
     SELECT $1, $2, r.test_key, r.last_done, r.decision, r.urgency, r.lab_order_id, $3, $4
       FROM jsonb_to_recordset($5::jsonb)
         AS r(test_key text, last_done date, decision text, urgency text, lab_order_id uuid)
     ON CONFLICT (visit_id, test_key) DO NOTHING`,
    [visitId, visit.patient_id, actorId, station, JSON.stringify(rows)],
  );

  return {
    ordered: order.map((k) => byKey.get(k).label),
    declined: decline.map((k) => byKey.get(k).label),
    reachesReceptionToday: ordered?.reachesReceptionToday ?? false,
  };
}

async function testsOnVisitBills(db, visitIds, machines) {
  const { rows } = await db.query(
    `SELECT l.visit_id, l.bill_name
       FROM bill_lines l
       JOIN bills b ON b.id = l.bill_id
      WHERE l.visit_id = ANY($1::uuid[]) AND l.is_live AND b.status <> 'cancelled'`,
    [visitIds],
  );
  const onBill = new Map();
  for (const [visitId, lines] of groupBy(rows)) {
    onBill.set(visitId, new Set(lines.flatMap((r) => machinesOnBillLine(machines, r.bill_name))));
  }
  return onBill;
}

const notOnBill = (due, onBill) => (onBill ? due.filter((t) => !onBill.has(t.key)) : due);

export async function getBillTestsDue(visitId, db = pool) {
  const result = await getTestsDue(visitId, db);
  if (!result.due.length) return { due: [], visitDate: result.visitDate ?? null };
  const onBill = await testsOnVisitBills(db, [visitId], await getMachines(db));
  return { due: notOnBill(result.due, onBill.get(String(visitId))), visitDate: result.visitDate };
}

export async function getDayTestsDue(visitDate, db = pool) {
  const { rows: onFloor } = await db.query(
    `SELECT ${VISIT_COLUMNS("v")}, v.current_status AS status,
            v.appointment_time::text AS appointment_time,
            p.name, p.file_no, p.phone, COALESCE(doc.name, a.doctor_name) AS doctor
       FROM giniflow_visits v
       JOIN patients p ON p.id = v.patient_id
       LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
       LEFT JOIN appointments a ON a.id = v.appointment_id
      WHERE v.visit_date = $1::date
        AND v.current_status NOT IN (${NOT_COMING.map((s) => `'${s}'`).join(", ")})
        AND NOT COALESCE(p.is_blocked, FALSE)`,
    [visitDate],
  );
  const visits = [...onFloor, ...(await getBookedWithoutVisit(visitDate, db))];
  const due = await dueForVisits(db, visits);
  const withDue = visits.filter((v) => due.get(String(v.id))?.length);
  const onBill = withDue.length
    ? await testsOnVisitBills(
        db,
        withDue.map((v) => v.id),
        await getMachines(db),
      )
    : new Map();
  const patients = withDue
    .map((v) => ({
      visitId: v.booking_only ? null : v.id,
      patientId: v.patient_id,
      name: v.name,
      fileNo: v.file_no,
      phone: v.phone,
      doctor: v.doctor || null,
      status: v.status,
      slot: v.appointment_time ? v.appointment_time.slice(0, 5) : null,
      due: notOnBill(due.get(String(v.id)), onBill.get(String(v.id))).map(
        ({ testName, ...test }) => test,
      ),
    }))
    .filter((p) => p.due.length)
    .sort((a, b) => (a.slot || "99").localeCompare(b.slot || "99") || a.name.localeCompare(b.name));
  return { date: visitDate, patients };
}
