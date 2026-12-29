import pool from "../../config/db.js";
import { machinesOnBillLine } from "../../../shared/machineStages.js";
import { getBookedWithoutVisit } from "./bookedForDay.js";
import { getMachines } from "./machineCatalog.js";
import { orderTests } from "./moStation.js";
import {
  VISIT_COLUMNS,
  dueForVisits,
  fail,
  getTestsDue,
  groupBy,
  loadVisit,
} from "./testsDueRead.js";

const NOT_COMING = ["no_show", "cancelled"];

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
