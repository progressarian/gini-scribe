// ============================================================================
// RBAC single source of truth — shared by the Node server and the Vite client.
//
// Dependency-free pure data + pure functions so it can be imported by both
// `server/` (run directly by Node) and `src/` (bundled by Vite).
//
// ── ENFORCEMENT IS ON ────────────────────────────────────────────────────────
// `GRANT_ALL_CAPABILITIES` is FALSE: access is decided per role by the
// ROLE_CAPABILITIES matrix below — the single place that says who-can-do-what.
// Both the API guards (server/middleware/auth.js) and the frontend nav +
// route guard (src/config/routes.js) read it from this file.
//
// Setting it back to TRUE is the emergency bypass: it makes hasCapability()
// return true for everyone and reopens the whole app. Use it to unblock a
// production lockout, then fix the matrix and turn it off again.
//
// Two things follow from the matrix being live:
//   - Adding a route or page WITHOUT a capability mapping now leaves it open to
//     every logged-in role. Add the mapping in the same change.
//   - normalizeRole() fails closed, so an unrecognized doctors.role silently
//     becomes `guest` (zero capabilities) and that account sees nothing.
//     `node server/scripts/audit-doctor-roles.mjs` checks stored roles for this.
//
// Assert the matrix itself with `node server/scripts/verify-rbac.mjs`.
// ============================================================================

// Master switch. While true, hasCapability() returns true for any role
// (everyone sees/does everything). False — the ROLE_CAPABILITIES matrix is
// active. Flip back to true only as an emergency bypass.
export const GRANT_ALL_CAPABILITIES = false;

// Canonical, lowercase role identifiers stored in doctors.role.
export const ROLES = {
  ADMIN: "admin",
  CONSULTANT: "consultant",
  MO: "mo",
  RX_MO: "rx_mo",
  NURSE: "nurse",
  LAB: "lab",
  LAB_ADMIN: "lab_admin",
  MACHINE_TECH: "machine_tech",
  ECHO_TECH: "echo_tech",
  XRAY_TECH: "xray_tech",
  TECH: "tech",
  RECEPTION: "reception",
  RECEPTION_ADMIN: "reception_admin",
  COORDINATOR: "coordinator",
  CARE_COORDINATOR: "care_coordinator",
  PHARMACY: "pharmacy",
  PHARMACY_ADMIN: "pharmacy_admin",
  // Prescription explainer. Its own role rather than a nurse account: the desk
  // is staffed by people who only explain and print the prescription, and
  // nothing else on the floor is theirs.
  RX: "rx",
  OBT: "obt", // outbound booking / call team — works tomorrow's appointment list
  // Physician-relations team (docs/CRM_PLAN.md). They are hospital staff but
  // not clinical staff: they never open a chart, and these roles deliberately
  // carry no patient capability at all. A growth executive who could read
  // patient records would defeat the point of the CRM's row-level security,
  // which exists precisely to keep referral work away from clinical content.
  HEAD_OF_GROWTH: "head_of_growth",
  GROWTH_MANAGER: "growth_manager",
  GROWTH_EXECUTIVE: "growth_executive",
  AUDITOR: "auditor",
  QUEUE_DISPLAY: "queue_display",
  GUEST: "guest",
};

