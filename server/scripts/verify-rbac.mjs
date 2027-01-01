// Asserts the RBAC wiring without flipping GRANT_ALL_CAPABILITIES.
//
// While that master switch is true, hasCapability() returns true for everyone,
// so you cannot confirm a permission mapping by observing that access works —
// everything works. This script re-implements the capability check WITHOUT the
// switch and runs it against the real ROUTE_CAPABILITIES table, so the matrix
// can be validated as it will behave once the switch is flipped off.
//
//   node server/scripts/verify-rbac.mjs
//
// Add a case here whenever you add a route prefix or change the role matrix.

import { capabilityForPath, requireAuth } from "../middleware/auth.js";
import { ROLE_CAPABILITIES, ALL, normalizeRole } from "../../shared/permissions.js";

// The capability check with the master switch deliberately bypassed.
const can = (role, required) => {
  if (!required) return true; // unmapped path → any authenticated doctor
  const caps = ROLE_CAPABILITIES[normalizeRole(role)];
  if (caps === ALL) return true;
  return (Array.isArray(required) ? required : [required]).some((c) => caps.includes(c));
};

// [path, role, expected]
const ROUTE_CASES = [
  ["/api/queue-screen", "queue_display", true],
  ["/api/queue-screen", "coordinator", true],
  ["/api/queue-screen", "admin", true],
  ["/api/queue-screen", "reception", false],
  ["/api/queue-screen", "consultant", false],
  ["/api/giniflow/board", "queue_display", false],
  ["/api/patients/1", "queue_display", false],
  ["/api/patient-history/1", "admin", true],
  ["/api/patient-history/1", "reception", true],
  ["/api/patient-history/1/bills", "reception_admin", true],
  ["/api/patient-history/search", "coordinator", true],
  ["/api/patient-history/1", "consultant", true],
  ["/api/patient-history/1/prescriptions", "mo", true],
  ["/api/patient-history/1/lab-reports", "rx_mo", true],
  ["/api/patient-history/1", "nurse", false],
  ["/api/patient-history/1", "lab", false],
  ["/api/patient-history/1", "pharmacy", false],
  ["/api/patient-history/1", "obt", false],
  ["/api/pharmacy/reports/rx-taken", "admin", true],
  ["/api/pharmacy/reports/rx-taken", "pharmacy_admin", true],
  ["/api/pharmacy/reports/rx-taken", "pharmacy", false],
  ["/api/pharmacy/reports/rx-taken", "reception", false],
  ["/api/lab-reports/tests", "admin", true],
  ["/api/lab-reports/tests", "lab_admin", true],
  ["/api/lab-reports/export.xlsx", "lab_admin", true],
  ["/api/lab-reports/tests", "lab", false],
  ["/api/lab-reports/tests", "reception", false],
  ["/api/lab-reports/tests", "nurse", false],
  ["/api/lab-reports/tat", "admin", true],
  ["/api/lab-reports/tat", "lab_admin", true],
  ["/api/lab-reports/tat/export.xlsx", "lab_admin", true],
  ["/api/lab-reports/tat", "lab", false],
  ["/api/lab-reports/tat", "reception", false],
  ["/api/lab-reports/tat", "nurse", false],
  ["/api/lab-report-layout", "admin", true],
  ["/api/lab-report-layout", "lab_admin", true],
  ["/api/lab-report-layout", "lab", false],
  ["/api/lab-report-layout", "reception", false],
  ["/api/lab-labels/settings", "admin", true],
  ["/api/lab-labels/settings", "lab_admin", true],
  ["/api/lab-labels/sample-types", "lab", false],
  ["/api/lab-labels/sample-types", "reception", false],
  ["/api/lab-analyzers/bridges", "admin", true],
  ["/api/lab-analyzers/bridges", "lab_admin", true],
  ["/api/lab-analyzers/bridges", "lab", false],
  ["/api/lab-analyzers/codes", "reception", false],
  ["/api/lab-analyzer-review/pending", "lab", false],
  ["/api/lab-analyzer-review/pending", "lab_admin", true],
  ["/api/lab-analyzer-review/pending", "admin", true],
  ["/api/lab-analyzer-review/pending", "reception", false],
  ["/api/lab-analyzer-review/pending", "tech", false],
  ["/api/giniflow/stations/lab/labels/order/x/prepare", "lab", true],
  ["/api/ai/complete", "reception", true],
  ["/api/ai/complete", "reception_admin", true],
  ["/api/ai/agent", "reception", false],
  ["/api/ai/clinical-intelligence", "reception", false],
  ["/api/ai/complete", "obt", true],
  ["/api/ai/agent", "obt", false],
  // Flow: the base any-of gate lets every role holding a FLOW_* key advance a visit...
  ["/api/flow/visits/12/advance", "nurse", false],
  ["/api/flow/visits/12/advance", "pharmacy", true],
  ["/api/flow/visits/12/advance", "reception", true],
  ["/api/flow/visits/12/advance", "obt", false],
  // ...while the narrower sub-prefixes stay owned by one part of the floor.
  ["/api/flow/checkin", "reception", true],
  ["/api/flow/checkin", "nurse", false],
  ["/api/flow/queue/vitals", "nurse", false],
  ["/api/flow/queue/vitals", "reception", true], // holds FLOW_COORDINATOR
  ["/api/flow/queue/vitals", "obt", false],
  ["/api/flow/queue/vitals_associate", "coordinator", true],
  ["/api/flow/queue/vitals_associate", "reception", true],
  ["/api/flow/queue/vitals_associate", "obt", false],
  ["/api/billing/bills", "reception", true],
  ["/api/billing/master/items", "reception", false],
  ["/api/billing/import/upload", "reception", false],
  ["/api/billing/settings", "reception", false],
  ["/api/billing/claims/pending", "reception", false],
  ["/api/billing/reports/daily", "reception", false],
  ["/api/billing/bills", "reception_admin", true],
  ["/api/billing/master/items", "reception_admin", true],
  ["/api/billing/import/upload", "reception_admin", true],
  ["/api/billing/import/sessions/1/decisions", "reception", false],
  ["/api/billing/import/sessions/1/commit", "coordinator", false],
  ["/api/billing/import/sessions/1/failed", "lab", false],
  ["/api/billing/import/history", "consultant", false],
  ["/api/billing/import/sessions/1/commit", "reception_admin", true],
  ["/api/billing/import/history", "admin", true],
  ["/api/billing/import/sessions", "reception", false],
  ["/api/billing/import/sessions", "coordinator", false],
  ["/api/billing/import/sessions", "reception_admin", true],
  ["/api/billing/import/sessions/1/commit", "admin", true],
  ["/api/billing/preview", "reception", true],
  ["/api/billing/preview", "reception_admin", true],
  ["/api/billing/preview", "admin", true],
  ["/api/billing/preview", "coordinator", true],
  ["/api/billing/preview", "lab", true],
  ["/api/billing/preview", "consultant", false],
  ["/api/billing/estimate", "lab", true],
  ["/api/billing/estimate", "lab_admin", true],
  ["/api/billing/estimate", "admin", true],
  ["/api/billing/estimate/items", "consultant", false],
  ["/api/billing/master/test-rule", "reception_admin", true],
  ["/api/billing/master/test-rule", "admin", true],
  ["/api/billing/master/test-rule", "reception", false],
  ["/api/billing/master/test-rule", "coordinator", false],
  ["/api/billing/master/payment-rules", "reception_admin", true],
  ["/api/billing/master/payment-rules", "admin", true],
  ["/api/billing/master/payment-rules", "reception", false],
  ["/api/billing/master/payment-rules", "coordinator", false],
  ["/api/billing/master/discounts", "reception_admin", true],
  ["/api/billing/master/discounts", "admin", true],
  ["/api/billing/master/discounts", "reception", false],
  ["/api/billing/master/discounts", "coordinator", false],
  ["/api/billing/master/consultant-fees", "reception_admin", true],
  ["/api/billing/master/consultant-fees", "admin", true],
  ["/api/billing/master/consultant-fees", "reception", false],
  ["/api/billing/master/consultant-fees", "coordinator", false],
  ["/api/billing/master/consultant-fees/copy", "reception_admin", true],
  ["/api/billing/master/consultant-fees/copy", "admin", true],
  ["/api/billing/master/consultant-fees/copy", "reception", false],
  ["/api/billing/master/consultant-fees/copy", "coordinator", false],
  ["/api/billing/settings", "reception_admin", false],
  ["/api/billing/claims/pending", "reception_admin", true],
  ["/api/billing/reports/daily", "reception_admin", true],
  ["/api/billing/settings", "admin", true],
  ["/api/billing/bills", "coordinator", true],
  ["/api/billing/master/items", "coordinator", false],
  ["/api/billing/bills", "lab", true],
  ["/api/billing/bills", "consultant", false],
  ["/api/billing/reports", "reception", false],
  ["/api/billing/reports/revenue_items", "reception", false],
  ["/api/billing/reports/revenue_items/export", "reception", false],
  ["/api/billing/reports", "coordinator", false],
  ["/api/billing/reports/collections", "lab", false],
  ["/api/billing/reports", "reception_admin", true],
  ["/api/billing/reports/revenue_items/export", "reception_admin", true],
  ["/api/billing/reports/collections", "admin", true],
  ["/api/privacy/requests", "admin", true],
  ["/api/privacy/access-log", "reception", false],
  ["/api/privacy/access-log", "consultant", false],
  ["/api/billing/patient-sheet", "admin", true],
  ["/api/billing/patient-sheet/export", "reception_admin", true],
  ["/api/billing/patient-sheet", "reception", false],
  ["/api/billing/patient-sheet/export", "auditor", false],
  ["/api/billing/audit/bills", "auditor", true],
  ["/api/billing/audit/items/export", "auditor", true],
  ["/api/billing/audit/bills/00000000-0000-0000-0000-000000000000/bill.pdf", "auditor", true],
  ["/api/billing/audit/bills", "reception_admin", true],
  ["/api/billing/audit/bills", "admin", true],
  ["/api/billing/audit/bills", "reception", false],
  ["/api/billing/audit/bills", "lab", false],
  ["/api/billing/bills/00000000-0000-0000-0000-000000000000", "auditor", false],
  ["/api/billing/bills", "auditor", false],
  ["/api/billing/master/items", "auditor", false],
  ["/api/billing/reports", "auditor", false],
  ["/api/billing/dues-register", "auditor", false],
  ["/api/billing/claims/pending", "auditor", false],
  ["/api/billing/settings", "auditor", false],
  ["/api/patients/1", "auditor", false],
  ["/api/appointments", "auditor", false],
  ["/api/admin/backfill-healthray-docs", "auditor", false],
  ["/api/giniflow/board", "auditor", false],
  ["/api/flow/checkin", "reception_admin", true],
  ["/api/appointments", "reception_admin", true],
  ["/api/admin/backfill-healthray-docs", "reception_admin", false],
  ["/api/flow/demo/seed", "coordinator", false],
  ["/api/flow/visit-types", "reception", true], // GET reference data for check-in
  // Admin backfills — previously reachable with no token at all.
  ["/api/admin/backfill-healthray-docs", "reception", false],
  ["/api/admin/backfill-healthray-docs", "admin", true],
  // Pharmacy worklist / AI utility / scheduling.
  ["/api/pharmacy/collection/today", "pharmacy", true],
  ["/api/pharmacy/collection/today", "nurse", false],
  ["/api/pharmacy/vendors", "pharmacy_admin", true],
  ["/api/pharmacy/vendors", "admin", true],
  ["/api/pharmacy/vendors", "pharmacy", false],
  ["/api/pharmacy/vendors", "reception", false],
  ["/api/pharmacy/medicines/search", "pharmacy", true],
  ["/api/pharmacy/medicines/search", "nurse", true],
  ["/api/pharmacy/medicines/search", "reception", false],
  ["/api/pharmacy/settings", "pharmacy", false],
  ["/api/pharmacy/settings", "pharmacy_admin", true],
  ["/api/pharmacy/purchases", "pharmacy_admin", true],
  ["/api/pharmacy/purchases", "pharmacy", true],
  ["/api/pharmacy/purchases", "reception", false],
  ["/api/pharmacy/adjustments", "pharmacy", false],
  ["/api/pharmacy/adjustments", "pharmacy_admin", true],
  ["/api/pharmacy/batches", "pharmacy", true],
  ["/api/pharmacy/batches", "nurse", true],
  ["/api/pharmacy/batches", "reception", false],
  ["/api/pharmacy/bills", "pharmacy", true],
  ["/api/pharmacy/bills", "pharmacy_admin", true],
  ["/api/pharmacy/bills", "reception", false],
  ["/api/pharmacy/bills", "nurse", false],
  ["/api/pharmacy/bills/00000000-0000-0000-0000-000000000000/returns", "pharmacy", true],
  ["/api/pharmacy/bills/00000000-0000-0000-0000-000000000000/returns", "reception", false],
  ["/api/pharmacy/bills/patients", "pharmacy", true],
  ["/api/pharmacy/bills/patients", "nurse", false],
  ["/api/pharmacy/settings/series", "pharmacy_admin", true],
  ["/api/pharmacy/settings/series", "pharmacy", false],
  ["/api/pharmacy/credit/requests", "pharmacy", true],
  ["/api/pharmacy/credit/requests", "reception", false],
  ["/api/pharmacy/credit/requests", "pharmacy_admin", true],
  ["/api/pharmacy/credit/dues", "pharmacy", true],
  ["/api/pharmacy/credit/dues", "nurse", false],
  ["/api/pharmacy/credit/patients/1/history", "pharmacy", true],
  ["/api/pharmacy/credit/patients/1/history", "reception", false],
  ["/api/pharmacy/transfers", "pharmacy_admin", true],
  ["/api/pharmacy/transfers", "pharmacy", false],
  ["/api/pharmacy/indents", "nurse", true],
  ["/api/pharmacy/indents", "pharmacy_admin", true],
  ["/api/pharmacy/indents", "pharmacy", false],
  ["/api/pharmacy/indents/patients", "nurse", true],
  ["/api/pharmacy/collect/dues", "reception", true],
  ["/api/pharmacy/collect/dues", "pharmacy", false],
  ["/api/pharmacy/collect/dues", "nurse", false],
  ["/api/pharmacy/expiry", "pharmacy", true],
  ["/api/pharmacy/expiry", "nurse", false],
  ["/api/pharmacy/vendor-returns", "pharmacy_admin", true],
  ["/api/pharmacy/vendor-returns", "pharmacy", false],
  ["/api/pharmacy/reports/dashboard", "pharmacy_admin", true],
  ["/api/pharmacy/reports/sales", "pharmacy", false],
  ["/api/pharmacy/collect", "reception", true],
  ["/api/pharmacy/collect", "reception_admin", true],
  ["/api/pharmacy/collect", "pharmacy", false],
  ["/api/pharmacy/reports", "pharmacy_admin", true],
  ["/api/pharmacy/reports", "pharmacy", false],
  ["/api/pharmacy/reports", "obt", false],
  ["/api/pharmacy/prescriptions", "pharmacy", true],
  ["/api/pharmacy/prescriptions", "pharmacy_admin", true],
  ["/api/pharmacy/prescriptions", "reception", false],
  ["/api/pharmacy/prescriptions", "nurse", false],
  ["/api/pharmacy/live/events", "pharmacy", true],
  ["/api/pharmacy/live/events", "pharmacy_admin", true],
  ["/api/pharmacy/live/events", "nurse", false],
  ["/api/pharmacy/live/events", "obt", false],
  ["/api/pharmacy/reports/top-items", "pharmacy_admin", true],
  ["/api/pharmacy/reports/top-items", "pharmacy", false],
  ["/api/pharmacy/accounts/ledger", "pharmacy_admin", true],
  ["/api/pharmacy/accounts/12", "pharmacy", true],
  ["/api/pharmacy/accounts/12", "reception", true],
  ["/api/pharmacy/accounts/12/credit-notes", "lab", true],
  ["/api/pharmacy/accounts/12/credit-notes", "lab_admin", true],
  ["/api/pharmacy/accounts/12/credit-notes", "tech", true],
  ["/api/pharmacy/accounts/12/credit-notes", "nurse", false],
  ["/api/pharmacy/collect", "lab", true],
  ["/api/pharmacy/collect", "lab_admin", true],
  ["/api/pharmacy/collect", "tech", true],
  ["/api/pharmacy/collect", "coordinator", false],
  ["/api/billing/master/items", "lab_admin", false],
  ["/api/billing/reports/collections", "lab_admin", false],
  ["/api/billing/settings", "lab_admin", false],
  ["/api/pharmacy/bills", "lab_admin", false],
  ["/api/pharmacy/accounts/12", "nurse", false],
  ["/api/pharmacy/accounts/12", "obt", false],
  ["/api/pharmacy/batches/list", "pharmacy", true],
  ["/api/pharmacy/batches/list", "obt", false],
  ["/api/extract", "mo", true],
  ["/api/extract", "lab", false],
  ["/api/sync/debug/patient/1", "reception", false],
  ["/api/sync/backfill/x", "mo", false],
  ["/api/sync/debug/patient/1", "admin", true],
  ["/api/sync/patient/1/resync", "reception", false],
  ["/api/availability/day", "reception", true],
  ["/api/availability/day", "pharmacy", false],
  ["/api/doctors/7/profile", "reception", true],
  ["/api/slot-catalog", "coordinator", true],
  ["/api/app-installs", "coordinator", true],
  ["/api/companion/mismatch-reviews", "lab", true],
  ["/api/push-tokens", "guest", false],
  // OBT is scoped to its call list, and doctors are kept out of it.
  ["/api/obt-status", "obt", true],
  ["/api/opd/appointments", "obt", true],
  ["/api/opd/appointments-range", "obt", false],
  ["/api/opd/cohort", "obt", false],
  ["/api/documents/12", "obt", true],
  ["/api/patients/12/documents", "obt", true],
  ["/api/companion/mismatch-reviews", "obt", true],
  ["/api/obt-status", "consultant", false],
  ["/api/analytics/report", "admin", true],
  ["/api/analytics/report", "consultant", true],
  ["/api/analytics/report", "mo", false],
  ["/api/analytics/report", "reception", false],
  ["/api/analytics/report", "obt", false],
  ["/api/analytics/export.xlsx", "guest", false],
  ["/api/reports/today", "consultant", true],
  ["/api/obt-dashboard", "obt", true],
  ["/api/obt-dashboard", "reception", true],
  ["/api/obt-dashboard", "coordinator", true],
  ["/api/obt-dashboard", "consultant", false],
  ["/api/obt-dashboard", "guest", false],
  // OBT was additionally given /find and /ghm, so it reaches what those pages
  // call — appointments, the GHM sheet, availability and call logging...
  ["/api/appointments", "obt", true],
  ["/api/ghm-appointments", "obt", true],
  ["/api/ghm-appointments/biomarkers", "obt", true],
  ["/api/appointment-changes", "obt", true],
  ["/api/availability/day", "obt", true],
  ["/api/call-attempts", "obt", true],
  ["/api/cc-calling/agents", "obt", true],
  ["/api/ghm-patient-record/55", "obt", true],
  ["/api/ghm-patient-record/55", "reception", true],
  ["/api/ghm-patient-record/document/9/stream", "obt", true],
  ["/api/ghm-patient-record/55", "guest", false],
  // ...but NOT the rest of the reception surface. These must stay closed, or
  // the grant has silently become RECEPTION_OPS by another name.
  ["/api/walkins", "obt", false],
  ["/api/cancellations", "obt", false],
  ["/api/station-tracking", "obt", false],
  ["/api/clinic-holidays", "obt", false],
  ["/api/diabetes-champions", "obt", false],
  ["/api/appointment-slots", "obt", false],
  ["/api/doctors/7/profile", "obt", false],
  // Reception keeps everything it had — the any-of rows must not narrow it.
  ["/api/appointments", "reception", true],
  ["/api/ghm-appointments", "reception", true],
  ["/api/call-attempts", "coordinator", true],
  ["/api/ghm-live/events", "obt", true],
  ["/api/ghm-live/events", "reception", true],
  ["/api/ghm-live/events", "lab", false],
  // PATIENT_CHART split: OBT looks patients up but must not get the record.
  ["/api/outcomes", "obt", false],
  ["/api/opd/patient-docs/55", "obt", false],
  ["/api/documents/55", "nurse", true],
  ["/api/documents/55", "reception", true],
  ["/api/outcomes", "pharmacy", true],
  // Regression: the /api/patient row must not shadow /api/patients.
  ["/api/patients/55", "obt", true],
  ["/api/patient/app/avatar", "obt", true],
  // Nurses do not work the refill queue (a prescribing decision)...
  ["/api/refill-requests", "nurse", false],
  ["/api/refill-requests", "consultant", true],
  // ...but the chart's own refill history stays readable: the nested path
  // resolves to /api/patients (PATIENT_READ), not the top-level queue.
  ["/api/patients/55/refill-requests", "nurse", true],
  // Messaging is PATIENT_READ on both sides — the AppLayout unread badge polls
  // /api/messages for every role, so the page gate had to match, not the API.
  ["/api/messages/unread-count", "nurse", true],
  ["/api/messages/unread-count", "pharmacy", true],
  ["/api/conversations/9/messages", "lab", true],
  ["/api/messages/unread-count", "guest", false],
  // Unknown roles normalize to guest and hold nothing.
  ["/api/patients/55/labs", "guest", false],
  ["/api/home-stats", "consultant", true],
  ["/api/home-stats", "obt", true],
  ["/api/home-stats", "pharmacy", true],
  ["/api/home-stats", "guest", true],
  // Prescription explainer: the Gini Flow station and nothing else on the floor.
  ["/api/giniflow/stations/rx/queue", "rx", true],
  ["/api/giniflow/stations/summary", "rx", true],
  ["/api/giniflow/stations/pharmacy/queue", "rx", true], // prefix-gated on VIEW; the route gate below is what closes it
  ["/api/giniflow/triage", "rx", false],
  ["/api/patients/55", "rx", false],
  ["/api/documents/55", "rx", false],
  ["/api/opd/appointments", "rx", false],
  ["/api/flow/visits", "rx", false],
];

