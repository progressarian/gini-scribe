// Lab status for the patient app: the patient's recent Gini Flow lab orders,
// collapsed from the lab station's eight rungs (shared/labStages.js) into the
// four steps a patient cares about, plus app bookings not yet turned into an
// order. A reported order carries its documents row so the app can open the
// report straight from the tracker.
import pool from "../../config/db.js";
import { LAB_RUNGS } from "../../../shared/labStages.js";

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

export function patientStep(sampleStatus) {
  return STEP_FOR_STATUS[sampleStatus] ?? "booked";
}

export async function labStatusFor(patientId, db = pool) {
  const [{ rows: orders }, { rows: requests }] = await Promise.all([
    db.query(
      `SELECT o.id, o.sample_status, o.urgency, o.uploaded_at, v.visit_date::text AS visit_date,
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
  ]);
  return {
    steps: PATIENT_LAB_STEPS,
    orders: orders.map((o) => ({
      id: o.id,
      visit_date: o.visit_date,
      tests: o.tests ?? [],
      step: patientStep(o.sample_status),
      report_ready: o.sample_status === "uploaded",
      document_id: o.document_id,
      uploaded_at: o.uploaded_at,
    })),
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