// Capability keys. A capability is a coarse permission gating a group of API
// route prefixes and frontend pages.
export const CAPABILITIES = {
  // Identity-level lookup: find a patient, see who they are (name, phone, file
  // no, age/sex) and their appointments. Does NOT imply the clinical record.
  PATIENT_READ: "PATIENT_READ",
  // The clinical record itself: labs, medications, biomarkers, documents,
  // outcomes, visit history. Split out from PATIENT_READ so a non-clinical role
  // (the OBT call team) can look a patient up to phone them without being shown
  // 71 lab results and an active-medication list.
  PATIENT_CHART: "PATIENT_CHART",
  CLINICAL_WRITE: "CLINICAL_WRITE", // create/edit visits, intake, exam, plan, notes
  AI_TOOLS: "AI_TOOLS", // /ai, genie-chats, reasoning
  VITALS: "VITALS", // record vitals
  LAB_PORTAL: "LAB_PORTAL", // upload lab results
  LAB_REQUESTS: "LAB_REQUESTS", // view/manage lab test requests
  REFILLS: "REFILLS", // medication refills
  DOSE_REVIEWS: "DOSE_REVIEWS", // dose change requests
  SIDE_EFFECTS: "SIDE_EFFECTS", // patient-reported side effects
  RECEPTION_OPS: "RECEPTION_OPS", // OPD queue, appointments, GHM ops, walk-ins
  // The Doctor Growth CRM (docs/CRM_PLAN.md) — the physician-relations system
  // in the `crm` schema. This gates the pages and API; which *rows* a person
  // sees inside them is a separate question answered by their crm.users role
  // and enforced by row-level security, because a route capability cannot
  // express "only the doctors assigned to me".
  //
  // The registration doctor picker is deliberately NOT behind this. Front-desk
  // staff answer "who referred you?" without being CRM users at all, so
  // /api/crm/registration sits on PATIENT_READ alongside /api/patients.
  CRM_ACCESS: "CRM_ACCESS",
  CRM_IMPORT: "CRM_IMPORT",
  ANALYTICS: "ANALYTICS", // reports, clinical intelligence, dashboards
  MED_COLLECTION: "MED_COLLECTION", // pharmacy: mark medicine collection at the counter
  ADMIN: "ADMIN", // manage doctors/roles
  // Patient Flow Management module (docs/FLOW_MANAGEMENT_PLAN.md)
  FLOW_RECEPTION: "FLOW_RECEPTION", // check-in + journey builder
  FLOW_COORDINATOR: "FLOW_COORDINATOR", // live floor dashboard
  FLOW_STATION: "FLOW_STATION", // umbrella: holds at least one station desk
  FLOW_STATION_VITALS: "FLOW_STATION_VITALS",
  FLOW_STATION_MO: "FLOW_STATION_MO",
  FLOW_STATION_LAB: "FLOW_STATION_LAB",
  FLOW_STATION_DIET: "FLOW_STATION_DIET",
  FLOW_STATION_RX: "FLOW_STATION_RX",
  FLOW_STATION_PHARM: "FLOW_STATION_PHARM",
  FLOW_STATION_REPORTS: "FLOW_STATION_REPORTS",
  FLOW_FLOOR_VIEW: "FLOW_FLOOR_VIEW", // read the live floor board (no management)
  // The coordinator board page itself (/flow/coordinator). Its own key for the
  // same reason GINIFLOW_BOARD has one: FLOW_FLOOR_VIEW is the `/api/flow`
  // prefix gate, so every role that touches the flow module at all holds it —
  // consultants, MOs and reception included — and gating the board on it opened
  // the whole floor's management view to fifty-one people. FLOW_COORDINATOR is
  // no good either: that is the power to move patients, which reception needs at
  // the desk.
  FLOW_BOARD: "FLOW_BOARD",
  // A consultant's own worklist + hand-over offers. Consultants only: SD is
  // always a consultant (2,802) or admin (73), never an MO, so an MO's list
  // would always be empty.
  FLOW_MY_PATIENTS: "FLOW_MY_PATIENTS",
  // Consultant Station: the floor-wide view of who is seeing whom. Managers get
  // the hand-over controls on top; consultants get the read-only roll-call.
  FLOW_CONSULTANTS: "FLOW_CONSULTANTS",
  FLOW_PHARMACY: "FLOW_PHARMACY", // pharmacy dispense + confirm-exit (stops the clock)

  // Gini Flow — the replacement floor system (docs/gini-flow/). Deliberately its
  // own keys rather than reusing FLOW_*: access to the two boards is granted
  // independently while both run, and retiring the old module means deleting
  // every FLOW_* key without touching these.
  GINIFLOW_VIEW: "GINIFLOW_VIEW", // reach `/api/giniflow*` at all: every station gate sits behind it
  // The manager board itself (/giniflow/manager and the board/search/day-report
  // endpoints). Separate from GINIFLOW_VIEW because that key is the API-wide
  // prefix gate — a desk role needs it to work its own station, and taking it
  // away to hide the board would break the station instead.
  GINIFLOW_BOARD: "GINIFLOW_BOARD",
  GINIFLOW_REPORTS: "GINIFLOW_REPORTS",
  GINIFLOW_SLA_ADMIN: "GINIFLOW_SLA_ADMIN", // edit the Gini Flow time budgets
  // Add or retire a patient scheme, set its daily cap and its fees. Admin only,
  // deliberately: a receptionist who can raise the ECHS cap from 10 to 30 has
  // defeated the cap (33-PATIENT-SCHEME-PLAN.md §6). Tagging a patient with a
  // scheme is a different, wider power and stays on RECEPTION_OPS / OBT_OPS.
  SCHEME_ADMIN: "SCHEME_ADMIN",
  GINIFLOW_TOKEN_ASSIGN: "GINIFLOW_TOKEN_ASSIGN",
  GINIFLOW_MANAGE_QUEUE: "GINIFLOW_MANAGE_QUEUE", // reorder, prioritise and move patients on the board
  GINIFLOW_STATION_VITALS: "GINIFLOW_STATION_VITALS", // record vitals at the Gini Flow station
  GINIFLOW_STATION_RECEPTION: "GINIFLOW_STATION_RECEPTION", // clear lab payments
  GINIFLOW_STATION_LAB: "GINIFLOW_STATION_LAB", // collect samples, upload results
  // The lab is two physical benches (35-LAB-TWO-ROOM-SPLIT-PLAN.md §3.5). The
  // collection room draws the sample and sends it; the analyzer room receives,
  // runs and signs it out. One capability each, because a room may only record
  // its own steps — a phlebotomist marking a tube "processing" is the floor
  // losing track of where a sample physically is.
  GINIFLOW_STATION_LAB_COLLECT: "GINIFLOW_STATION_LAB_COLLECT", // lab station 1: order → collect → send
  GINIFLOW_STATION_LAB_PROCESS: "GINIFLOW_STATION_LAB_PROCESS", // lab station 2: receive → process → upload
  // The machine room: ABI, VPT, Fundus, TMT, ECG
  // (36-MACHINE-TEST-STATION-PLAN.md). Its own key rather than a lab one,
  // because nothing is drawn here — the patient sits at a machine, and the
  // person who runs them is not a phlebotomist.
  GINIFLOW_STATION_MACHINE: "GINIFLOW_STATION_MACHINE",
  // Taking a wrongly-attached report back off a machine test. Its own key, and
  // deliberately not in the technician's list: the upload is routine, undoing
  // one takes a report off a patient's chart. ADMIN is ALL, so it lands there
  // and nowhere else until somebody grants it.
  GINIFLOW_MACHINE_REPORT_REMOVE: "GINIFLOW_MACHINE_REPORT_REMOVE",
  // Echo Station (45-ECHO-STATION-PLAN.md): 2D Echo, split out of the machine
  // room into its own screen for its own person — same shape as the pair
  // above, one key to open the station, one to undo a wrongly-attached report.
  GINIFLOW_STATION_ECHO: "GINIFLOW_STATION_ECHO",
  GINIFLOW_ECHO_REPORT_REMOVE: "GINIFLOW_ECHO_REPORT_REMOVE",
  // X-Ray Station (46-XRAY-STATION-PLAN.md) — same shape again.
  GINIFLOW_STATION_XRAY: "GINIFLOW_STATION_XRAY",
  GINIFLOW_XRAY_REPORT_REMOVE: "GINIFLOW_XRAY_REPORT_REMOVE",
  GINIFLOW_TEST_CANCEL: "GINIFLOW_TEST_CANCEL",
  GINIFLOW_TEST_CANCEL_ANY: "GINIFLOW_TEST_CANCEL_ANY",
  GINIFLOW_TEST_CANCEL_DECIDE: "GINIFLOW_TEST_CANCEL_DECIDE",
  LAB_REPORT_VERIFY: "LAB_REPORT_VERIFY",
  LAB_REPORTS: "LAB_REPORTS",
  LAB_REPORT_RELEASE_REQUEST: "LAB_REPORT_RELEASE_REQUEST",
  LAB_REPORT_RELEASE_DECIDE: "LAB_REPORT_RELEASE_DECIDE",
  // Date changes patients ask for in the app: a visit moves the preferred date
  // on /ghm, so it belongs to whoever runs /ghm; a lab date belongs to the lab.
  APP_DATE_VISIT_DECIDE: "APP_DATE_VISIT_DECIDE",
  APP_DATE_LAB_DECIDE: "APP_DATE_LAB_DECIDE",
  GINIFLOW_OUTSIDE_REMOVE: "GINIFLOW_OUTSIDE_REMOVE",
  GINIFLOW_LAB_ROUTE_SWITCH: "GINIFLOW_LAB_ROUTE_SWITCH",
  GINIFLOW_STATION_DOCTOR: "GINIFLOW_STATION_DOCTOR", // the consultant's queue and consult screen
  GINIFLOW_MO_CLOSE: "GINIFLOW_MO_CLOSE", // end a visit without the consultant, prescription and all
  GINIFLOW_STATION_MO: "GINIFLOW_STATION_MO", // MO/SD workup, order tests, hand over
  GINIFLOW_STATION_PHARMACY: "GINIFLOW_STATION_PHARMACY", // dispense, counsel, close the visit
  GINIFLOW_STATION_RX: "GINIFLOW_STATION_RX", // the prescription explainer: explain the prescription
  // End a visit that never reaches a dispense. Roughly 90% of visits do not —
  // the patient takes the prescription from the counter and goes — and HealthRay
  // used to close those. The counter is where the visit actually ends, so this
  // belongs to the two people standing at it and to nobody else: a station that
  // cannot see the patient leave cannot honestly say they have
  // (38-MANUAL-FLOOR-PLAN.md).
  GINIFLOW_END_VISIT: "GINIFLOW_END_VISIT",
  // Print the finalised prescription for the patient. Its own key rather than a
  // station one: several desks need this single action and none of them should
  // inherit another desk's controls to get it.
  GINIFLOW_PRINT_RX: "GINIFLOW_PRINT_RX",
  // The pre-OPD triage board: categorise tomorrow's list, assign it, chase the
  // missing reports. Coordinator and admin only — reception works the desk and
  // the payment queue, and the categorisation here is a clinical judgement.
  GINIFLOW_TRIAGE: "GINIFLOW_TRIAGE",
  // External referrals: the letter out and the specialist follow-up
  // (docs/gini-flow/19-REFERRALS-STATION-PLAN.md §9). Coordinator and admin own
  // the tracking; the consultant is here because the referral is DECIDED in the
  // Care plan's chips, so they must be able to write one.
  GINIFLOW_REFERRALS: "GINIFLOW_REFERRALS",
  OBT_OPS: "OBT_OPS", // OBT outbound call team: tomorrow's appointment call list (/api/obt-status)
  CARE_FOLLOWUPS: "CARE_FOLLOWUPS",
  CARE_HOLD_SKIP: "CARE_HOLD_SKIP",
  OBT_ASSIGN: "OBT_ASSIGN",
  GHM_SLOT_ASSIGN: "GHM_SLOT_ASSIGN",
  BILLING_DESK: "BILLING_DESK",
  BILLING_EDIT_FINAL: "BILLING_EDIT_FINAL",
  BILLING_REFUND: "BILLING_REFUND",
  BILLING_MASTER: "BILLING_MASTER",
  BILLING_REASSIGN: "BILLING_REASSIGN",
  BILLING_SETTINGS: "BILLING_SETTINGS",
  BILLING_CLAIMS: "BILLING_CLAIMS",
  BILLING_REPORTS: "BILLING_REPORTS",
  OPD_SUMMARY: "OPD_SUMMARY",
  BILLING_DUES: "BILLING_DUES",
  BILLING_AUDIT: "BILLING_AUDIT",
  PRIVACY_MANAGE: "PRIVACY_MANAGE",
  BILLING_MEMBERSHIP_REGISTER: "BILLING_MEMBERSHIP_REGISTER",
  BILLING_MEMBERSHIP_EDIT: "BILLING_MEMBERSHIP_EDIT",
  // Patient-app offers (/settings/app): the discounts patients see on
  // the app's pre-visit lab bill. Separate from BILLING_MASTER because these
  // are marketing offers, not counter billing rules.
  APP_OFFERS_MANAGE: "APP_OFFERS_MANAGE",
  // Messages to app patients and the switches for each notification category.
  // Admin only: one press can reach every patient's phone.
  APP_NOTIFICATIONS_MANAGE: "APP_NOTIFICATIONS_MANAGE",
  PHARMACY_STOCK_VIEW: "PHARMACY_STOCK_VIEW",
  PHARMACY_STOCK_UPLOAD: "PHARMACY_STOCK_UPLOAD",
  PHARMACY_MASTER: "PHARMACY_MASTER",
  PHARMACY_PURCHASE: "PHARMACY_PURCHASE",
  PHARMACY_RECEIVE: "PHARMACY_RECEIVE",
  PHARMACY_STOCK_ADJUST: "PHARMACY_STOCK_ADJUST",
  PHARMACY_BILL: "PHARMACY_BILL",
  PHARMACY_CREDIT_REQUEST: "PHARMACY_CREDIT_REQUEST",
  PHARMACY_CREDIT_APPROVE: "PHARMACY_CREDIT_APPROVE",
  PHARMACY_DEPT_MANAGE: "PHARMACY_DEPT_MANAGE",
  PHARMACY_INDENT: "PHARMACY_INDENT",
  PHARMACY_COLLECT: "PHARMACY_COLLECT",
  PHARMACY_REPORTS: "PHARMACY_REPORTS",
  LAB_TEST_CATALOG: "LAB_TEST_CATALOG",
  LAB_ANALYZER_CONFIG: "LAB_ANALYZER_CONFIG",
  LAB_ANALYZER_REVIEW: "LAB_ANALYZER_REVIEW",
  RX_ORDER_SETTINGS: "RX_ORDER_SETTINGS",
  MEDICAL_CERTIFICATE_ISSUE: "MEDICAL_CERTIFICATE_ISSUE",
  QUEUE_SCREEN_VIEW: "QUEUE_SCREEN_VIEW",
  QUEUE_SCREEN_MANAGE: "QUEUE_SCREEN_MANAGE",
};

