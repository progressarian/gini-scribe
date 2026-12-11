// Lab status for the patient app: the patient's recent Gini Flow lab orders,
// collapsed from the lab station's eight rungs (shared/labStages.js) into the
// four steps a patient cares about, plus app bookings not yet turned into an
// order. A reported order carries its documents row so the app can open the
// report straight from the tracker.
import pool from "../../config/db.js";
import { FLOOR_ACTION_STAGE, LAB_RUNGS } from "../../../shared/labStages.js";
import {
  HOME_COLLECTION_SQL,
  ORDER_COLLECTED_SQL,
  VISIT_HOME_SAMPLE_SQL,
} from "../giniflow/homeCollection.js";
import { LIVE_LAB_CASE_SQL } from "../giniflow/testsHold.js";
import { isSameLabTest } from "../billing/testNames.js";

export const PATIENT_LAB_STEPS = [
  { key: "booked", label: "Booked" },
  { key: "collected", label: "Sample collected" },
  { key: "processing", label: "Processing" },
  { key: "ready", label: "Report ready" },
];

const STEP_FOR_RUNG = {
  pending: "booked",
  drawing: "collected",
  collected: "collected",
  sent: "processing",
  received: "processing",
  processing: "processing",
  results: "processing",
  reported: "ready",
};

const STEP_FOR_STATUS = Object.fromEntries(
  LAB_RUNGS.flatMap((rung) => rung.sampleStatuses.map((s) => [s, STEP_FOR_RUNG[rung.key]])),
);

const RECENT_DAYS = 60;
const CASE_DAYS = 14;

export function patientStep(sampleStatus) {
  return STEP_FOR_STATUS[sampleStatus] ?? "booked";
}

const appSite = (site) => (site === "home" ? "home" : "hospital");

// Where the sample is (or was) taken, so the app never has to guess. An order
// still waiting at the bench counts as collected only when the visit's own
// sample was taken after that order was placed — a test added later needs a
// fresh draw.
export function orderCollection(o) {
  const step = patientStep(o.sample_status);
  const planned = o.planned_home ? "home" : "hospital";
  const early =
    step === "booked" &&
    o.visit_sample?.at &&
    new Date(o.created_at).getTime() <= new Date(o.visit_sample.at).getTime()
      ? o.visit_sample
      : null;
  const sample = step === "booked" ? early : (o.collected_info ?? null);
  const collected = step !== "booked" || !!early;
  return {
    step: early ? "collected" : step,
    collection: {
      planned,
      site: collected ? appSite(sample?.site) : null,
      collected_at: sample?.at ?? null,
    },
  };
}

// HealthRay names a panel "TFT (Thyroid Function Test) Total" where the doctor
// orders "TFT". Only the app's status tracker matches this loosely — billing
// keeps the strict rule.
const plainName = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\btotal\b/g, " ")
    .replace(/[^a-z0-9]+/g, "");
const sameTest = (a, b) =>
  isSameLabTest(a, b) || (plainName(a) !== "" && plainName(a) === plainName(b));

const STEP_RANK = Object.fromEntries(PATIENT_LAB_STEPS.map((s, i) => [s.key, i]));

// HealthRay's clock strings sometimes carry no zone; an unzoned time would be
// read in the server's zone and show the patient the wrong hour.
const zonedTime = (value) =>
  value && /(Z|[+-]\d{2}:?\d{2})$/.test(value) && !Number.isNaN(new Date(value).getTime())
    ? new Date(value).toISOString()
    : null;

// Most samples are booked and drawn in HealthRay, never as a Gini Flow order.
// A filed document is what makes a report openable; HealthRay saying it is
// reported only moves the step.
export function caseStatus(c) {
  const actions = c.actions ?? [];
  const reached = actions.reduce((max, a) => Math.max(max, FLOOR_ACTION_STAGE[a.action] ?? 0), 0);
  const floorStep = STEP_FOR_RUNG[LAB_RUNGS[reached]?.key] ?? "booked";
  const hrStep = c.reported_on
    ? "ready"
    : c.received_on
      ? "processing"
      : c.collected_on || c.phlebotomy === "Completed"
        ? "collected"
        : "booked";
  const step = c.document_id
    ? "ready"
    : STEP_RANK[hrStep] > STEP_RANK[floorStep]
      ? hrStep
      : floorStep;
  const drawn = step !== "booked";
  const taken = actions.find((a) => a.action === "sample_taken");
  const site = taken?.site ?? c.visit_sample?.site ?? null;
  return {
    step,
    report_ready: !!c.document_id,
    document_id: c.document_id ?? null,
    uploaded_at: c.document_at ?? null,
    collection: {
      planned: c.planned_home ? "home" : "hospital",
      // A home-collection patient whose draw names no site could be either.
      site: !drawn ? null : site ? appSite(site) : c.planned_home ? null : "hospital",
      collected_at: drawn ? (taken?.at ?? c.visit_sample?.at ?? zonedTime(c.collected_on)) : null,
    },
  };
}

