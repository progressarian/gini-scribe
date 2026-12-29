import { patientAgeSql } from "../patientAgeSql.js";
import { patientsWithoutConsent } from "../compliance/consents.js";
import pool from "../../config/db.js";
import { draftAtCheckIn, refuseOrderOnBill } from "../billing/visitLines.js";
import { billTakesTestPayments } from "../../../shared/manualFloor.js";
import { catalogBasePriceSql, consultationRateJoinSql, orderTestPricesFor } from "../pricing.js";
import {
  BACK_FOR_TESTS,
  STATUS_LABEL,
  chainIndex,
  isChainStatus,
  isExceptionStatus,
} from "../../../shared/giniflowStatus.js";
import { advanceStatus, IST_TODAY } from "./statusEngine.js";
import { syncLabStepsFromLab, suggestVisitType } from "./journey.js";
import {
  JOURNEY_STEPS_SQL,
  QUEUE_TOKEN_SQL,
  RECENT_CONSULT_SQL,
  PRIOR_VISITS_SQL,
} from "./stepSql.js";
import { journeyProgress } from "../../../shared/journeyOrder.js";
import { PHONE_DIGITS, toLocal10 } from "../../../shared/phone.js";
import { searchDayVisits } from "./board.js";
import { getMachines } from "./machineCatalog.js";
import {
  CASE_CANCELLABLE_SQL,
  LIVE_LAB_CASE_SQL,
  ORDER_CANCELLABLE_SQL,
  ORDER_OUTPUT_SQL,
  caseFromEarlierLabOnlyVisit,
} from "./testsHold.js";
import {
  billDiscountOn,
  billedLabLines,
  combinedBillLineOf,
  isLiveBillItem,
  testsOnBill,
} from "./patientBill.js";
import { blockDetail } from "../patientBlockView.js";
import { mirrorFloorStatus } from "../appointmentStatus.js";
import { createWalkinBooking } from "../walkinBooking.js";
import {
  LAB_ONLY_DOCTOR,
  awaitsAppointmentArrivalSql,
  billedConsultantSql,
  consultBookingSql,
  canBecomeLabOnlySql,
  labOnlyPredicate,
} from "./labOnlyVisits.js";
import {
  CLAIM_STATE,
  collectiblePaise,
  derivePaymentStatus,
  opensLabGate,
  outstandingPaise,
  paise,
  rupeesFromPaise,
} from "../../../shared/labPayment.js";
import { twoConsultSql } from "./visitConsults.js";
import { directConsultSql, sqlKey } from "../../../shared/directConsult.js";
import { ORDERED_AFTER_CONSULT_SQL } from "../billing/afterConsult.js";
import { HELD_ORDER_SQL } from "./cancelHold.js";
import { homeForDay } from "./homeSampleRecords.js";
import {
  CONFIRMED_PATIENT_SQL,
  EXPECTED_STATUSES,
  LISTED_AT_RECEPTION_SQL,
  awaitedPatients,
  openAwaitedVisit,
} from "./confirmedBookings.js";
import { orderCancelStage } from "../../../shared/testCancelStages.js";
import {
  HOME_COLLECTION_SQL,
  ORDER_COLLECTED_SQL,
  VISIT_HOME_SAMPLE_SQL,
  homeSampleOf,
} from "./homeCollection.js";
import { lockVisitOfOrder } from "./visitGate.js";

// Reception: the payment desk between the MO ordering tests and the lab
// collecting a sample.
//
// The gate this screen exists to enforce (brief §2.2): the lab may not collect
// a sample until the order is paid or an insurance claim is approved. Reception
// is what moves an order across that line, so every action here is logged to
// giniflow_lab_order_events — a payment dispute a week later is answered from
// that log, not from a status column that only shows the present.

const ORDER_SELECT = `
  SELECT o.id, o.visit_id, o.urgency, o.payment_status, o.sample_status, o.kind, o.scheme_code,
         o.amount_total, o.amount_paid, o.amount_claimed, o.created_at, o.updated_at,
         o.insurer, o.policy_no, o.claim_no, o.claim_state, o.claim_note, o.version,
         p.id AS patient_id, p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex,
         d.short_name AS ordered_by,
         claim_ev.actor_id AS claim_submitted_by,
         COALESCE(cs.short_name, cs.name) AS claim_submitted_by_name,
         COALESCE(ca.short_name, ca.name) AS claim_approved_by_name,
         paid_ev.occurred_at AS paid_at,
         bill.items AS bill_items,
         ${ORDER_CANCELLABLE_SQL("o")} AS can_cancel,
         ${ORDER_OUTPUT_SQL("o")} AS has_output,
         ${HELD_ORDER_SQL("o")} AS cancel_held,
         ${ORDERED_AFTER_CONSULT_SQL("o.visit_id", "o.created_at")} AS after_consult,
         ${HOME_COLLECTION_SQL("v")} AS home_collection,
         ${ORDER_COLLECTED_SQL("o")} AS collected_info,
         CASE WHEN o.kind = 'lab' THEN COALESCE((
           SELECT json_agg(json_build_object('caseNo', lc.case_no, 'tests', lc.test_names)
                           ORDER BY lc.case_no)
             FROM lab_cases lc
            WHERE lc.case_date = v.visit_date
              AND (lc.patient_id = v.patient_id
                   OR (lc.patient_id IS NULL
                       AND lc.raw_list_json->'patient'->>'healthray_uid' = p.file_no))
              AND ${CASE_CANCELLABLE_SQL("lc")}
              AND NOT EXISTS (SELECT 1 FROM giniflow_lab_orders o2
                               WHERE o2.visit_id = o.visit_id AND o2.id <> o.id
                                 AND o2.urgency = 'today' AND o2.kind = 'lab')), '[]'::json)
         ELSE '[]'::json END AS cancellable_cases,
         COALESCE(t.tests, '[]'::json) AS tests
    FROM giniflow_lab_orders o
    JOIN giniflow_visits v ON v.id = o.visit_id
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors d ON d.id = o.ordered_by
    LEFT JOIN giniflow_patient_bills bill
      ON bill.patient_id = v.patient_id AND bill.bill_date = v.visit_date
     AND bill.status = 'billed'
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('id', lt.id, 'name', lt.test_name, 'price', lt.price)
                      ORDER BY lt.test_name) AS tests
        FROM giniflow_lab_order_tests lt WHERE lt.lab_order_id = o.id
    ) t ON TRUE
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_lab_order_events e
       WHERE e.lab_order_id = o.id
         AND ((e.track = 'payment'
               AND e.status IN ('paid', 'part_paid', 'insurance_claim', 'claim_approved'))
              OR (e.track = 'sample' AND e.status = 'paid'))
       ORDER BY e.track = 'payment' DESC, occurred_at DESC LIMIT 1
    ) paid_ev ON TRUE
    LEFT JOIN LATERAL (
      SELECT actor_id FROM giniflow_lab_order_events e
       WHERE e.lab_order_id = o.id AND e.track = 'payment' AND e.status = 'insurance_claim'
       ORDER BY occurred_at DESC LIMIT 1
    ) claim_ev ON TRUE
    LEFT JOIN doctors cs ON cs.id = claim_ev.actor_id
    LEFT JOIN doctors ca ON ca.id = o.claim_approved_by
   WHERE v.visit_date = $1::date
     AND NOT COALESCE(p.is_blocked, FALSE)
     -- Brief §2.3 trigger 2: only tests ordered FOR TODAY reach reception. A test
     -- ordered today for the next visit is not money to collect today, and
     -- showing it would have reception chasing payment for a sample nobody is
     -- taking.
     AND o.urgency = 'today'
     -- A patient who never arrived or has gone home is not at the counter.
     AND v.current_status NOT IN ('no_show', 'cancelled')`;

// An order written before amount_total existed carries the price only on its
// test lines. The card falls back to their sum, so the money maths has to use
// the same figure — reading the raw column there would call such an order
// settled while the card still shows what it is worth.
const totalOf = (r) =>
  Number(r.amount_total) || (r.tests || []).reduce((s, t) => s + Number(t.price || 0), 0);

const moneyOf = (r) => ({
  amountTotal: totalOf(r),
  amountPaid: r.amount_paid,
  amountClaimed: r.amount_claimed,
  claimState: r.claim_state,
});