const C = CAPABILITIES;

// Wildcard sentinel — a role holding "*" passes every capability check.
export const ALL = "*";

const FULL_COUNTER_CAPABILITIES = [
  C.BILLING_DESK,
  C.BILLING_MEMBERSHIP_REGISTER,
  C.BILLING_EDIT_FINAL,
  C.BILLING_REFUND,
  C.PHARMACY_COLLECT,
];

const RECEPTION_CAPABILITIES = [
  C.PATIENT_READ,
  C.PATIENT_CHART,
  C.LAB_REQUESTS,
  C.REFILLS,
  C.RECEPTION_OPS,
  C.APP_DATE_VISIT_DECIDE,
  C.MED_COLLECTION,
  C.FLOW_RECEPTION,
  C.FLOW_COORDINATOR,
  C.FLOW_FLOOR_VIEW,
  C.FLOW_CONSULTANTS,
  C.FLOW_STATION,
  C.FLOW_STATION_VITALS,
  C.OBT_OPS,
  C.GHM_SLOT_ASSIGN,
  C.GINIFLOW_VIEW,
  C.GINIFLOW_BOARD,
  // No GINIFLOW_MANAGE_QUEUE: rearranging the floor is the coordinator's job.
  // The payment desk clearing a lab bill has no reason to be able to move any
  // patient to any station, and no plan asked for it (BQ-10).
  C.GINIFLOW_STATION_RECEPTION,
  C.GINIFLOW_TOKEN_ASSIGN,
  C.GINIFLOW_PRINT_RX,
  ...FULL_COUNTER_CAPABILITIES,
  C.GINIFLOW_TEST_CANCEL,
];