// One line per test: an order whose tests HealthRay is already running takes the
// further-along of the two states; HealthRay tests with no order are added.
export function mergeCases(orders, cases) {
  const live = cases.map((c) => ({ ...c, status: caseStatus(c), left: [...(c.test_names ?? [])] }));
  const merged = orders.map((order) => {
    const sameDay = live.filter((c) => c.case_date === order.visit_date);
    const covering = order.tests.map((test) =>
      sameDay.find((c) => (c.test_names ?? []).some((name) => sameTest(name, test))),
    );
    for (const c of sameDay) {
      c.left = c.left.filter((name) => !order.tests.some((test) => sameTest(name, test)));
    }
    if (!covering.length || covering.some((c) => !c)) return order;
    const slowest = covering.reduce((a, b) =>
      STEP_RANK[b.status.step] < STEP_RANK[a.status.step] ? b : a,
    );
    return STEP_RANK[slowest.status.step] > STEP_RANK[order.step]
      ? { ...order, ...slowest.status }
      : order;
  });
  const extra = live
    .filter((c) => c.left.length)
    .map((c) => ({
      id: `case:${c.case_no}`,
      visit_date: c.case_date,
      tests: c.left,
      ...c.status,
    }));
  return [...merged, ...extra];
}

async function recentCases(patientId, db) {
  const { rows } = await db.query(
    `SELECT lc.case_no, lc.case_date::text AS case_date, lc.test_names,
            lc.raw_list_json->>'phlebotomy_status' AS phlebotomy,
            COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'collected_on' AS collected_on,
            COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'received_on' AS received_on,
            COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'reported_on' AS reported_on,
            (SELECT json_agg(json_build_object('action', a.action, 'site', a.collected_at_site,
                                               'at', COALESCE(a.collected_at, a.created_at)))
               FROM giniflow_lab_case_actions a WHERE a.case_no = lc.case_no) AS actions,
            d.id AS document_id, d.created_at AS document_at,
            CASE WHEN v.id IS NOT NULL THEN ${HOME_COLLECTION_SQL("v")} END AS planned_home,
            CASE WHEN v.id IS NOT NULL
                 THEN ${VISIT_HOME_SAMPLE_SQL("v", { reception: true })} END AS visit_sample
       FROM patients p
       JOIN lab_cases lc
         ON lc.case_date >= CURRENT_DATE - $2::int
        AND (lc.patient_id = p.id
             OR (lc.patient_id IS NULL AND p.file_no IS NOT NULL
                 AND lc.raw_list_json->'patient'->>'healthray_uid' = p.file_no))
       LEFT JOIN giniflow_visits v ON v.patient_id = p.id AND v.visit_date = lc.case_date
        AND v.merged_into_visit_id IS NULL
       LEFT JOIN LATERAL (
         SELECT doc.id, doc.created_at FROM documents doc
          WHERE doc.patient_id = p.id AND doc.notes = 'lab_case:' || lc.case_no
          ORDER BY doc.id DESC LIMIT 1
       ) d ON TRUE
      WHERE p.id = $1 AND ${LIVE_LAB_CASE_SQL("lc")}
      ORDER BY lc.case_date DESC, lc.case_no
      LIMIT 20`,
    [patientId, CASE_DAYS],
  );
  return rows;
}

export async function labStatusFor(patientId, db = pool) {
  const [{ rows: orders }, { rows: requests }, cases] = await Promise.all([
    db.query(
      `SELECT o.id, o.sample_status, o.urgency, o.uploaded_at, o.created_at,
              v.visit_date::text AS visit_date,
              ${HOME_COLLECTION_SQL("v")} AS planned_home,
              ${ORDER_COLLECTED_SQL("o")} AS collected_info,
              ${VISIT_HOME_SAMPLE_SQL("v", { reception: true })} AS visit_sample,
              d.id AS document_id,
              (SELECT array_agg(t.test_name ORDER BY t.test_name)
                 FROM giniflow_lab_order_tests t
                WHERE t.lab_order_id = o.id AND COALESCE(t.status, 'ordered') <> 'cancelled')
                AS tests
         FROM giniflow_lab_orders o
         JOIN giniflow_visits v ON v.id = o.visit_id
         LEFT JOIN documents d ON d.giniflow_lab_order_id = o.id
        WHERE v.patient_id = $1
          AND o.sample_status <> 'cancelled'
          AND v.visit_date >= CURRENT_DATE - $2::int
          AND NOT (o.urgency = 'next_visit' AND o.sample_status IN ('ordered', 'payment_pending'))
        ORDER BY v.visit_date DESC, o.created_at DESC
        LIMIT 20`,
      [patientId, RECENT_DAYS],
    ),
    db.query(
      `SELECT id, status, test_names, collection_type, est_total::float8 AS est_total,
              appointment_id, review_note, created_at
         FROM lab_test_requests
        WHERE patient_id = $1 AND status IN ('pending', 'approved', 'rejected')
          AND created_at >= NOW() - make_interval(days => $2)
        ORDER BY created_at DESC
        LIMIT 10`,
      [patientId, RECENT_DAYS],
    ),
    recentCases(patientId, db),
  ]);
  return {
    steps: PATIENT_LAB_STEPS,
    orders: mergeCases(
      orders.map((o) => ({
        id: o.id,
        visit_date: o.visit_date,
        tests: o.tests ?? [],
        ...orderCollection(o),
        report_ready: o.sample_status === "uploaded",
        document_id: o.document_id,
        uploaded_at: o.uploaded_at,
      })),
      cases,
    ),
    requests: requests.map((r) => ({
      id: r.id,
      status: r.status,
      tests: r.test_names ?? [],
      collection_type: r.collection_type,
      est_total: r.est_total,
      appointment_id: r.appointment_id,
      review_note: r.status === "rejected" ? r.review_note : null,
      created_at: r.created_at,
    })),
  };
}