const shape = (r) => ({
  orderId: r.id,
  visitId: r.visit_id,
  patientId: r.patient_id,
  name: r.name,
  fileNo: r.file_no,
  age: r.age,
  sex: r.sex,
  orderedBy: r.ordered_by,
  urgency: r.urgency,
  kind: r.kind,
  paymentStatus: r.payment_status,
  sampleStatus: r.sample_status,
  insurer: r.insurer,
  policyNo: r.policy_no,
  claimNo: r.claim_no,
  claimState: r.claim_state,
  claimNote: r.claim_note,
  version: r.version,
  claimSubmittedBy: r.claim_submitted_by,
  claimSubmittedByName: r.claim_submitted_by_name,
  claimApprovedByName: r.claim_approved_by_name,
  tests: r.tests || [],
  // The amount the order itself recorded — what the patient was quoted. Falls
  // back to summing the lines for orders created before amount_total was written.
  total: totalOf(r),
  paid: Number(r.amount_paid),
  claimed: Number(r.amount_claimed),
  // Two different numbers the desk needs: what the order still owes, and what
  // of it can be taken in cash rather than being with an insurer.
  outstanding: rupeesFromPaise(outstandingPaise(moneyOf(r))),
  collectible: rupeesFromPaise(collectiblePaise(moneyOf(r))),
  orderedAt: r.created_at ? new Date(r.created_at).toISOString() : null,
  afterConsult: !!r.after_consult,
  paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
  canCancel: !!r.can_cancel,
  cancelStage: orderCancelStage({
    kind: r.kind,
    sampleStatus: r.sample_status,
    hasOutput: r.has_output,
  }),
  cancelHeld: !!r.cancel_held,
  cancellableCases: r.cancellable_cases || [],
  homeCollection: !!r.home_collection,
  homeSample: r.collected_info?.site
    ? { site: r.collected_info.site, by: r.collected_info.by, at: r.collected_info.at }
    : null,
});

const isAwaitingSample = (o) =>
  opensLabGate(o.paymentStatus) && ["ordered", "payment_pending", "paid"].includes(o.sampleStatus);

const visitsOf = (rows) => new Set(rows.map((row) => row.visitId));

const paymentCounts = (orders, charges = [], healthrayLab = []) => {
  const pendingOrders = orders.filter((o) => !opensLabGate(o.paymentStatus));
  const waiting = visitsOf([...pendingOrders, ...charges, ...healthrayLab]);
  const awaitingSample = visitsOf(orders.filter(isAwaitingSample));
  const cleared = [...visitsOf(orders)].filter(
    (visitId) => !waiting.has(visitId) && !awaitingSample.has(visitId),
  );
  return {
    pending: pendingOrders.length,
    awaitingSample: awaitingSample.size,
    cleared: cleared.length,
    pendingPatients: waiting.size,
  };
};

const CHARGE_SELECT = `
  SELECT c.id, c.visit_id, c.item_name, c.amount, c.payment_status, c.paid_at, c.created_at,
         p.id AS patient_id, p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex,
         COALESCE(d.short_name, d.name) AS paid_by_name
    FROM giniflow_bill_charges c
    JOIN giniflow_visits v ON v.id = c.visit_id
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors d ON d.id = c.paid_by
   WHERE v.visit_date = $1::date
     AND NOT COALESCE(p.is_blocked, FALSE)
     AND v.current_status NOT IN ('no_show', 'cancelled')
   ORDER BY c.created_at`;

const shapeCharge = (r) => ({
  chargeId: r.id,
  visitId: r.visit_id,
  patientId: r.patient_id,
  name: r.name,
  fileNo: r.file_no,
  age: r.age,
  sex: r.sex,
  item: r.item_name,
  amount: Number(r.amount),
  paymentStatus: r.payment_status,
  paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
  paidByName: r.paid_by_name,
  createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
});

const HEALTHRAY_LAB_SELECT = (stepStatuses) => `
  SELECT v.id AS visit_id, v.visit_date::text AS visit_date,
         lb.completed_at AS cleared_at,
         p.id AS patient_id, p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex,
         lb.id AS lab_billing_step_id,
         bs.id AS billing_step_id, bs.status AS billing_status,
         (SELECT b.items FROM giniflow_patient_bills b
           WHERE b.patient_id = v.patient_id AND b.bill_date = v.visit_date
             AND b.status = 'billed') AS bill_items,
         json_agg(json_build_object('caseNo', lc.case_no, 'tests', lc.test_names)
                  ORDER BY lc.case_no) AS cases,
         min((COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'registered_at')::timestamptz)
           AS registered_at,
         ${HOME_COLLECTION_SQL("v")} AS home_collection,
         ${VISIT_HOME_SAMPLE_SQL("v")} AS home_sample
    FROM giniflow_visits v
    JOIN patients p ON p.id = v.patient_id
    JOIN giniflow_visit_steps lb
      ON lb.visit_id = v.id AND lb.step_catalog_id = 'lab_billing'
     AND lb.status IN (${stepStatuses})
    LEFT JOIN giniflow_visit_steps bs
      ON bs.visit_id = v.id AND bs.step_catalog_id = 'billing'
    JOIN lab_cases lc
      ON lc.case_date = v.visit_date AND lc.patient_id = v.patient_id
     AND ${LIVE_LAB_CASE_SQL("lc")}
     AND (${labOnlyPredicate("v", "$2")} OR NOT ${caseFromEarlierLabOnlyVisit("v")})
   WHERE v.visit_date = $1::date
     AND v.merged_into_visit_id IS NULL
     AND NOT COALESCE(p.is_blocked, FALSE)
     AND v.current_status NOT IN ('no_show', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM giniflow_lab_orders o
                      WHERE o.visit_id = v.id AND o.urgency = 'today' AND o.kind = 'lab')
   GROUP BY v.id, p.id, lb.id, bs.id
   ORDER BY registered_at NULLS LAST`;

const sumBy = (lines, key) => lines.reduce((s, l) => s + Number(l[key] || 0), 0);

const healthrayLabMoney = (items) => {
  if (!items) return { labBill: null, consultationAmount: null };
  const bill = { items };
  const labLines = billedLabLines(bill);
  const consultation = items.filter((i) => i.category === "consultation" && isLiveBillItem(i));
  return {
    labBill: {
      lines: labLines.map((l) => ({ name: l.name, amount: l.amount })),
      total: sumBy(labLines, "amount"),
      discount: sumBy(labLines, "discount"),
    },
    consultationAmount: consultation.length ? sumBy(consultation, "amount") : null,
  };
};

const shapeHealthrayLab = (r) => ({
  ...healthrayLabMoney(r.bill_items),
  visitId: r.visit_id,
  visitDate: r.visit_date,
  patientId: r.patient_id,
  name: r.name,
  fileNo: r.file_no,
  age: r.age,
  sex: r.sex,
  labBillingStepId: r.lab_billing_step_id,
  billingStepId: r.billing_step_id && r.billing_status !== "done" ? r.billing_step_id : null,
  cases: r.cases || [],
  registeredAt: r.registered_at ? new Date(r.registered_at).toISOString() : null,
  clearedAt: r.cleared_at ? new Date(r.cleared_at).toISOString() : null,
  homeCollection: !!r.home_collection,
  homeSample: homeSampleOf(r),
});

async function homeDiscountsOf(rows, db) {
  const home = rows.filter((r) => r.home_collection && r.kind === "lab" && !r.bill_items);
  const out = new Map();
  if (!home.length) return out;
  for (const r of home) {
    const full = await orderTestPricesFor(
      (r.tests || []).map((t) => t.name),
      r.scheme_code || null,
      db,
    );
    const off = (r.tests || [])
      .filter((t) => full[t.name] !== undefined && full[t.name] !== null)
      .reduce((sum, t) => sum + paise(full[t.name]) - paise(t.price), 0);
    if (off > 0) out.set(r.id, rupeesFromPaise(off));
  }
  return out;
}