// ── The matrix ──────────────────────────────────────────────────────────────
// role -> array of capabilities (or ALL for everything). This is the one place
// to adjust who-can-do-what once GRANT_ALL_CAPABILITIES is set to false.
//
// These arrays are LIVE — editing one immediately changes what that role can
// reach, on both the API and the frontend. Re-run
// `node server/scripts/verify-rbac.mjs` after any change here.
export const ROLE_CAPABILITIES = {
  [ROLES.ADMIN]: ALL,
  [ROLES.CONSULTANT]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.CLINICAL_WRITE,
    C.AI_TOOLS,
    C.VITALS,
    C.LAB_REQUESTS,
    C.REFILLS,
    C.DOSE_REVIEWS,
    C.SIDE_EFFECTS,
    C.RECEPTION_OPS,
    C.ANALYTICS,
    // No station desk: a consultant's work is the SD/Chief consultation, done
    // from /consultant. In 2,837 MO steps not one was ever worked by a
    // consultant, and putting them on the MO desk only invited confusion
    // between the MO workup and their own consultation.
    C.FLOW_FLOOR_VIEW,
    // My Patients only. The floor-wide roll-call is folded into that page as a
    // second column, so a consultant has one desk, not two.
    C.FLOW_MY_PATIENTS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_STATION_MO,
    C.GINIFLOW_STATION_DOCTOR,
    // NOT GINIFLOW_REFERRALS. The consultant DECIDES referrals, from the Care
    // plan's chips, and the visit-scoped chip endpoints accept
    // GINIFLOW_STATION_DOCTOR for exactly that. The desk itself — every
    // patient's referrals for the day, booking specialist appointments, closing
    // loops — is the coordinator's, which is what 19 §9 describes. Granting the
    // capability outright would also have opened /giniflow/station/referrals,
    // because src/config/routes.js gates that page on the same key.
    C.GINIFLOW_PRINT_RX,
    C.RX_ORDER_SETTINGS,
    C.MEDICAL_CERTIFICATE_ISSUE,
  ],
  [ROLES.MO]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.CLINICAL_WRITE,
    C.AI_TOOLS,
    C.VITALS,
    C.LAB_REQUESTS,
    C.REFILLS,
    C.DOSE_REVIEWS,
    C.SIDE_EFFECTS,
    C.RECEPTION_OPS,
    C.FLOW_STATION,
    C.FLOW_STATION_MO,
    C.FLOW_FLOOR_VIEW,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_STATION_VITALS,
    C.GINIFLOW_STATION_MO,
    C.GINIFLOW_MO_CLOSE,
    C.GINIFLOW_PRINT_RX,
    C.RX_ORDER_SETTINGS,
  ],
  [ROLES.RX_MO]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.CLINICAL_WRITE,
    C.AI_TOOLS,
    C.VITALS,
    C.LAB_REQUESTS,
    C.RECEPTION_OPS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_STATION_MO,
    C.GINIFLOW_STATION_DOCTOR,
    C.GINIFLOW_MO_CLOSE,
    C.GINIFLOW_PRINT_RX,
    C.RX_ORDER_SETTINGS,
  ],
  // No REFILLS: working the refill queue is a prescribing decision, so nurses
  // don't approve them. They can still see a patient's refill history in the
  // chart — /api/patients/:id/refill-requests resolves to /api/patients,
  // not to the top-level /api/refill-requests queue.
  [ROLES.NURSE]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.VITALS,
    C.LAB_REQUESTS,
    C.SIDE_EFFECTS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_STATION_VITALS,
    C.GINIFLOW_STATION_RX,
    C.GINIFLOW_PRINT_RX,
    C.PHARMACY_INDENT,
  ],
  // Lab/tech need PATIENT_READ so they can look up whose report they're
  // uploading (Find + chart), on top of the lab upload/request capabilities.
  [ROLES.LAB]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.LAB_PORTAL,
    C.LAB_REQUESTS,
    // No FLOW_* keys. The lab works the Gini Flow rooms now, and the old flow
    // module's coordinator board and lab station are not theirs to open —
    // FLOW_FLOOR_VIEW is what /flow/coordinator gates on, FLOW_STATION_LAB what
    // /flow/station/lab gates on, and FLOW_STATION only opens a launcher with
    // nothing left in it. Dropping them also closes /api/flow*, which this role
    // has no remaining call on.
    C.GINIFLOW_VIEW,
    C.GINIFLOW_BOARD,
    C.GINIFLOW_STATION_LAB,
    C.GINIFLOW_STATION_LAB_COLLECT,
    ...FULL_COUNTER_CAPABILITIES,
    C.GINIFLOW_TEST_CANCEL,
    C.LAB_REPORT_RELEASE_REQUEST,
  ],
  // The analyzer bench. Everything `lab` has, minus the collection room and plus
  // the processing room — the split is the point, so this role deliberately
  // cannot mark a sample collected or sent.
  //
  // GINIFLOW_VIEW is not optional here: `/api/giniflow*` is prefix-gated on it
  // in middleware/auth.js before any per-route capability runs, so without it
  // this role would pass the frontend check for its own station and then 403 on
  // every call the page makes — see the note on TECH below.
  [ROLES.LAB_ADMIN]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.LAB_PORTAL,
    C.LAB_REQUESTS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_BOARD,
    C.GINIFLOW_STATION_LAB,
    // Both rooms. It runs the lab, so it works the analyzer bench AND can take a
    // collection when the other bench is unstaffed — the split is about who is
    // accountable for each step, not about locking the person who owns the lab
    // out of half of it.
    C.GINIFLOW_STATION_LAB_COLLECT,
    C.GINIFLOW_STATION_LAB_PROCESS,
    ...FULL_COUNTER_CAPABILITIES,
    C.GINIFLOW_TEST_CANCEL,
    C.GINIFLOW_TEST_CANCEL_ANY,
    C.GINIFLOW_STATION_MACHINE,
    C.LAB_TEST_CATALOG,
    C.LAB_ANALYZER_CONFIG,
    C.LAB_ANALYZER_REVIEW,
    C.GINIFLOW_OUTSIDE_REMOVE,
    C.GINIFLOW_LAB_ROUTE_SWITCH,
    C.LAB_REPORT_VERIFY,
    C.LAB_REPORTS,
    C.LAB_REPORT_RELEASE_REQUEST,
    C.LAB_REPORT_RELEASE_DECIDE,
    C.APP_DATE_LAB_DECIDE,
  ],
  // The machine room — ABI, VPT, Fundus, TMT and ECG. Modelled on the lab role,
  // because the shape of the job is the same: one desk, one queue, reports that
  // land on a chart. What differs is that nothing is drawn, so it holds neither
  // collection nor the analyzer bench.
  //
  // GINIFLOW_VIEW is not optional: `/api/giniflow*` is prefix-gated on it in
  // middleware/auth.js before any per-route capability runs, so without it this
  // role would pass the frontend check for its own station and then 403 on every
  // call the page makes — a broken screen rather than an honest refusal.
  [ROLES.MACHINE_TECH]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.LAB_PORTAL,
    C.LAB_REQUESTS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_BOARD,
    C.GINIFLOW_STATION_MACHINE,
    C.GINIFLOW_TEST_CANCEL,
  ],
  // Echo Station (45-ECHO-STATION-PLAN.md) — same shape as machine_tech above,
  // scoped to Echo alone. Deliberately its own role rather than widening
  // machine_tech: Echo is run by its own person, and this is a different
  // accountability, the same reasoning that kept the machine room separate
  // from the lab's two benches.
  //
  // No GINIFLOW_BOARD: a single-station technician has no reason to open the
  // floor coordinator's board, and holding it put "Flow Coordinator" on their
  // launcher next to their own station's tile. Their station's own screen
  // needs only GINIFLOW_STATION_ECHO — none of its calls are board-gated.
  [ROLES.ECHO_TECH]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.LAB_PORTAL,
    C.LAB_REQUESTS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_STATION_ECHO,
    C.GINIFLOW_TEST_CANCEL,
  ],
  // X-Ray Station (46-XRAY-STATION-PLAN.md) — same shape as echo_tech, its
  // own role rather than the existing tech accounts (blood collection). Same
  // reasoning for leaving GINIFLOW_BOARD out.
  [ROLES.XRAY_TECH]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.LAB_PORTAL,
    C.LAB_REQUESTS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_STATION_XRAY,
    C.GINIFLOW_TEST_CANCEL,
  ],
  [ROLES.TECH]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.LAB_PORTAL,
    C.LAB_REQUESTS,
    // No FLOW_* keys, for the same reason as the lab role above: the old flow
    // module's coordinator board and lab station are not this role's to open.
    // GINIFLOW_VIEW is what makes GINIFLOW_STATION_LAB below mean anything.
    // `/api/giniflow*` is prefix-gated on VIEW in middleware/auth.js before any
    // per-route capability runs, so without it a tech held the lab-station
    // capability and still got 403 on every lab endpoint — and, worse, passed
    // the FRONTEND check for /giniflow/station/lab (which gates on
    // GINIFLOW_STATION_LAB) and landed on a page whose every call failed.
    // A broken screen, not an honest refusal.
    C.GINIFLOW_VIEW,
    C.GINIFLOW_BOARD,
    C.GINIFLOW_STATION_LAB,
    C.GINIFLOW_STATION_LAB_COLLECT,
    ...FULL_COUNTER_CAPABILITIES,
    C.GINIFLOW_TEST_CANCEL,
  ],
  [ROLES.RECEPTION]: RECEPTION_CAPABILITIES,
  [ROLES.RECEPTION_ADMIN]: [
    ...RECEPTION_CAPABILITIES,
    C.BILLING_MASTER,
    C.BILLING_CLAIMS,
    C.BILLING_REPORTS,
    C.BILLING_DUES,
    C.BILLING_AUDIT,
    C.APP_OFFERS_MANAGE,
  ],
  [ROLES.AUDITOR]: [C.BILLING_AUDIT],
  // Coordinators run GHM ops/calling and need Genie Chats with patients.
  // The GDA works two desks: Vitals and the Assistant Station. Dietitian was
  // never theirs — 4 steps ever, none worked by hand, no dietitian accounts —
  // and re-assigning patients between consultants (FLOW_CONSULTANTS) is an
  // admin/reception job. FLOW_COORDINATOR is separate and still lets them
  // override anything from the floor screens.
  [ROLES.COORDINATOR]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.AI_TOOLS,
    C.RECEPTION_OPS,
    C.APP_DATE_VISIT_DECIDE,
    C.FLOW_RECEPTION,
    C.FLOW_COORDINATOR,
    C.FLOW_BOARD,
    C.FLOW_FLOOR_VIEW,
    C.FLOW_STATION,
    C.FLOW_STATION_VITALS,
    C.FLOW_STATION_REPORTS,
    C.OBT_OPS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_BOARD,
    C.GINIFLOW_REPORTS,
    C.GINIFLOW_SLA_ADMIN,
    C.GINIFLOW_MANAGE_QUEUE,
    C.GINIFLOW_STATION_VITALS,
    C.GINIFLOW_STATION_RECEPTION,
    C.GINIFLOW_STATION_LAB,
    // Collection only. The coordinator runs the floor, and calling a patient
    // over for their bloods is floor work; the analyzer bench is not — it signs
    // results out onto a chart, which is the lab's own accountability and
    // belongs to lab_admin alone.
    C.GINIFLOW_STATION_LAB_COLLECT,
    C.BILLING_DESK,
    C.BILLING_REFUND,
    C.BILLING_MEMBERSHIP_REGISTER,
    C.GINIFLOW_STATION_MO,
    C.GINIFLOW_TRIAGE,
    C.GINIFLOW_STATION_RX,
    C.GINIFLOW_PRINT_RX,
    C.GINIFLOW_TEST_CANCEL,
    C.QUEUE_SCREEN_VIEW,
    C.QUEUE_SCREEN_MANAGE,
  ],
  [ROLES.PHARMACY]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.REFILLS,
    C.DOSE_REVIEWS,
    C.MED_COLLECTION,
    C.FLOW_PHARMACY,
    C.GINIFLOW_VIEW,
    // The last desk on the floor: dispensing, counselling and the exit that ends
    // the visit. Pharmacy and admin only — nobody else closes a patient's day.
    C.GINIFLOW_STATION_PHARMACY,
    C.GINIFLOW_END_VISIT,
    C.GINIFLOW_PRINT_RX,
    C.PHARMACY_STOCK_VIEW,
    C.PHARMACY_RECEIVE,
    C.PHARMACY_BILL,
    C.PHARMACY_CREDIT_REQUEST,
  ],
  [ROLES.PHARMACY_ADMIN]: [
    C.PATIENT_READ,
    C.PATIENT_CHART,
    C.REFILLS,
    C.DOSE_REVIEWS,
    C.MED_COLLECTION,
    C.FLOW_PHARMACY,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_STATION_PHARMACY,
    C.GINIFLOW_END_VISIT,
    C.GINIFLOW_PRINT_RX,
    C.PHARMACY_STOCK_VIEW,
    C.PHARMACY_STOCK_UPLOAD,
    C.PHARMACY_MASTER,
    C.PHARMACY_PURCHASE,
    C.PHARMACY_RECEIVE,
    C.PHARMACY_STOCK_ADJUST,
    C.PHARMACY_BILL,
    C.PHARMACY_CREDIT_REQUEST,
    C.PHARMACY_CREDIT_APPROVE,
    C.PHARMACY_DEPT_MANAGE,
    C.PHARMACY_INDENT,
    C.PHARMACY_REPORTS,
  ],
  // OBT outbound call team. The ONLY role without PATIENT_CHART: they phone
  // patients to confirm tomorrow's appointment, which needs identity and phone
  // (PATIENT_READ) but not labs or medications. Documents open to them only
  // through OBT_OPS on /api/documents and /api/ai/complete, so the /companion capture page
  // works end to end (upload, classify, extract, save, delete). /find and /ghm reach
  // them through those pages' own any-of gates, not through RECEPTION_OPS, so
  // /opd and the reception inbox stay closed. Doctor roles (consultant/mo) are
  // intentionally excluded from OBT_OPS.
  // Prescription explainer. Three capabilities and nothing more: GINIFLOW_VIEW
  // because `/api/giniflow*` is prefix-gated on it before any per-route check
  // runs, the station itself, and the print/reissue action the desk exists for.
  // No PATIENT_READ or PATIENT_CHART — the station's own endpoints carry
  // everything the screen shows, so the chart never has to open here.
  [ROLES.RX]: [C.GINIFLOW_VIEW, C.GINIFLOW_STATION_RX, C.GINIFLOW_END_VISIT, C.GINIFLOW_PRINT_RX],
  [ROLES.OBT]: [C.PATIENT_READ, C.OBT_OPS, C.APP_DATE_VISIT_DECIDE],
  [ROLES.CARE_COORDINATOR]: [
    C.PATIENT_READ,
    C.CARE_FOLLOWUPS,
    C.OBT_OPS,
    C.GINIFLOW_VIEW,
    C.GINIFLOW_REFERRALS,
    C.GINIFLOW_TRIAGE,
    C.GINIFLOW_BOARD,
    C.GINIFLOW_STATION_DOCTOR,
  ],
  // The three growth roles hold exactly one capability. Which doctors, visits
  // and referrals they can actually see is decided inside the CRM by their
  // crm.users role and enforced by RLS — a route capability cannot express
  // "only the doctors assigned to me", so it does not try.
  [ROLES.HEAD_OF_GROWTH]: [C.CRM_ACCESS, C.CRM_IMPORT],
  [ROLES.GROWTH_MANAGER]: [C.CRM_ACCESS],
  [ROLES.GROWTH_EXECUTIVE]: [C.CRM_ACCESS],

  [ROLES.QUEUE_DISPLAY]: [C.QUEUE_SCREEN_VIEW],

  [ROLES.GUEST]: [],
};

