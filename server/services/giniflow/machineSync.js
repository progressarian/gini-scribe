import pool from "../../config/db.js";
import { linesForNurseTests, linesForOrder } from "../billing/visitLines.js";
import { testPriceForVisit } from "../pricing.js";
import {
  insertLabStepsForOrder,
  insertMachineStepsForOrders,
  procedureStepFor,
  raiseOrdersFromSteps,
  sampleTakenBeforeVisit,
  labCaseAlreadyReported,
  healthrayCaseTestNames,
} from "./journey.js";
import { isSameLabTest } from "../billing/testNames.js";
import { catalogTestsFor } from "../billing/testMatch.js";
import { followHealthrayCases } from "./labCaseReconcile.js";
import { machineFor } from "../../../shared/machineStages.js";
import { getMachines } from "./machineCatalog.js";
import { billSuppressor, cancelDeadBillTests } from "./testCancel.js";
import { LAB_TEST_STEP_IDS } from "../../../shared/journeyOrder.js";
import { BACK_FOR_TESTS } from "../../../shared/giniflowStatus.js";
import { reopenForTests } from "./lateTests.js";
import { restoreBilledAgainIn } from "./testRestore.js";
import { createLogger } from "../logger.js";
import { IST_TODAY, reopenResultsForNewOrder } from "./statusEngine.js";
import {
  billedLabLines,
  billedMachineLines,
  billedNurseTestLines,
  isLiveBillItem,
  NO_STORED_BILL,
  priceOrdersFromBill,
  repricePaidOrdersFromBill,
  storedBill,
  syncBillCharges,
  reconcileTestSteps,
} from "./patientBill.js";

const { log, error } = createLogger("Machine Sync");

const NEVER_ARRIVED = ["no_show", "cancelled"];
const FINISHED = ["dispensed", "exited"];

const alreadyRaised = async (client, visitId, machine) => {
  const { rows } = await client.query(
    `SELECT 1 FROM giniflow_lab_orders o
       JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE o.visit_id = $1 AND o.kind = 'machine' AND t.test_name = ANY($2::text[])
      LIMIT 1`,
    [visitId, machine.tests],
  );
  return rows.length > 0;
};