export async function getPaymentQueue(visitDate, db = pool, { q = "" } = {}) {
  const { rows } = await db.query(`${ORDER_SELECT} ORDER BY o.created_at`, [visitDate]);
  const machines = await getMachines(db);
  const homeDiscounts = await homeDiscountsOf(rows, db);
  const allOrders = rows.map((r) => {
    const bill = { items: r.bill_items || [] };
    const discountOn = billDiscountOn(bill, machines);
    return {
      ...shape(r),
      homeDiscount: homeDiscounts.get(r.id) ?? 0,
      billLine:
        r.kind === "machine" ? combinedBillLineOf(bill, machines)(r.tests?.[0]?.name) : null,
      billDiscount: discountOn(
        r.kind,
        (r.tests || []).map((t) => t.name),
      ),
      onBill: r.bill_items
        ? testsOnBill(
            { status: "billed", items: r.bill_items },
            machines,
            r.kind,
            (r.tests || []).map((t) => t.name),
          )
        : null,
    };
  });
  const { rows: chargeRows } = await db.query(CHARGE_SELECT, [visitDate]);
  const allCharges = chargeRows.map(shapeCharge);
  const labParams = [visitDate, LAB_ONLY_DOCTOR];
  const { rows: hrLabRows } = await db.query(
    HEALTHRAY_LAB_SELECT("'pending', 'in_progress'"),
    labParams,
  );
  const allHealthrayLab = hrLabRows.map(shapeHealthrayLab);
  const { rows: hrLabDoneRows } = await db.query(HEALTHRAY_LAB_SELECT("'done'"), labParams);
  const allHealthrayLabCleared = hrLabDoneRows.map(shapeHealthrayLab);
  const query = String(q || "").trim();
  let orders = allOrders;
  let charges = allCharges;
  let healthrayLab = allHealthrayLab;
  let healthrayLabCleared = allHealthrayLabCleared;
  if (query.length >= 2) {
    const hits = new Set((await searchDayVisits(visitDate, query, db)).map((r) => r.visitId));
    orders = allOrders.filter((o) => hits.has(o.visitId));
    charges = allCharges.filter((c) => hits.has(c.visitId));
    healthrayLab = allHealthrayLab.filter((l) => hits.has(l.visitId));
    healthrayLabCleared = allHealthrayLabCleared.filter((l) => hits.has(l.visitId));
  }
  const pendingCharges = (list) => list.filter((c) => c.paymentStatus === "pending");

  // Anything not settled is still reception's work: an untouched order, one
  // part paid, and a submitted claim somebody has to chase the approval for.
  const pending = orders.filter((o) => !opensLabGate(o.paymentStatus));
  // Paid, but the lab has not taken the sample yet — reception's own "did my
  // clearing actually reach the lab" check.
  const awaitingSample = orders.filter(isAwaitingSample);
  const cleared = orders.filter(
    (o) => opensLabGate(o.paymentStatus) && !awaitingSample.includes(o),
  );

  // Whether reception is looking at real prices or the mockup's. Drives the
  // warning on the screen, which then disappears on its own.
  const { rows: placeholder } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM giniflow_test_catalog
        WHERE is_active AND source = 'prototype_placeholder'
     ) AS placeholder`,
  );

  return {
    pending,
    awaitingSample,
    cleared,
    charges: {
      pending: pendingCharges(charges),
      cleared: charges.filter((c) => c.paymentStatus === "paid"),
    },
    healthrayLab,
    healthrayLabCleared,
    counts: {
      ...paymentCounts(allOrders, pendingCharges(allCharges), allHealthrayLab),
      charges: pendingCharges(allCharges).length,
      healthrayLab: allHealthrayLab.length,
      homePaymentPending: [
        ...allOrders.filter((o) => !opensLabGate(o.paymentStatus)),
        ...allHealthrayLab,
      ].filter((row) => row.homeSample?.site === "home").length,
    },
    query,
    pricesArePlaceholders: placeholder[0].placeholder,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function clearCharge(chargeId, { actorId = null } = {}, db = pool) {
  if (!UUID_RE.test(String(chargeId))) throw bad("Charge not found", 404);
  const { rows } = await db.query(
    `UPDATE giniflow_bill_charges
        SET payment_status = 'paid', paid_by = $2, paid_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND payment_status = 'pending'
      RETURNING id, item_name, amount`,
    [chargeId, actorId],
  );
  if (rows.length) {
    return { chargeId, item: rows[0].item_name, amount: Number(rows[0].amount), unchanged: false };
  }
  const { rowCount } = await db.query(`SELECT 1 FROM giniflow_bill_charges WHERE id = $1`, [
    chargeId,
  ]);
  if (!rowCount) throw bad("Charge not found", 404);
  return { chargeId, unchanged: true };
}

// Clearing an order is what lets the lab collect. One transaction: the money,
// the derived status, and the event that records who did it and how.
//
// An order can be settled two ways at once — a policy that covers ₹900 of a
// ₹1,250 order leaves ₹350 for the patient. So these are the actions on the
// money, not the states of it: the state is derived in shared/labPayment.js from
// what has actually been collected and what the insurer has actually approved.
//
// `insurance_claim` records that a claim was SUBMITTED — a promise settles
// nothing and does not open the lab gate. `claim_approved` does.
// Brief §2.2: "Lab cannot collect a sample until paid (or claim approved)."
export const PAYMENT_METHODS = [
  "paid",
  "insurance_claim",
  "split",
  "claim_approved",
  "claim_rejected",
];

export { opensLabGate };

const trimmed = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);

const bad = (message, status = 400) => Object.assign(new Error(message), { status });

// An amount the desk typed. Absent means "whatever is still outstanding", which
// is what makes the one-tap full payment a single button with no form.
const amountPaise = (value, fallbackPaise, label) => {
  if (value === null || value === undefined || value === "") return fallbackPaise;
  const n = Number(value);
  if (!Number.isFinite(n)) throw bad(`${label} must be an amount`);
  const p = paise(n);
  if (p <= 0) throw bad(`${label} must be more than zero`);
  return p;
};

export async function clearPayment(
  orderId,
  {
    method = "paid",
    actorId = null,
    actorRole = "reception",
    amountPaid = null,
    amountClaimed = null,
    insurer = null,
    policyNo = null,
    claimNo = null,
    note = null,
    version = null,
    confirmNotOnBill = false,
  },
  db = pool,
) {
  if (!PAYMENT_METHODS.includes(method)) {
    throw bad(`Payment must be settled as one of: ${PAYMENT_METHODS.join(", ")}`);
  }
  // A claim nobody can chase is not a claim. The insurer is the minimum: it is
  // who the desk has to ring when the approval does not come.
  const claiming = method === "insurance_claim" || method === "split";
  if (claiming && !trimmed(insurer)) {
    throw bad("An insurance claim needs the insurer or TPA name");
  }

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await lockVisitOfOrder(client, orderId);
    const { rows } = await client.query(
      `SELECT o.payment_status, o.sample_status, o.amount_total, o.amount_paid,
              o.amount_claimed, o.claim_state, o.version, o.kind,
              (SELECT b.items FROM giniflow_visits v
                 JOIN giniflow_patient_bills b
                   ON b.patient_id = v.patient_id AND b.bill_date = v.visit_date
                  AND b.status = 'billed'
                WHERE v.id = o.visit_id) AS bill_items,
              COALESCE((SELECT json_agg(t.test_name) FROM giniflow_lab_order_tests t
                         WHERE t.lab_order_id = o.id), '[]'::json) AS test_names,
              COALESCE((SELECT SUM(price) FROM giniflow_lab_order_tests t
                         WHERE t.lab_order_id = o.id), 0) AS lines_total
         FROM giniflow_lab_orders o WHERE o.id = $1 FOR UPDATE`,
      [orderId],
    );
    if (!rows.length) throw bad("Order not found", 404);
    const row = rows[0];

    // An order written before amount_total existed carries its price only on the
    // test lines, and the CHECK constraint measures against the column — so the
    // column is repaired first, once, rather than every reader guessing.
    if (paise(row.amount_total) === 0 && paise(row.lines_total) > 0) {
      row.amount_total = row.lines_total;
      await client.query(`UPDATE giniflow_lab_orders SET amount_total = $2 WHERE id = $1`, [
        orderId,
        row.lines_total,
      ]);
    }
    const before = moneyOf(row);

    // Optimistic lock. A status check cannot catch a double-tap once amounts are
    // involved: two taps of "collect ₹350" on a ₹1,250 order are both legal and
    // the patient pays ₹700. The desk sends the version it read; anything else
    // means the order moved under them.
    if (version !== null && version !== undefined && Number(version) !== row.version) {
      throw Object.assign(
        bad("This order changed while the screen was open — check it and try again", 409),
        { stale: true, version: row.version },
      );
    }

    const outstanding = outstandingPaise(before);
    // What is still owed and what can still be taken in cash are not the same
    // number. A standing claim has ₹900 spoken for: it has settled nothing, but
    // the desk cannot collect it in cash either, or the order is paid twice over.
    const collectible = collectiblePaise(before);
    const claimState = row.claim_state;

    // A repeat of a settling action on a settled order is a no-op, not a second
    // charge — the busy-counter double-tap this desk has always had.
    const settlingAgain =
      (["paid", "insurance_claim", "split"].includes(method) && outstanding === 0) ||
      (method === "claim_approved" && claimState === CLAIM_STATE.APPROVED) ||
      (method === "claim_rejected" && claimState === CLAIM_STATE.REJECTED);
    if (settlingAgain) {
      // Nothing left to settle. If the column already agrees with the money this
      // is the busy-counter double-tap and the answer is "nothing changed" — but
      // if it disagrees (an order written by an older build, or by hand) the
      // desk would otherwise be stuck pressing a button that can never work.
      // Correct the column to what the money says instead of dead-ending.
      const derived = derivePaymentStatus(before);
      const drifted = derived !== row.payment_status;
      if (drifted) {
        await client.query(
          `UPDATE giniflow_lab_orders
              SET payment_status = $2,
                  sample_status = CASE
                    WHEN $3 AND sample_status IN ('ordered', 'payment_pending') THEN 'paid'
                    ELSE sample_status END,
                  version = version + 1,
                  updated_at = NOW()
            WHERE id = $1`,
          [orderId, derived, opensLabGate(derived)],
        );
        // The sample task the lab sees has to have an origin in the ledger, the
        // same as when the desk clears a payment by hand.
        if (opensLabGate(derived) && !opensLabGate(row.payment_status)) {
          await client.query(
            `INSERT INTO giniflow_lab_order_events
               (lab_order_id, track, status, actor_role, actor_id)
             VALUES ($1, 'payment', $4, $3, $2), ($1, 'sample', 'paid', $3, $2)`,
            [orderId, actorId, actorRole, derived],
          );
        }
        // The journey's counter follows the money here too. An order the
        // column had wrong is still an order that is paid, and the patient
        // standing at the desk has to be able to move on.
        const { rows: driftedVisit } = await client.query(
          `SELECT visit_id FROM giniflow_lab_orders WHERE id = $1`,
          [orderId],
        );
        if (driftedVisit[0]?.visit_id) await syncLabStepsFromLab(client, driftedVisit[0].visit_id);
      }
      await client.query("COMMIT");
      return {
        orderId,
        paymentStatus: derived,
        claimState,
        outstanding: rupeesFromPaise(outstanding),
        version: row.version + (drifted ? 1 : 0),
        alreadySettled: true,
        reconciled: drifted,
      };
    }

    let cash = 0;
    let claim = paise(row.amount_claimed);
    let nextClaimState = claimState;
    let approvedBy = null;
    let rejection = null;

    const takesMoney = ["paid", "split", "insurance_claim"].includes(method);
    if (takesMoney && billTakesTestPayments()) await refuseOrderOnBill(client, orderId);
    const onBill = row.bill_items
      ? testsOnBill(
          { status: "billed", items: row.bill_items },
          await getMachines(client),
          row.kind,
          row.test_names,
        )
      : null;
    if (takesMoney && onBill !== true && !confirmNotOnBill) {
      throw Object.assign(
        bad(
          onBill === null
            ? `The HealthRay bill has not been read yet — ${row.test_names.join(", ")} cannot be checked against it`
            : `${row.test_names.join(", ")} is not on the HealthRay bill yet`,
          409,
        ),
        { code: "not_on_bill", billRead: onBill !== null },
      );
    }

    if (method === "paid" || method === "split") {
      if (collectible === 0 && claimState === CLAIM_STATE.SUBMITTED) {
        throw bad(
          `₹${rupeesFromPaise(outstanding)} is with the insurer — approve or reject that claim before taking cash`,
          409,
        );
      }
      cash = amountPaise(
        amountPaid,
        method === "paid" ? collectible : null,
        "The amount collected",
      );
      if (cash === null) throw bad("A split needs the amount collected in cash");
    }
    if (claiming) {
      // A second claim cannot be raised while one is standing — approve or
      // reject the first, or the two would both count against the same money.
      if (claimState === CLAIM_STATE.SUBMITTED) {
        throw bad("A claim is already submitted on this order — approve or reject it first", 409);
      }
      if (claimState === CLAIM_STATE.APPROVED) {
        throw bad("This order's claim is already approved", 409);
      }
      claim = amountPaise(
        amountClaimed,
        method === "insurance_claim" ? collectible - cash : null,
        "The amount claimed",
      );
      if (claim === null) throw bad("A split needs the amount being claimed");
      nextClaimState = CLAIM_STATE.SUBMITTED;
    }
    if (cash + (claiming ? claim : 0) > collectible) {
      throw bad(
        `That is more than the ₹${rupeesFromPaise(collectible)} still to be collected on this order`,
      );
    }

    if (method === "claim_approved" || method === "claim_rejected") {
      // An insurer can refuse a claim it had approved — rarely, but it happens
      // after the fact, and that is exactly when the lab gate has to close
      // again. Approval, though, only ever follows a submission.
      const rejectable = [CLAIM_STATE.SUBMITTED, CLAIM_STATE.APPROVED];
      const allowed = method === "claim_rejected" ? rejectable : [CLAIM_STATE.SUBMITTED];
      if (!allowed.includes(claimState)) {
        throw bad("There is no claim waiting on this order", 409);
      }
      if (method === "claim_approved") {
        // Maker-checker: approving a claim asserts that the insurer said yes,
        // and it opens the lab gate. The person who submitted it cannot be the
        // one who confirms it — a second pair of eyes, from the log, not from a
        // policy nobody can audit.
        const { rows: submitter } = await client.query(
          `SELECT actor_id FROM giniflow_lab_order_events
            WHERE lab_order_id = $1 AND track = 'payment' AND status = 'insurance_claim'
            ORDER BY occurred_at DESC LIMIT 1`,
          [orderId],
        );
        if (actorId && submitter[0]?.actor_id === actorId) {
          throw bad(
            "The claim was submitted by you — someone else has to confirm the approval",
            409,
          );
        }
        nextClaimState = CLAIM_STATE.APPROVED;
        approvedBy = actorId;
      } else {
        nextClaimState = CLAIM_STATE.REJECTED;
        rejection = trimmed(note);
      }
    }

    const after = {
      amountTotal: row.amount_total,
      amountPaid: rupeesFromPaise(paise(row.amount_paid) + cash),
      amountClaimed: rupeesFromPaise(claim),
      claimState: nextClaimState,
    };
    const paymentStatus = derivePaymentStatus(after);
    const stillOutstanding = outstandingPaise(after);

    await client.query(
      `UPDATE giniflow_lab_orders
          SET payment_status = $2,
              amount_paid    = $3,
              amount_claimed = $4,
              claim_state    = $5,
              -- The sample task follows the money in both directions: settled
              -- opens it, and a claim the insurer refuses closes it again — but
              -- only while the sample is still uncollected. Once the lab has
              -- taken it the work is done and what is left is a bill, not a task.
              sample_status = CASE
                WHEN $6 AND sample_status IN ('ordered', 'payment_pending') THEN 'paid'
                WHEN NOT $6 AND sample_status = 'paid' THEN 'ordered'
                ELSE sample_status END,
              insurer   = COALESCE($7, insurer),
              policy_no = COALESCE($8, policy_no),
              claim_no  = COALESCE($9, claim_no),
              -- A new claim starts clean: the note explains the CURRENT claim's
              -- rejection, and carrying the last one over would caption the new
              -- claim with an insurer's answer about a different one.
              claim_note = CASE
                WHEN $5 = 'rejected' THEN $10
                WHEN $5 = 'submitted' THEN NULL
                ELSE claim_note END,
              claim_approved_by = COALESCE($11, claim_approved_by),
              version = version + 1,
              updated_at = NOW()
        WHERE id = $1`,
      [
        orderId,
        paymentStatus,
        after.amountPaid,
        after.amountClaimed,
        nextClaimState,
        opensLabGate(paymentStatus),
        trimmed(insurer),
        trimmed(policyNo),
        trimmed(claimNo),
        rejection,
        approvedBy,
      ],
    );

    // The ledger: one event per action taken, so a dispute a week later reads as
    // a sequence rather than as whatever the status column says today.
    const events = [];
    if (cash > 0) events.push(stillOutstanding === 0 ? "paid" : "part_paid");
    if (claiming) events.push("insurance_claim");
    if (method === "claim_approved") events.push("claim_approved");
    if (method === "claim_rejected") events.push("claim_rejected");
    const eventMeta =
      takesMoney && onBill !== true
        ? { notOnBill: true, billRead: onBill !== null, confirmed: !!confirmNotOnBill }
        : {};
    for (const status of events) {
      await client.query(
        `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, actor_id, meta)
         VALUES ($1, 'payment', $2, $4, $3, $5)`,
        [orderId, status, actorId, actorRole, eventMeta],
      );
    }

    // The lab's queue reads sample_status, so the sample task appearing there is
    // the same write — trigger 3 in the brief, not a second job that can fail.
    // A submitted-but-unapproved claim writes no sample event: there is nothing
    // for the lab to do yet.
    if (opensLabGate(paymentStatus) && !opensLabGate(row.payment_status)) {
      await client.query(
        `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, actor_id)
         VALUES ($1, 'sample', 'paid', $3, $2)`,
        [orderId, actorId, actorRole],
      );
    }

    // The Lab Billing stop on the patient's journey, when there is a plan and
    // the money for it is here. In the same transaction as the settle, so the
    // journey cannot claim a payment the ledger rolled back.
    const { rows: forVisit } = await client.query(
      `SELECT visit_id FROM giniflow_lab_orders WHERE id = $1`,
      [orderId],
    );
    if (forVisit[0]?.visit_id) await syncLabStepsFromLab(client, forVisit[0].visit_id);

    await client.query("COMMIT");
    return {
      orderId,
      paymentStatus,
      claimState: nextClaimState,
      amountPaid: after.amountPaid,
      amountClaimed: after.amountClaimed,
      outstanding: rupeesFromPaise(stillOutstanding),
      version: row.version + 1,
      alreadySettled: false,
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function getTestCatalog(db = pool) {
  const { rows } = await db.query(
    `SELECT c.test_name, ${catalogBasePriceSql("c")} AS price, c.source, c.category
       FROM giniflow_test_catalog c
      WHERE c.is_active ORDER BY c.test_name`,
  );
  return rows.map((r) => ({
    name: r.test_name,
    price: Number(r.price),
    source: r.source,
    // Which station runs it. The desk picks LAB tests against a Blood Sample
    // step; a machine test is a Machine Room step of its own, so offering it
    // here would raise the order twice.
    category: r.category,
  }));
}

// ── Arrivals — the front door ────────────────────────────────────────────────
// The other half of brief §4.2. HealthRay reports `checkedin` and the sync
// carries it, so this is not the main way a patient reaches the floor — it is
// the way they reach it when HealthRay cannot say so: a walk-in with no slot, a
// sync that is lagging or whose auth has died, a no-show nobody can clear.
//
// Every write here goes through `advanceStatus`, so a manual arrival is one
// append-only event with `actor_role = 'reception'` and is indistinguishable in
// the log from any other step. Nothing writes `current_status` directly.
//
// The sync cannot undo this: `appointmentSync` skips any visit already at or
// past the status HealthRay reports, so a patient checked in here whom HealthRay
// still calls `scheduled` is left alone.

export { EXPECTED_STATUSES };
export const NOT_COMING_STATUSES = ["no_show", "cancelled"];
// Arrived and done. They stay on the floor list — the desk is asked about them
// — but they are not in the building.
export const FINISHED_STATUSES = ["dispensed", "exited"];

// Marking someone absent is only truthful while the desk is the last thing that
// happened to them. Once a station has seen the patient, the building itself has
// contradicted the claim — so the exception is refused there rather than
// recorded as a fact the timeline knows to be false.
const ABSENTABLE_STATUSES = [...EXPECTED_STATUSES, "checked_in"];

export const ARRIVAL_SELECT = `
  SELECT v.id, v.patient_id, v.current_status, v.appointment_time::text AS appointment_time,
         v.priority, v.blocked_reason, v.paused_at, v.paused_reason,
         ap.patient_category AS scheme_code,
         ap.visit_type AS booking_type,
         ap.doctor_name AS booked_doctor_name,
         (COALESCE(checkin_ev.walk_in, FALSE)
           OR (v.appointment_id IS NULL AND NOT ${CONFIRMED_PATIENT_SQL("v")})) AS walk_in,
         opd_fee.rate AS scheme_opd_fee,
         (v.visit_date + COALESCE(v.appointment_time, '00:00'::time))
           AT TIME ZONE 'Asia/Kolkata' AS slot_at,
         p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex, p.phone, p.id_pending,
         ${RECENT_CONSULT_SQL("v")} AS recent_consult,
         checkin_ev.occurred_at AS checked_in_at,
         last_ev.occurred_at    AS status_since,
         sugg.id AS suggested_visit_type_id,
         v.assigned_sd_id, v.assigned_doctor_id,
         ${QUEUE_TOKEN_SQL("v", "adoc")} AS token_no,
         COALESCE(asd.short_name, asd.name) AS assigned_sd_name,
         COALESCE(adoc.short_name, adoc.name) AS assigned_doctor_name,
         ${twoConsultSql("v")} AS two_consults,
         (${directConsultSql("ap.doctor_name")} OR COALESCE(adoc.direct_consult, FALSE))
           AS direct_consult,
         ARRAY(
           SELECT DISTINCT btrim(oa.doctor_name) FROM appointments oa
            WHERE oa.patient_id = v.patient_id
              AND oa.appointment_date = v.visit_date
              AND oa.status NOT IN ('cancelled', 'no_show')
              AND ${sqlKey("oa.doctor_name")} <> ''
              AND ${sqlKey("oa.doctor_name")} NOT IN (
                    ${sqlKey("ap.doctor_name")}, ${sqlKey("adoc.name")}, ${sqlKey(`'${LAB_ONLY_DOCTOR}'`)})
           UNION
           SELECT btrim(ld.name) FROM bill_lines ol
             JOIN service_items oi ON oi.id = ol.service_item_id AND oi.kind = 'consultation'
             JOIN bills ob ON ob.id = ol.bill_id AND ob.bill_type = 'invoice'
              AND ob.status <> 'cancelled'
             JOIN doctors ld ON ld.id = COALESCE(ol.doctor_id, oi.doctor_id)
            WHERE ol.visit_id = v.id AND ol.is_live
              AND ${sqlKey("ld.name")} NOT IN (
                    ${sqlKey("ap.doctor_name")}, ${sqlKey("adoc.name")}, ${sqlKey(`'${LAB_ONLY_DOCTOR}'`)})
         ) AS other_doctors,
         ${labOnlyPredicate("v", `'${LAB_ONLY_DOCTOR}'`)} AS lab_only,
         ${canBecomeLabOnlySql("v", `'${LAB_ONLY_DOCTOR}'`)} AS can_become_lab_only,
         ${awaitsAppointmentArrivalSql("v", `'${LAB_ONLY_DOCTOR}'`)} AS awaits_appointment,
         (SELECT cb.doctor_name || COALESCE(' · ' || cb.time_slot, '')
            FROM appointments cb
           WHERE cb.id = ${consultBookingSql("v", `'${LAB_ONLY_DOCTOR}'`)}) AS consult_booking,
         billed.id AS billed_doctor_id, billed.name AS billed_doctor_name,
         jr.steps AS journey_steps,
         ordered.count AS ordered_count, ordered.total AS ordered_total
    FROM giniflow_visits v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN appointments ap ON ap.id = v.appointment_id
    LEFT JOIN doctors asd  ON asd.id  = v.assigned_sd_id
    LEFT JOIN doctors adoc ON adoc.id = v.assigned_doctor_id
    LEFT JOIN LATERAL (
      SELECT bd.id, COALESCE(bd.short_name, bd.name) AS name FROM doctors bd
       WHERE bd.id = ${billedConsultantSql("v", `'${LAB_ONLY_DOCTOR}'`)}
    ) billed ON TRUE
    ${consultationRateJoinSql({
      scheme: "ap.patient_category",
      doctor: "v.assigned_doctor_id",
      visitType: "ap.visit_type",
      date: "v.visit_date",
    })}
    -- Which visit type to offer the desk. The flags live on flow_visit_types and
    -- the history is the patient's own, so no id is named here.
    --
    -- WARNING: appointments.is_walkin is deliberately NOT read, for the reason
    -- src/lib/flowAppointmentType.js documents with the numbers: HealthRay sets
    -- it on 88% of bookings, 6481 of which have a real booked slot, and trusting
    -- it put 85% of a day's list on a walk-in type — every one of them handed a
    -- 90-minute ETA against the 120 they actually need. A row in the
    -- appointments table IS a booking; a genuine walk-in arrives through the
    -- walk-in panel, which says so for itself.
    CROSS JOIN LATERAL (SELECT ${PRIOR_VISITS_SQL("v")} AS prior) seq
    CROSS JOIN LATERAL (
      SELECT CASE
               WHEN ap.visit_type ~* '(follow|f/?u|review)' THEN TRUE
               WHEN ap.visit_type ~* '^\s*new\b' THEN FALSE
               ELSE seq.prior > 0
             END AS followup
    ) booked
    LEFT JOIN LATERAL (
      -- HealthRay's own word for the booking first, the patient's history when
      -- it says nothing useful ("OPD" is the generic both systems write). Same
      -- reading as classifyAppointment() in src/lib/flowAppointmentType.js, so
      -- the two screens cannot disagree about who is a follow-up.
      SELECT t.id FROM flow_visit_types t
       WHERE CASE
               WHEN ap.visit_type ~* '(tele|online|video)' THEN t.for_online
               ELSE NOT t.for_online
                    AND (ap.visit_type ~* '(investigat|lab|test)'
                         OR t.for_followup = booked.followup)
                    AND t.for_walkin = FALSE
                    -- A booking HealthRay calls an investigation is a patient coming to
                    -- GIVE samples and go, booked against Dr. Hospital Admin. They should
                    -- not be offered an hour of consultation they are not here for.
                    AND COALESCE(t.for_tests, FALSE)
                        = COALESCE(ap.visit_type ~* '(investigat|lab|test)', FALSE)
             END
         -- A type an admin has switched off is not offered again; visits already
         -- on it keep running, since the id still resolves everywhere else.
         AND t.is_active = TRUE
         AND NOT COALESCE((to_jsonb(t) ->> 'for_lab_only')::boolean, FALSE)
       ORDER BY t.for_followup IS NOT DISTINCT FROM booked.followup DESC, t.max_time_min, t.id
       LIMIT 1
    ) sugg ON TRUE
    LEFT JOIN LATERAL (${JOURNEY_STEPS_SQL("v")}) jr ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS count, COALESCE(SUM(l.patient_payable), 0) AS total
        FROM bill_lines l JOIN bills b ON b.id = l.bill_id
       WHERE l.visit_id = v.id AND l.source = 'ordered' AND l.is_live
         AND b.status <> 'cancelled'
    ) ordered ON TRUE
    LEFT JOIN LATERAL (
      SELECT occurred_at, (e.meta->>'walkIn')::boolean AS walk_in FROM giniflow_visit_events e
       WHERE e.visit_id = v.id AND e.status = 'checked_in'
       ORDER BY occurred_at LIMIT 1
    ) checkin_ev ON TRUE
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_visit_events e
       WHERE e.visit_id = v.id ORDER BY occurred_at DESC, id DESC LIMIT 1
    ) last_ev ON TRUE
   WHERE v.visit_date = $1::date
     AND NOT COALESCE(p.is_blocked, FALSE)
     AND v.merged_into_visit_id IS NULL
     AND ${LISTED_AT_RECEPTION_SQL("v")}
   ORDER BY v.appointment_time NULLS LAST, p.name`;

const minutesBetween = (from, now) =>
  from ? Math.round((now.getTime() - new Date(from).getTime()) / 60000) : null;

export const shapeArrival = (r, now) => ({
  visitId: r.id,
  patientId: r.patient_id,
  name: r.name,
  fileNo: r.file_no,
  age: r.age,
  sex: r.sex,
  phone: r.phone,
  priority: r.priority || "normal",
  status: r.current_status,
  statusLabel: STATUS_LABEL[r.current_status] || r.current_status,
  slot: (r.appointment_time || "").slice(0, 5) || null,
  // Positive means past their slot. The desk phones the patient 40 minutes late,
  // not the one whose appointment is an hour away, so the sign matters.
  minutesLate: r.appointment_time ? minutesBetween(r.slot_at, now) : null,
  checkedInAt: r.checked_in_at ? new Date(r.checked_in_at).toISOString() : null,
  statusSince: r.status_since ? new Date(r.status_since).toISOString() : null,
  // Frozen at the moment they stepped out, so the desk's row holds still like
  // the board's card does rather than counting a break nobody is waiting on.
  sinceMinutes: minutesBetween(r.status_since, r.paused_at ? new Date(r.paused_at) : now),
  // The scheme this visit is billed under. Shown at the desk because check-in
  // is the last moment before money is keyed into HealthRay, and because it is
  // the catch-all entry point: a walk-in reaches no booking form at all.
  schemeCode: r.scheme_code || null,
  idPending: !!r.id_pending,
  bookingType: r.booking_type || null,
  recentConsult: r.recent_consult ?? null,
  walkIn: !!r.walk_in,
  // What the OPD consultation should cost under that scheme. DISPLAY ONLY —
  // HealthRay raises the bill and Gini has no write path to it (plan D3) — so
  // this exists to put the right number in front of whoever keys it in. null
  // means no rate card for this scheme yet, and the desk sees nothing rather
  // than a wrong number.
  schemeOpdFee:
    r.scheme_opd_fee === null || r.scheme_opd_fee === undefined ? null : Number(r.scheme_opd_fee),
  paused: !!r.paused_at,
  pausedAt: r.paused_at ? new Date(r.paused_at).toISOString() : null,
  pausedReason: r.paused_reason || null,
  blockedReason: r.blocked_reason || null,
  // What reception is offered before they confirm the arrival, and — once the
  // patient is on the floor — how far along their own journey they are.
  suggestedVisitTypeId: r.suggested_visit_type_id || null,
  // Who the booking already named, so the desk confirms a consultant rather
  // than picking one from an empty box.
  assignedSdId: r.assigned_sd_id || null,
  assignedSdName: r.assigned_sd_name || null,
  assignedDoctorId: r.assigned_doctor_id || null,
  assignedDoctorName: r.assigned_doctor_name || null,
  token: r.token_no ?? null,
  consultsDirect: r.direct_consult && !r.two_consults,
  twoConsults: !!r.two_consults,
  otherDoctors: r.other_doctors || [],
  samplesOnly: !!r.lab_only,
  canBecomeLabOnly: !!r.can_become_lab_only,
  awaitsAppointment: r.awaits_appointment
    ? {
        booking: r.consult_booking || null,
        billedDoctor:
          !r.consult_booking && r.billed_doctor_id
            ? { id: r.billed_doctor_id, name: r.billed_doctor_name }
            : null,
        have: (r.journey_steps || []).map((s) => s.catalogId).filter(Boolean),
      }
    : null,
  journey: journeyProgress(r.journey_steps, r.current_status, r.resume_status),
  orderedServices: r.ordered_count
    ? { count: r.ordered_count, total: Math.round(Number(r.ordered_total) * 100) }
    : null,
});

const shapeAwaited = (r, day, now) => ({
  visitId: null,
  appointmentId: r.appointment_id,
  patientId: r.patient_id,
  name: r.name,
  fileNo: r.file_no,
  age: r.age,
  sex: r.sex,
  phone: r.phone,
  priority: "normal",
  status: "booked",
  statusLabel: STATUS_LABEL.booked,
  slot: r.time,
  minutesLate: r.time ? minutesBetween(`${day}T${r.time}:00+05:30`, now) : null,
  schemeCode: r.patient_category || null,
  idPending: !!r.id_pending,
  bookingType: r.visit_type || null,
  recentConsult: r.recent_consult ?? null,
  walkIn: false,
  assignedDoctorId: r.doctor_id || null,
  assignedDoctorName: r.consultant_name || null,
  samplesOnly: (r.doctor_name || "").trim().toLowerCase() === LAB_ONLY_DOCTOR.toLowerCase(),
  homeCollection: r.home_collection === true,
});

const bySlot = (a, b) =>
  Number(!a.slot) - Number(!b.slot) ||
  (a.slot || "").localeCompare(b.slot || "") ||
  a.name.localeCompare(b.name);

const firstName = (name) =>
  (name || "")
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|dr|master|baby|smt|shri|km|kumari)\b\.?/g, "")
    .replace(/[^a-z ]/g, " ")
    .trim()
    .split(/\s+/)[0] || null;

const knownSex = (sex) => (sex && sex !== "Other" ? sex[0].toUpperCase() : null);

const samePerson = (a, b) => {
  const phone = toLocal10(a.phone);
  if (phone.length !== PHONE_DIGITS || phone !== toLocal10(b.phone)) return false;
  const name = firstName(a.name);
  if (!name || name !== firstName(b.name)) return false;
  const [sa, sb] = [knownSex(a.sex), knownSex(b.sex)];
  return !sa || !sb || sa === sb;
};

const alreadyOnFloorAs = (row, rows) => {
  const twin = rows.find(
    (r) =>
      r.patient_id !== row.patient_id &&
      !EXPECTED_STATUSES.includes(r.current_status) &&
      !NOT_COMING_STATUSES.includes(r.current_status) &&
      samePerson(row, r),
  );
  return twin
    ? {
        name: twin.name,
        fileNo: twin.file_no,
        statusLabel: STATUS_LABEL[twin.current_status] || twin.current_status,
      }
    : null;
};

export async function getArrivals(visitDate, q = "", now = new Date(), db = pool) {
  const [{ rows }, home, allAwaited] = await Promise.all([
    db.query(ARRIVAL_SELECT, [visitDate]),
    homeForDay(visitDate, db),
    awaitedPatients(visitDate, { db }),
  ]);

  // Server-side, and the board's own search rather than a second implementation:
  // it already normalises phone numbers the way the rest of the repo does, and a
  // receptionist works from the person in front of them, not by scanning 80 rows.
  let visible = rows;
  let awaited = allAwaited;
  const query = String(q || "").trim();
  if (query.length >= 2) {
    const hits = new Set((await searchDayVisits(visitDate, query, db)).map((r) => r.visitId));
    visible = rows.filter((r) => hits.has(r.id));
    awaited = await awaitedPatients(visitDate, { q: query, db });
  }

  const noConsent = await patientsWithoutConsent(
    [...visible, ...awaited].map((r) => r.patient_id),
    db,
  );
  const arrivals = visible.map((r) => ({
    ...shapeArrival(r, now),
    consentPending: noConsent.has(r.patient_id),
    homeCollection: home.byVisit.has(r.id),
    homeRecordsOn: home.ready && home.opted.has(r.id),
    homeRecord: home.byVisit.get(r.id) ?? null,
    alreadyOnFloorAs: EXPECTED_STATUSES.includes(r.current_status)
      ? alreadyOnFloorAs(r, rows)
      : null,
  }));

  const notHereYet = awaited.map((r) => {
    const row = shapeAwaited(r, visitDate, now);
    return {
      ...row,
      consentPending: noConsent.has(r.patient_id),
      homeRecordsOn: home.ready && row.homeCollection,
      homeRecord: null,
      alreadyOnFloorAs: alreadyOnFloorAs(r, rows),
    };
  });

  // The two lists are ordered by different clocks, because they answer
  // different questions. Expected keeps the booked slot — it is the day as
  // planned, and the desk works down it. On the floor is the building as it
  // actually is, so it runs by arrival: the person who has been here longest is
  // at the top, where someone should be looking at them. Sorted by slot it read
  // as nonsense — an 8:14 arrival sat below a 15:30 booking who walked in at
  // 8:42, and the people waiting longest were scattered down a list of 82.
  // Still here outranks gone. "On the floor" holds everyone who is not expected
  // and not a no-show, which includes the patients who have already left — sort
  // those in with the rest and the whole top of an 82-row list is people who
  // went home hours ago. They stay on the list, because the desk is asked about
  // them, but they belong under the people still in the building.
  const gone = (a) => (FINISHED_STATUSES.includes(a.status) ? 1 : 0);
  const byArrival = (a, b) =>
    gone(a) - gone(b) ||
    (a.checkedInAt || "").localeCompare(b.checkedInAt || "") ||
    (a.slot || "").localeCompare(b.slot || "");

  return {
    expected: [...arrivals.filter((a) => EXPECTED_STATUSES.includes(a.status)), ...notHereYet].sort(
      bySlot,
    ),
    onFloor: arrivals
      .filter(
        (a) => !EXPECTED_STATUSES.includes(a.status) && !NOT_COMING_STATUSES.includes(a.status),
      )
      .sort(byArrival),
    notComing: arrivals.filter((a) => NOT_COMING_STATUSES.includes(a.status)),
    // The unfiltered day, so a search does not make the tab's own count move.
    counts: rows.reduce(
      (acc, r) => {
        const key = EXPECTED_STATUSES.includes(r.current_status)
          ? "expected"
          : NOT_COMING_STATUSES.includes(r.current_status)
            ? "notComing"
            : "onFloor";
        acc[key]++;
        // `onFloor` is everyone who arrived, finished or not, so on its own it
        // says 89 about a floor holding 32. Split so the tile can say which.
        if (key === "onFloor") {
          acc[
            FINISHED_STATUSES.includes(r.current_status)
              ? "onFloorLeft"
              : r.paused_at
                ? "onFloorAway"
                : "onFloorHere"
          ]++;
        }
        return acc;
      },
      {
        expected: allAwaited.length,
        onFloor: 0,
        notComing: 0,
        onFloorHere: 0,
        onFloorAway: 0,
        onFloorLeft: 0,
      },
    ),
    query,
  };
}

export async function openExpected(appointmentId, db = pool) {
  const day = (await db.query(`SELECT ${IST_TODAY}::text AS d`)).rows[0].d;
  const visitId = await openAwaitedVisit(day, appointmentId, db);
  const { expected } = await getArrivals(day, "", new Date(), db);
  const arrival = expected.find((a) => a.visitId === visitId);
  if (!arrival)
    throw Object.assign(new Error("This patient is already checked in. Refresh the list."), {
      status: 409,
    });
  return arrival;
}

// One transaction, one event. Every one of these returns `{ visitId, status,
// unchanged }` so a double-tap at a busy counter reads the same as a first tap.
async function transition(visitId, toStatus, { actorId, meta = {}, guard }, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT current_status FROM giniflow_visits WHERE id = $1 FOR UPDATE`,
      [visitId],
    );
    if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });

    const from = rows[0].current_status;
    const refusal = guard?.(from);
    if (refusal) throw Object.assign(new Error(refusal), { status: 409 });
    if (from === toStatus) {
      await client.query("COMMIT");
      return { visitId, status: from, unchanged: true };
    }

    await advanceStatus(client, {
      visitId,
      toStatus,
      actorRole: "reception",
      actorId,
      meta,
    });
    await mirrorFloorStatus(client, visitId, toStatus, { actorId, reason: meta.reason });
    await client.query("COMMIT");
    if (toStatus === "checked_in") await draftAtCheckIn(visitId, { actorId }, db);
    return { visitId, status: toStatus, unchanged: false };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export function markArrived(visitId, actorId = null, db = pool) {
  return transition(
    visitId,
    "checked_in",
    {
      actorId,
      guard: (from) =>
        isChainStatus(from) && chainIndex(from) > chainIndex("checked_in")
          ? `${STATUS_LABEL[from] || from} — this patient is already past reception`
          : null,
    },
    db,
  );
}

export function markNoShow(visitId, actorId = null, db = pool) {
  return transition(
    visitId,
    "no_show",
    {
      actorId,
      guard: (from) =>
        ABSENTABLE_STATUSES.includes(from)
          ? null
          : `${STATUS_LABEL[from] || from} — this patient is already on the floor`,
    },
    db,
  );
}

export async function markCancelled(visitId, reason, actorId = null, db = pool) {
  // An action another station will see has to say why — the same rule blocking a
  // visit has (GF-18) and stopping a medicine has.
  const note = String(reason || "").trim();
  if (!note) throw Object.assign(new Error("Cancelling needs a reason"), { status: 400 });
  return transition(
    visitId,
    "cancelled",
    {
      actorId,
      meta: { reason: note },
      guard: (from) =>
        ABSENTABLE_STATUSES.includes(from)
          ? null
          : `${STATUS_LABEL[from] || from} — this patient is already on the floor`,
    },
    db,
  );
}

// Undo is a normal forward transition, not an edit: `booked` is where the day
// started, and pressing Arrived from there is the ordinary path. A no-show who
// turns up is re-checked-in, not un-no-showed.
export function undoArrival(visitId, actorId = null, db = pool) {
  return transition(
    visitId,
    "booked",
    {
      actorId,
      guard: (from) =>
        isExceptionStatus(from) && from !== BACK_FOR_TESTS
          ? null
          : `${STATUS_LABEL[from] || from} — there is nothing to undo`,
    },
    db,
  );
}

// Who the desk can put on the floor. Scoped to a search, capped, and it reports
// a blocked patient rather than hiding them: reception needs to know the person
// in front of them is blocked, and §5.4 says show that instead of an Arrived
// button. The block reason itself is redacted for the role by blockDetail.
export async function searchWalkInPatients(visitDate, q, role, db = pool) {
  const raw = String(q || "").trim();
  if (raw.length < 2) return [];

  const idOnly = /[a-z_]/i.test(raw) && (/\d/.test(raw) || raw.includes("_"));
  const digits = idOnly ? "" : raw.replace(/\D/g, "");
  const { rows } = await db.query(
    `SELECT p.id, p.is_blocked, p.blocked_reason_code, p.name, p.file_no, p.ref_no, ${patientAgeSql("p")} AS age, p.sex, p.phone,
            v.id AS visit_id, v.current_status,
            a.id AS appointment_id,
            EXISTS (
              SELECT 1 FROM appointments pa
               WHERE pa.patient_id = p.id AND pa.appointment_date < $1::date
            ) AS returning
       FROM patients p
       LEFT JOIN giniflow_visits v ON v.patient_id = p.id AND v.visit_date = $1::date
             AND ${LISTED_AT_RECEPTION_SQL("v")}
       LEFT JOIN LATERAL (
         SELECT id FROM appointments
          WHERE patient_id = p.id AND appointment_date = $1::date
          ORDER BY id DESC LIMIT 1
       ) a ON TRUE
      WHERE (NOT $4::boolean AND p.name ILIKE $2)
         OR p.file_no ILIKE $2
         OR p.ref_no ILIKE $2
         OR ($3::text IS NOT NULL AND regexp_replace(COALESCE(p.phone, ''), '\\D', '', 'g') LIKE $3)
         OR (
           $3::text IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM unnest(COALESCE(p.alt_phone, ARRAY[]::text[])) AS alt
              WHERE regexp_replace(alt, '\\D', '', 'g') LIKE $3
           )
         )
      ORDER BY (lower(p.file_no) = lower($5) OR lower(p.ref_no) = lower($5)) DESC, p.name
      LIMIT 20`,
    [visitDate, `%${raw.replace(/[\\%_]/g, "\\$&")}%`, digits ? `%${digits}%` : null, idOnly, raw],
  );

  // The journey panel opens BEFORE the visit exists, so the type it suggests has
  // to come from the search — a walk-in that is only created when the desk
  // presses check in has nothing else to infer one from. Two lookups serve
  // twenty rows: a walk-in is either a first visit or a return.
  const [awaited, firstTime, returning] = await Promise.all([
    awaitedPatients(visitDate, { q: raw, db }).then(
      (list) => new Set(list.map((r) => r.patient_id)),
    ),
    suggestVisitType({ isFollowUp: false, isWalkIn: true }, db),
    suggestVisitType({ isFollowUp: true, isWalkIn: true }, db),
  ]);

  return rows.map((r) => ({
    patientId: r.id,
    suggestedVisitTypeId: r.returning ? returning : firstTime,
    name: r.name,
    fileNo: r.file_no,
    refNo: r.ref_no,
    age: r.age,
    sex: r.sex,
    phone: r.phone,
    appointmentId: r.appointment_id,
    visitId: r.visit_id,
    status: r.current_status || (awaited.has(r.id) ? "booked" : null),
    statusLabel:
      STATUS_LABEL[r.current_status] ||
      r.current_status ||
      (awaited.has(r.id) ? STATUS_LABEL.booked : null),
    isBlocked: !!r.is_blocked,
    block: r.is_blocked ? blockDetail(r, role) : null,
  }));
}

// A walk-in in one action: the booking record the hospital already keeps, the
// visit, and the arrival.
//
// It goes through createWalkinBooking rather than inserting a visit directly, so
// the blocklist decides first. A giniflow_visits row must never exist for a
// patient the blocklist refuses — that is the whole point of the list.
export async function checkInWalkIn(
  { patientId, appointmentId = null, visitDate = null, force = false, role = null, actor = null },
  actorId = null,
  db = pool,
) {
  const { rows: patientRows } = await db.query(
    `SELECT p.id, p.name, p.file_no, p.phone,
            (SELECT MAX(visit_date)::text FROM consultations c WHERE c.patient_id = p.id) AS last_visit
       FROM patients p WHERE p.id = $1`,
    [patientId],
  );
  const patient = patientRows[0];
  if (!patient) throw Object.assign(new Error("Patient not found"), { status: 404 });

  // `visitDate` exists so the smoke suite can put a walk-in on a day of its own.
  // Today belongs to real patients; a test that checks one in there collides
  // with them and leaves a person on the live board.
  const day = visitDate || (await db.query(`SELECT ${IST_TODAY}::text AS d`)).rows[0].d;
  const slot = new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });

  const { blocked, booking } = await createWalkinBooking(
    {
      patient_id: patient.id,
      walkin_date: day,
      time_slot: slot,
      file_no: patient.file_no,
      patient_name: patient.name,
      contact_number: patient.phone,
      visit_type: patient.last_visit ? "Follow-up" : "New",
      agent_name: actor?.name || null,
      reason_for_booking: "Walk-in checked in at reception",
      last_visit_date: patient.last_visit,
    },
    { force, role, actor },
    db,
  );
  if (blocked) throw Object.assign(new Error("Patient is blocked"), { status: 409, blocked });

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // One visit per patient per day is a database constraint, so this upserts
    // rather than inserts: a patient HealthRay already placed on the day keeps
    // their existing visit and simply gets checked in.
    const { rows } = await client.query(
      `INSERT INTO giniflow_visits (patient_id, visit_date, appointment_id, current_status)
       VALUES ($1, $2::date, $3, 'booked')
       ON CONFLICT (patient_id, visit_date) DO UPDATE
         SET appointment_id = COALESCE(giniflow_visits.appointment_id, EXCLUDED.appointment_id),
             updated_at = NOW()
       RETURNING id, current_status`,
      [patient.id, day, appointmentId],
    );
    const { id: visitId, current_status: from } = rows[0];

    const alreadyThere =
      from === "checked_in" || (isChainStatus(from) && chainIndex(from) > chainIndex("checked_in"));
    if (!alreadyThere) {
      await advanceStatus(client, {
        visitId,
        toStatus: "checked_in",
        actorRole: "reception",
        actorId,
        meta: { walkIn: true, walkinBookingId: booking?.id ?? null },
      });
    }
    await client.query("COMMIT");
    if (!alreadyThere) await draftAtCheckIn(visitId, { actorId }, db);
    return {
      visitId,
      patientId: patient.id,
      name: patient.name,
      status: alreadyThere ? from : "checked_in",
      unchanged: alreadyThere,
      walkinBookingId: booking?.id ?? null,
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