// Legacy / mis-cased aliases mapped to canonical roles.
const ROLE_ALIASES = {
  md: ROLES.CONSULTANT,
};

// Normalize a stored role to a known canonical value. Unknown roles fail
// closed to GUEST (no capabilities) rather than silently inheriting access.
export function normalizeRole(role) {
  if (!role || typeof role !== "string") return ROLES.GUEST;
  const lower = role.trim().toLowerCase();
  if (ROLE_ALIASES[lower]) return ROLE_ALIASES[lower];
  return Object.prototype.hasOwnProperty.call(ROLE_CAPABILITIES, lower) ? lower : ROLES.GUEST;
}

const OWN_LIST_ROLES = [ROLES.CONSULTANT, ROLES.MO, ROLES.RX_MO];

// Roles that actually hold a personal consultation queue. Admin holds ALL, so a
// plain capability check puts "My Patients" in their switcher too — but admin
// runs the floor, they do not consult, so the desk is meaningless to them.
const OWN_CONSULT_QUEUE_ROLES = [ROLES.CONSULTANT];

export function hasOwnConsultQueue(role) {
  return OWN_CONSULT_QUEUE_ROLES.includes(normalizeRole(role));
}

export function hasOwnPatientList(role) {
  return OWN_LIST_ROLES.includes(normalizeRole(role));
}