async function raiseOrder(client, visitId, machine, { amount }) {
  const testName = machine.tests[0];
  const price =
    amount > 0 ? amount : Number((await testPriceForVisit(visitId, testName, client)) ?? 0);
  const { rows } = await client.query(
    `INSERT INTO giniflow_lab_orders
       (visit_id, ordered_by, urgency, payment_status, amount_total,
        amount_paid, sample_status, kind)
     VALUES ($1, NULL, 'today', 'pending', $2, 0, 'payment_pending', 'machine')
     RETURNING id`,
    [visitId, price],
  );
  const orderId = rows[0].id;
  await reopenResultsForNewOrder(client, visitId);
  await client.query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
     VALUES ($1, $2, $3)`,
    [orderId, testName, price],
  );
  await client.query(
    `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, actor_id)
     VALUES ($1, 'payment', $2, 'system', NULL)`,
    [orderId, "pending"],
  );
  await linesForOrder(visitId, { labOrderId: orderId, testNames: [testName] }, null, client);
  return orderId;
}

const TARGET_SQL = `
  SELECT v.id AS visit_id, v.patient_id, v.visit_date, v.current_status, p.name
    FROM giniflow_visits v
    JOIN patients p ON p.id = v.patient_id
   WHERE v.id = $2
     AND NOT COALESCE(p.is_blocked, FALSE)
     AND v.current_status <> ALL($1::text[])`;

const notYetOrdered = async (client, visitId, lines) => {
  const { rows } = await client.query(
    `SELECT DISTINCT t.test_name
       FROM giniflow_lab_orders o
       JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE o.visit_id = $1 AND o.kind = 'lab' AND t.test_name = ANY($2::text[])`,
    [visitId, lines.map((l) => l.name)],
  );
  return lines.filter((l) => !rows.some((r) => r.test_name === l.name));
};

const billLineKey = (i) => (i.itemId != null ? `id:${i.itemId}` : `desc:${i.invoice}|${i.desc}`);

export const billedSinceExit = (beforeItems, labLines, machineLines) => {
  const seen = new Set(beforeItems.map(billLineKey));
  const added = (l) => !seen.has(billLineKey(l.line));
  return { lab: labLines.filter(added), machines: machineLines.filter(added) };
};

export async function syncMachineOrdersForVisit(visit, db = pool) {
  const bill = await storedBill(visit.patient_id, visit.visit_date, db);
  if (bill?.status !== "billed") return { raised: 0, lines: 0, labSteps: [], removed: null };
  return ordersFromBill(visit, db, bill, FINISHED.includes(visit.current_status) ? bill : null);
}

export const hasNewItems = (before, bill) => {
  const seen = new Set((before?.items || []).filter(isLiveBillItem).map(billLineKey));
  return (bill.items || []).some(
    (i) => isLiveBillItem(i) && i.category !== "consultation" && !seen.has(billLineKey(i)),
  );
};

async function ordersFromBill(visit, db, bill, beforeExit) {
  const closed = !!beforeExit;
  const machines = await getMachines(db);
  const lines = billedMachineLines(bill, machines);

  const client = await db.connect();
  let raised = 0;
  let labSteps = [];
  let removed = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM giniflow_visits WHERE id = $1 FOR NO KEY UPDATE`, [
      visit.visit_id,
    ]);
    await client.query(`SELECT id FROM bills WHERE visit_id = $1 ORDER BY id FOR UPDATE`, [
      visit.visit_id,
    ]);
    const skip = await billSuppressor(client, visit.visit_id);
    const liveLabLines = billedLabLines(bill, { skip });
    const liveLines = lines
      .map((l) => ({
        ...l,
        machines: l.machines.filter((m) => !skip({ kind: "machine", machineId: m, line: l.line })),
      }))
      .filter((l) => l.machines.length);
    let status = visit.current_status;
    if (closed) {
      const { lab: newLab, machines: newMachines } = billedSinceExit(
        beforeExit.items,
        liveLabLines,
        liveLines,
      );
      if (!newLab.length && !newMachines.length) {
        await client.query("COMMIT");
        return { raised: 0, lines: lines.length, labSteps: [], removed: null };
      }
      const late = await reopenForTests(client, visit.visit_id, {
        trigger: "healthray_bill",
        tests: [...newLab, ...newMachines].map((l) => l.name),
        stepIds: [
          ...(newLab.length ? LAB_TEST_STEP_IDS : []),
          ...new Set(newMachines.flatMap((l) => l.machines)),
        ],
      });
      if (!late.reopened) {
        await client.query("COMMIT");
        return { raised: 0, lines: lines.length, labSteps: [], removed: null };
      }
      status = BACK_FOR_TESTS;
      log("late", `${visit.name}: tests billed after exit — sent back for tests`);
    }
    const reopened = status === BACK_FOR_TESTS;
    if (
      liveLabLines.length &&
      !FINISHED.includes(status) &&
      !(await sampleTakenBeforeVisit(client, visit.visit_id)) &&
      (reopened || !(await labCaseAlreadyReported(client, visit.visit_id)))
    ) {
      const onHealthrayCase = await healthrayCaseTestNames(client, visit.visit_id);
      const catalogOf = await catalogTestsFor(client, [
        ...onHealthrayCase,
        ...liveLabLines.map((l) => l.name),
      ]);
      const caseCatalogs = new Set(onHealthrayCase.map((t) => catalogOf.get(t)).filter(Boolean));
      const missing = (await notYetOrdered(client, visit.visit_id, liveLabLines)).filter(
        (l) =>
          !onHealthrayCase.some((t) => isSameLabTest(t, l.name)) &&
          !caseCatalogs.has(catalogOf.get(l.name)),
      );
      if (missing.length) {
        const r = await raiseOrdersFromSteps(client, visit.visit_id, [
          { catalogId: "blood_sample", billedIn: "healthray", billedTests: missing },
        ]);
        if (r.labOrderId || r.outsideOrderId) {
          raised++;
          log("lab", `${visit.name}: ${missing.length} billed lab test(s) awaiting reception`);
        }
      }
      await client.query(
        `UPDATE giniflow_visit_steps SET status = 'pending'
          WHERE visit_id = $1 AND status = 'skipped'
            AND step_catalog_id = ANY($2::text[])`,
        [visit.visit_id, [...LAB_STEPS, "lab_processing_2"]],
      );
      labSteps = (await insertLabStepsForOrder(client, visit.visit_id)).added;
    }
    if (!closed) {
      const back = await restoreBilledAgainIn(client, visit.visit_id, [
        ...new Set(liveLines.flatMap((l) => l.machines)),
      ]);
      for (const r of back) {
        log("restored", `${visit.name}: ${r.tests.join(", ")} billed in HealthRay — cancel undone`);
      }
    }
    for (const line of liveLines) {
      for (const machineId of line.machines) {
        const machine = machineFor(machines, machineId);
        if (!machine || (await alreadyRaised(client, visit.visit_id, machine))) continue;
        await raiseOrder(client, visit.visit_id, machine, {
          amount: line.amountOf[machineId],
        });
        raised++;
        log("raise", `${visit.name}: ${machine.name} (${line.name})`);
      }
    }
    if (!FINISHED.includes(status)) {
      const followed = await followHealthrayCases(client, visit.visit_id);
      if (followed.collected || followed.reported) {
        log(
          "lab-case",
          `${visit.name}: ${followed.collected} order(s) collected, ${followed.reported} reported on the HealthRay case`,
        );
      }
    }
    const billedMachines = [...new Set(liveLines.flatMap((l) => l.machines))];
    if (billedMachines.length && !FINISHED.includes(status)) {
      labSteps = [
        ...labSteps,
        ...(await insertMachineStepsForOrders(client, visit.visit_id, billedMachines)).added,
      ];
    }
    if (!FINISHED.includes(status)) {
      const repriced = await priceOrdersFromBill(client, visit.visit_id, bill, machines);
      if (repriced)
        log("price", `${visit.name}: ${repriced} order(s) repriced to the HealthRay bill`);
      const paidReprice = await repricePaidOrdersFromBill(client, visit.visit_id, bill, machines);
      for (const r of paidReprice.repriced) {
        log(
          "price-paid",
          `${visit.name}: ${r.tests} — ₹${r.from} → ₹${r.to} (${r.lines.join("; ")})`,
        );
      }
      for (const r of paidReprice.wouldReprice) {
        log(
          "price-paid-dry",
          `${visit.name}: would reprice ${r.tests} — ₹${r.from} → ₹${r.to} (${r.lines.join("; ")})`,
        );
      }
      for (const r of paidReprice.refused) {
        log("price-paid-refused", `${visit.name}: ${r.tests} left as paid — ${r.reason}`);
      }
      if (await syncBillCharges(client, visit.visit_id, bill, machines, skip)) {
        log("charge", `${visit.name}: HealthRay charge(s) waiting at reception`);
      }
      const nurse = await linesForNurseTests(
        visit.visit_id,
        billedNurseTestLines(bill, { skip }),
        null,
        client,
      );
      if (nurse.added?.length) {
        log(
          "nurse",
          `${visit.name}: ${nurse.added.join(", ")} added to the bill (done by the nurse)`,
        );
      }
      const dead = await cancelDeadBillTests(client, visit.visit_id, bill, machines);
      if (dead.cancelled) {
        log("cancel", `${visit.name}: ${dead.cancelled} test(s) refunded or removed in HealthRay`);
      }
      for (const w of dead.wouldCancel) {
        log("cancel-dry", `${visit.name}: would cancel ${w.test} (${w.line}, ${w.reason})`);
      }
      for (const f of dead.failed) {
        error("cancel", `${visit.name}: could not cancel ${f.test} (${f.line}): ${f.error}`);
      }
      removed = await reconcileTestSteps(client, visit.visit_id, bill, machines);
      if (removed.removedSteps || removed.removedOrders) {
        log(
          "unbilled",
          `${visit.name}: cancelled ${removed.removedOrders} order(s), skipped ${removed.removedSteps} step(s) not on the bill`,
        );
      }
      for (const w of removed.wouldCancel) {
        log("unbilled-dry", `${visit.name}: would cancel ${w.test || w.step} (${w.reason})`);
      }
      for (const f of removed.failed) {
        error("unbilled", `${visit.name}: could not cancel ${f.test}: ${f.error}`);
      }
      for (const r of removed.refunds) {
        log(
          "unbilled",
          `${visit.name}: refund request ${r.status} on ${r.bill_no || "the Scribe bill"}`,
        );
      }
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return { raised, lines: lines.length, labSteps, removed };
}