// [path, doctorSession, expected] — "allow" means next() was called.
// Exercises requireAuth itself, where the public allowlists are tested BEFORE
// the capability map. A regression here would either expose a private endpoint
// or break the login screen / public patient tracker.
const AUTH_CASES = [
  ["/api/flow/track/abc123", undefined, "allow"],
  ["/api/flow/track/abc123/verify", undefined, "allow"],
  ["/api/flow/visits", undefined, 403], // flow is otherwise doctor-only
  ["/api/admin/backfill-healthray-docs", undefined, 401],
  ["/api/sync/debug/patient/1", undefined, 403],
  ["/api/sync/backfill/x", undefined, 403],
  ["/api/extract", undefined, 403],
  ["/api/health", undefined, "allow"],
  ["/api/doctors", undefined, "allow"], // login picker stays public
  ["/api/billing/bills", undefined, 403],
  ["/api/patient-history/1", undefined, 403],
  ["/api/billing/master/items", undefined, 403],
  ["/api/billing/preview", undefined, 403],
  ["/api/billing/master/test-rule", undefined, 403],
  ["/api/billing/master/payment-rules", undefined, 403],
  ["/api/billing/master/discounts", undefined, 403],
  ["/api/billing/master/consultant-fees", undefined, 403],
  ["/api/billing/reports/revenue_items", undefined, 403],
  ["/api/pharmacy/bills", undefined, 403],
  ["/api/pharmacy/collection/today", undefined, 403],
];

const runAuth = (path, doctor) => {
  let code = null;
  let nexted = false;
  const res = {
    status(c) {
      code = c;
      return this;
    },
    json() {
      return this;
    },
  };
  requireAuth({ path, doctor }, res, () => {
    nexted = true;
  });
  return nexted ? "allow" : code;
};

let failed = 0;
const check = (ok, line) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${line}`);
};

for (const [path, role, want] of ROUTE_CASES) {
  const required = capabilityForPath(path);
  const got = can(role, required);
  check(
    got === want,
    `${role.padEnd(11)} ${path.padEnd(40)} → ${got}  [${required ?? "unmapped"}]`,
  );
}
for (const [path, doctor, want] of AUTH_CASES) {
  const got = runAuth(path, doctor);
  check(got === want, `requireAuth ${path.padEnd(38)} → ${got} (want ${want})`);
}

console.log(
  failed ? `\n${failed} FAILED` : `\nall ${ROUTE_CASES.length + AUTH_CASES.length} passed`,
);
process.exit(failed ? 1 : 0);