// True if the given role holds the capability. Admin / ALL short-circuits true.
// (If the master switch is ever flipped back on, everyone is granted everything.)
export const DOCTOR_CAPABILITY_OVERRIDES = {
  3: { grant: [C.GINIFLOW_STATION_ECHO], revoke: [C.GINIFLOW_STATION_MO] },
};

const roleOf = (who) => (who && typeof who === "object" ? who.role : who);
const doctorIdOf = (who) =>
  who && typeof who === "object" ? Number(who.doctor_id ?? who.id) || null : null;

export function hasCapability(who, capability) {
  if (GRANT_ALL_CAPABILITIES) return true;
  if (capability === C.OBT_ASSIGN && who?.can_assign_calls === true) return true;
  if (capability === C.GHM_SLOT_ASSIGN && who?.can_assign_slots === true) return true;
  const override = DOCTOR_CAPABILITY_OVERRIDES[doctorIdOf(who)];
  if (override?.revoke.includes(capability)) return false;
  if (override?.grant.includes(capability)) return true;
  const caps = ROLE_CAPABILITIES[normalizeRole(roleOf(who))];
  if (!caps) return false;
  if (caps === ALL) return true;
  return caps.includes(capability);
}

// True if the role holds ANY of the given capabilities. Accepts a bare
// capability or an array of them, so callers can pass a route/page gate
// straight through without checking its shape first.
//
// Needed because some surfaces are legitimately reached by several roles that
// arrive from different capabilities — every FLOW_* role reads and advances the
// same /api/flow/visits, but no single capability is common to all of them
// (reception/coordinator have FLOW_RECEPTION, clinicians have FLOW_STATION,
// pharmacy has FLOW_PHARMACY). An any-of gate expresses that without inventing
// a synthetic "can touch flow" capability that duplicates the other four.
export const REFUND_CAPABILITY = CAPABILITIES.BILLING_REFUND;