export async function syncBillingForVisitId(visitId, db = pool) {
  const { rows } = await db.query(TARGET_SQL, [NEVER_ARRIVED, visitId]);
  if (!rows[0]) return { raised: 0, lines: 0, labSteps: [] };
  return syncMachineOrdersForVisit(rows[0], db);
}

const LAB_STEPS = ["lab_billing", "blood_sample"];

const visitIdFor = async (patientId, date, db) => {
  const { rows } = await db.query(
    `SELECT id FROM giniflow_visits WHERE patient_id = $1 AND visit_date = $2::date
      ORDER BY merged_into_visit_id NULLS FIRST LIMIT 1`,
    [patientId, date],
  );
  return rows[0]?.id ?? null;
};

const labDoneEarlierToday = async (patientId, date, db) => {
  const visitId = await visitIdFor(patientId, date, db);
  return !!visitId && sampleTakenBeforeVisit(db, visitId);
};

export async function healthrayBillSteps(patientId, { date = null, db = pool } = {}) {
  const { rows } = await db.query(
    `SELECT id AS patient_id, COALESCE($2::date, ${IST_TODAY})::text AS visit_date
       FROM patients WHERE id = $1::int`,
    [patientId, date],
  );
  const visit = rows[0];
  const bill =
    (visit && (await storedBill(visit.patient_id, visit.visit_date, db))) || NO_STORED_BILL;
  const empty = { labTests: [], machines: [], steps: [], procedure: null, readAt: bill.readAt };
  if (bill.status !== "billed") return { ...empty, status: "none" };
  const visitId = await visitIdFor(visit.patient_id, visit.visit_date, db);
  const skip = visitId ? await billSuppressor(db, visitId) : () => false;
  const labLines = (await labDoneEarlierToday(visit.patient_id, visit.visit_date, db))
    ? []
    : billedLabLines(bill, { skip });
  const labTests = labLines.map((l) => l.name);
  const machines = await getMachines(db);
  const machineIds = [
    ...new Set(
      billedMachineLines(bill, machines).flatMap((l) =>
        l.machines.filter((m) => !skip({ kind: "machine", machineId: m, line: l.line })),
      ),
    ),
  ];
  const ids = [
    ...(labTests.length ? LAB_STEPS : machineIds.length ? ["lab_billing"] : []),
    ...machineIds,
  ];
  const procedure = await procedureStepFor(db, bill, machines);
  if (!ids.length)
    return { ...empty, procedure, status: procedure ? "procedures_only" : "no_tests" };

  const { rows: catalog } = await db.query(
    `SELECT id, name, default_duration_min, station, assigned_role, chain_status,
            COALESCE(machine, FALSE) AS machine
       FROM flow_step_catalog WHERE id = ANY($1) AND COALESCE(is_active, TRUE)`,
    [ids],
  );
  const steps = ids
    .map((id) => catalog.find((c) => c.id === id))
    .filter(Boolean)
    .map((c) => ({
      catalogId: c.id,
      name: c.name,
      minutes: c.default_duration_min,
      station: c.station,
      role: c.assigned_role,
      chainStatus: c.chain_status,
      machine: c.machine,
      billedIn: "healthray",
      ...(c.id === "blood_sample" ? { tests: labTests, billedTests: labLines } : {}),
    }));
  return {
    status: "ok",
    readAt: bill.readAt,
    labTests,
    machines: machineIds.map((id) => machineFor(machines, id)?.name || id),
    steps,
    procedure,
  };
}