export function hasAnyCapability(who, capabilities) {
  if (GRANT_ALL_CAPABILITIES) return true;
  const list = Array.isArray(capabilities) ? capabilities : [capabilities];
  return list.some((c) => hasCapability(who, c));
}

const holdsFullCounter = (role) =>
  FULL_COUNTER_CAPABILITIES.every((capability) => hasCapability(role, capability));

export const counterRoleOf = (role) =>
  role !== ROLES.RECEPTION_ADMIN && role !== ROLES.ADMIN && holdsFullCounter(role)
    ? ROLES.RECEPTION
    : role;

export const PATIENT_RECORDS_CAPABILITIES = [C.GINIFLOW_STATION_RECEPTION, C.CLINICAL_WRITE];

export const canSeePatientBills = (who) =>
  hasCapability(who, C.GINIFLOW_STATION_RECEPTION) && hasCapability(who, C.BILLING_DESK);

// ── Flow stations ───────────────────────────────────────────────────────────
// Each of the six station desks has its own capability, so a role only reaches
// the desk it actually works. STATION_CAPABILITY is keyed by the URL slug
// (/flow/station/:slug); STATION_ROLE_CAPABILITY by the assigned_role stored on
// flow_visit_steps, which is what the queue API and the step guards match on.
export const STATION_CAPABILITY = {
  vitals: CAPABILITIES.FLOW_STATION_VITALS,
  mo: CAPABILITIES.FLOW_STATION_MO,
  lab: CAPABILITIES.FLOW_STATION_LAB,
  dietitian: CAPABILITIES.FLOW_STATION_DIET,
  rx: CAPABILITIES.FLOW_STATION_RX,
  pharmacy: CAPABILITIES.FLOW_STATION_PHARM,
  assistant: CAPABILITIES.FLOW_STATION_REPORTS,
};

export const GINIFLOW_LAUNCHER_CAPABILITY = {
  manager: CAPABILITIES.GINIFLOW_BOARD,
  vitals: CAPABILITIES.GINIFLOW_STATION_VITALS,
  reception: CAPABILITIES.GINIFLOW_STATION_RECEPTION,
  lab: CAPABILITIES.GINIFLOW_STATION_LAB,
  lab_collect: CAPABILITIES.GINIFLOW_STATION_LAB_COLLECT,
  lab_process: CAPABILITIES.GINIFLOW_STATION_LAB_PROCESS,
  machine: CAPABILITIES.GINIFLOW_STATION_MACHINE,
  echo: CAPABILITIES.GINIFLOW_STATION_ECHO,
  xray: CAPABILITIES.GINIFLOW_STATION_XRAY,
  mo_sd: CAPABILITIES.GINIFLOW_STATION_MO,
  doctor: CAPABILITIES.GINIFLOW_STATION_DOCTOR,
  rx: CAPABILITIES.GINIFLOW_STATION_RX,
  pharmacy: CAPABILITIES.GINIFLOW_STATION_PHARMACY,
  triage: CAPABILITIES.GINIFLOW_TRIAGE,
  referrals: CAPABILITIES.GINIFLOW_REFERRALS,
};

export const STATION_ROLE_CAPABILITY = {
  vitals_associate: CAPABILITIES.FLOW_STATION_VITALS,
  mo: CAPABILITIES.FLOW_STATION_MO,
  lab_tech: CAPABILITIES.FLOW_STATION_LAB,
  dietitian: CAPABILITIES.FLOW_STATION_DIET,
  nurse: CAPABILITIES.FLOW_STATION_RX,
  pharmacist: CAPABILITIES.FLOW_STATION_PHARM,
  report_desk: CAPABILITIES.FLOW_STATION_REPORTS,
};

// sd/chief and billing have no station queue — they're worked from the
// clinical screens (/consultant, /flow/my-patients) or the floor — but a step
// assigned to them still needs a real check in canWorkStationRole below, or
// any authenticated role could start/complete someone else's consultation or
// billing step by calling the API directly. SD/Chief is always a consultant
// or admin (never an MO); billing is worked from the floor, i.e. a coordinator.
// Kept separate from STATION_ROLE_CAPABILITY (rather than adding to it) because
// ownsStationRole must keep failing closed here — journey editing on these
// steps stays FLOW_COORDINATOR-only, never granted by holding the desk.
const DESKLESS_ROLE_CAPABILITY = {
  sd: CAPABILITIES.FLOW_MY_PATIENTS,
  chief: CAPABILITIES.FLOW_MY_PATIENTS,
  billing: CAPABILITIES.FLOW_COORDINATOR,
};

// Can this role work a step assigned to `assignedRole`? True waiting-area
// steps (assigned_role 'flow_coordinator', never a doctors.role) stay
// unrestricted — nobody is ever "called in" to a wait step.
export function canWorkStationRole(role, assignedRole) {
  const cap = STATION_ROLE_CAPABILITY[assignedRole];
  if (cap) return hasCapability(role, cap);
  const desklessCap = DESKLESS_ROLE_CAPABILITY[assignedRole];
  if (desklessCap) return hasCapability(role, desklessCap);
  return true;
}

// Stricter form, for editing a journey rather than working a step: the role must
// hold a real station desk for `assignedRole`. Unlike canWorkStationRole this
// fails closed on the desk-less roles (sd, chief, billing, waiting areas), so a
// nurse can add or remove their own Vitals step but not an SD Consultation.
export function ownsStationRole(role, assignedRole) {
  const cap = STATION_ROLE_CAPABILITY[assignedRole];
  return cap ? hasCapability(role, cap) : false;
}

// ── Analytics: per-person gate ───────────────────────────────────────────────
// /analytics (the Population page) and its /api/analytics endpoints are narrower
// than CAP.ANALYTICS, which several roles hold for /reports and /ci. This page
// is restricted to one named admin, so the check is identity-level, not
// role-level: admin role AND a name on the allowlist.
//
// Matched on name because doctors.id is environment-specific. Names are
// compared lowercase as a substring, so "Dr. Gurjot Singh" and a bare short_name
// both match. Add an entry here to widen access.
export const ANALYTICS_ALLOWED_NAMES = ["gurjot"];

// Accepts either shape of the session object: the frontend's currentDoctor
// (doctors row — name/short_name) or the server's req.doctor (JWT claims —
// doctor_name/short_name).
export function canViewAnalytics(doctor) {
  if (!doctor) return false;
  if (normalizeRole(doctor.role) !== ROLES.ADMIN) return false;
  const names = [doctor.name, doctor.doctor_name, doctor.short_name];
  return names.some(
    (n) =>
      typeof n === "string" &&
      ANALYTICS_ALLOWED_NAMES.some((allowed) => n.toLowerCase().includes(allowed)),
  );
}
