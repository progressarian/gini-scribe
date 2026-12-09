export const ROUTE_MAP = {
  home: "/",
  dashboard: "/dashboard",
  quick: "/quick",
  patient: "/patient",
  intake: "/intake",
  fu_load: "/fu-load",
  fu_review: "/fu-review",
  fu_edit: "/fu-edit",
  fu_symptoms: "/fu-symptoms",
  fu_gen: "/fu-gen",
  hxclinical: "/history-clinical",
  exam: "/exam",
  assess: "/assess",
  vitals: "/vitals",
  mo: "/mo",
  consultant: "/consultant",
  plan: "/plan",
  docs: "/docs",
  messages: "/messages",
  labportal: "/lab-portal",
  history: "/history",
  outcomes: "/outcomes",
  ai: "/ai",
  reports: "/reports",
  analytics: "/analytics",
  ci: "/ci",
  visit: "/visit",
  obt_dashboard: "/obt-dashboard",
};

// RBAC: maps a frontend path to the capability required to open it. Used by
// both the nav (AppLayout) and the route guard (RequireCapability). Paths not
// listed here (only "/" now) require no capability — any logged-in staff can
// open them. Kept in sync with the backend ROUTE_CAPABILITIES map.
// These gates are ENFORCED — an unlisted page is open to every logged-in role,
// so add the entry in the same change that adds the page.
//
// Gate a page on the capability its OWN API calls need. A page listed more
// loosely than its endpoints renders for a role that then 403s on every fetch;
// listed more tightly, the API stays reachable to roles the UI hides it from.
import { CAPABILITIES as CAP, ROLES, normalizeRole } from "../../shared/permissions.js";

export const PAGE_CAPABILITIES = {
  // Patient identity — reachable with lookup alone, because clicking a result in
  // /find navigates here. The clinical sections inside /dashboard are gated
  // separately on PATIENT_CHART within the page itself.
  "/dashboard": CAP.PATIENT_READ,
  "/patient": CAP.PATIENT_READ,
  // The clinical record. PATIENT_CHART, not PATIENT_READ — these are labs,
  // documents, outcomes and visit history, which a call team has no use for.
  "/history": CAP.PATIENT_CHART,
  "/outcomes": CAP.PATIENT_CHART,
  "/docs": CAP.PATIENT_CHART,
  // Patient conversation threads. PATIENT_CHART: clinical correspondence, not
  // identity. The API stays PATIENT_READ because the AppLayout unread badge
  // polls /api/messages for every logged-in role.
  "/messages": CAP.PATIENT_CHART,
  // Clinical documentation / visit workflow
  "/visit": CAP.CLINICAL_WRITE,
  "/quick": CAP.CLINICAL_WRITE,
  "/intake": CAP.CLINICAL_WRITE,
  "/history-clinical": CAP.CLINICAL_WRITE,
  "/exam": CAP.CLINICAL_WRITE,
  "/assess": CAP.CLINICAL_WRITE,
  "/mo": CAP.CLINICAL_WRITE,
  "/consultant": CAP.CLINICAL_WRITE,
  "/plan": CAP.CLINICAL_WRITE,
  "/fu-load": CAP.CLINICAL_WRITE,
  "/fu-review": CAP.CLINICAL_WRITE,
  "/fu-edit": CAP.CLINICAL_WRITE,
  "/fu-symptoms": CAP.CLINICAL_WRITE,
  "/fu-gen": CAP.CLINICAL_WRITE,
  // Companion — separate layout, but the same clinical capture surface. The
  // prefix also covers its /record/:id, /capture/:id, /multi-capture/:id children.
  "/companion": [CAP.CLINICAL_WRITE, CAP.FLOW_RECEPTION],
  // Vitals
  "/vitals": CAP.VITALS,
  // AI tools
  "/ai": CAP.AI_TOOLS,
  "/genie-chats": CAP.AI_TOOLS,
  "/app-patients": CAP.AI_TOOLS,
  // Lab
  "/lab-portal": CAP.LAB_PORTAL,
  "/lab-requests": CAP.LAB_REQUESTS,
  "/lab-inbox": CAP.LAB_REQUESTS,
  // Medication
  "/refills": CAP.REFILLS,
  "/pharmacy/stock": CAP.PHARMACY_STOCK_VIEW,
  "/pharmacy/needed": CAP.PHARMACY_STOCK_VIEW,
  "/pharmacy/vendors": CAP.PHARMACY_MASTER,
  "/pharmacy/medicines": CAP.PHARMACY_MASTER,
  "/pharmacy/departments": [CAP.PHARMACY_MASTER, CAP.PHARMACY_DEPT_MANAGE],
  "/pharmacy/settings": CAP.PHARMACY_MASTER,
  "/pharmacy/purchases": CAP.PHARMACY_PURCHASE,
  "/pharmacy/adjustments": CAP.PHARMACY_STOCK_ADJUST,
  "/pharmacy/expiry": [CAP.PHARMACY_STOCK_VIEW, CAP.PHARMACY_PURCHASE],
  "/pharmacy/billing": CAP.PHARMACY_BILL,
  "/pharmacy/prescriptions": CAP.PHARMACY_BILL,
  "/pharmacy/credit": [CAP.PHARMACY_CREDIT_REQUEST, CAP.PHARMACY_CREDIT_APPROVE],
  "/pharmacy/transfers": CAP.PHARMACY_DEPT_MANAGE,
  "/pharmacy/indents": [CAP.PHARMACY_INDENT, CAP.PHARMACY_DEPT_MANAGE],
  "/pharmacy/reports": CAP.PHARMACY_REPORTS,
  "/pharmacy/dashboard": CAP.PHARMACY_REPORTS,
  "/pharmacy/ledger": [CAP.PHARMACY_REPORTS, CAP.PHARMACY_CREDIT_APPROVE],
  "/pharmacy/accounts": [
    CAP.PHARMACY_BILL,
    CAP.PHARMACY_COLLECT,
    CAP.PHARMACY_CREDIT_APPROVE,
    CAP.PHARMACY_REPORTS,
  ],
  "/dose-change-requests": CAP.DOSE_REVIEWS,
  "/side-effects": CAP.SIDE_EFFECTS,
  // Reception / operations
  "/opd": CAP.RECEPTION_OPS,
  // Find and GHM are shared with the OBT call team (any-of). Deliberately NOT
  // done by giving `obt` RECEPTION_OPS, which would also open /opd and
  // /reception-inbox. /opd above stays reception-only.
  "/ghm": [CAP.RECEPTION_OPS, CAP.OBT_OPS],
  "/obt-dashboard": CAP.OBT_OPS,
  "/doctor-management": CAP.ADMIN,
  "/admin/blocklist": CAP.ADMIN,
  "/admin/test-catalog": CAP.ADMIN,
  "/admin/prescription-footer": CAP.ADMIN,
  // Settings — one section, tab per area. Each tab is listed so a deep link is
  // gated the same as the section itself.
  "/settings": [
    CAP.ADMIN,
    CAP.BILLING_MASTER,
    CAP.BILLING_SETTINGS,
    CAP.LAB_TEST_CATALOG,
    CAP.LAB_ANALYZER_CONFIG,
    CAP.RX_ORDER_SETTINGS,
  ],
  "/settings/flow": CAP.ADMIN,
  "/settings/slots": CAP.ADMIN,
  "/settings/prescription": CAP.ADMIN,
  "/settings/medicine-order": CAP.RX_ORDER_SETTINGS,
  "/settings/tests": [CAP.ADMIN, CAP.LAB_TEST_CATALOG],
  "/settings/lab-labels": [CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG],
  "/settings/lab-analyzers": [CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG],
  "/settings/lab-analyzer-codes": [CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG],
  "/settings/schemes": CAP.BILLING_MASTER,
  "/settings/services": CAP.BILLING_MASTER,
  "/settings/category-rates": CAP.BILLING_MASTER,
  "/settings/price-list": CAP.BILLING_MASTER,
  "/settings/consultant-fees": CAP.BILLING_MASTER,
  "/settings/discounts": CAP.BILLING_MASTER,
  "/settings/app-offers": CAP.APP_OFFERS_MANAGE,
  "/settings/membership-plans": CAP.BILLING_MASTER,
  "/desk-requests": [
    CAP.BILLING_MASTER,
    CAP.GINIFLOW_TEST_CANCEL_DECIDE,
    CAP.BOOKING_APPROVE,
    CAP.LAB_REPORT_RELEASE_DECIDE,
  ],
  "/settings/desk-requests": CAP.BILLING_MASTER,
  "/settings/test-cancellations": CAP.GINIFLOW_TEST_CANCEL_DECIDE,
  "/settings/bulk-import": CAP.BILLING_MASTER,
  "/settings/billing": CAP.BILLING_SETTINGS,
  "/medicine-collection": CAP.MED_COLLECTION,
  "/reception-inbox": CAP.RECEPTION_OPS,
  // Appointment search + Quick Book (it POSTs /api/appointments — not read-only).
  // Shared with OBT so they can rebook a patient who reschedules on the call.
  "/find": [CAP.RECEPTION_OPS, CAP.OBT_OPS],
  // Analytics
  "/reports": CAP.ANALYTICS,
  "/analytics": CAP.ANALYTICS,
  "/ci": CAP.ANALYTICS,
  // Patient Flow Management
  "/flow/my-patients": CAP.FLOW_MY_PATIENTS,
  "/flow/consultants": CAP.FLOW_CONSULTANTS,
  // Gini Flow. Its own capability, not FLOW_*, so the two boards can be granted
  // independently while both run. See docs/gini-flow/00-OVERVIEW.md §2.4.
  // The launcher shows only the stations a role can open, so viewing the board
  // is enough to reach it.
  "/giniflow/stations": CAP.GINIFLOW_VIEW,
  // Its own key, not GINIFLOW_VIEW: desk-only roles (nurse, pharmacy, rx) need
  // VIEW to reach `/api/giniflow*` for their station and still must not open
  // the floor board.
  "/giniflow/manager": CAP.GINIFLOW_BOARD,
  "/giniflow/reports": CAP.GINIFLOW_REPORTS,
  "/giniflow/tokens": CAP.GINIFLOW_TOKEN_ASSIGN,
  // The pre-OPD triage board writes the clinical category, so it is narrower
  // than the read-only board above: coordinator and admin.
  "/giniflow/triage": CAP.GINIFLOW_TRIAGE,
  "/giniflow/station/vitals": CAP.GINIFLOW_STATION_VITALS,
  "/giniflow/station/reception": CAP.GINIFLOW_STATION_RECEPTION,
  "/giniflow/station/lab": CAP.GINIFLOW_STATION_LAB,
  "/giniflow/station/lab/collection": CAP.GINIFLOW_STATION_LAB_COLLECT,
  "/giniflow/station/lab/processing": CAP.GINIFLOW_STATION_LAB_PROCESS,
  "/giniflow/station/machine": CAP.GINIFLOW_STATION_MACHINE,
  "/giniflow/station/echo": CAP.GINIFLOW_STATION_ECHO,
  "/giniflow/station/xray": CAP.GINIFLOW_STATION_XRAY,
  "/giniflow/station/mo": CAP.GINIFLOW_STATION_MO,
  // capForPath prefix-matches, so this key also covers /giniflow/station/doctor/<visitId>.
  "/giniflow/station/doctor": CAP.GINIFLOW_STATION_DOCTOR,
  "/giniflow/station/rx": CAP.GINIFLOW_STATION_RX,
  "/giniflow/station/pharmacy": CAP.GINIFLOW_STATION_PHARMACY,
  "/giniflow/station/referrals": CAP.GINIFLOW_REFERRALS,
  "/giniflow/station/billing": CAP.BILLING_DESK,
  "/billing/reports": CAP.BILLING_REPORTS,
  "/billing/dashboard": CAP.BILLING_REPORTS,
  "/billing/staff": CAP.BILLING_REPORTS,
  "/billing/shift-slip": CAP.BILLING_DESK,
  "/reports/monthly": CAP.OPD_SUMMARY,
  "/reports/opd-dashboard": CAP.OPD_SUMMARY,
  "/billing/cghs-register": CAP.BILLING_CLAIMS,
  "/billing/dues": CAP.BILLING_DUES,
  "/billing/memberships": CAP.BILLING_DESK,
  "/billing/audit": CAP.BILLING_AUDIT,
  "/crm/home": CAP.CRM_ACCESS,
  "/crm/doctor/:doctorId": CAP.CRM_ACCESS,
  "/crm/doctor/:doctorId/edit": CAP.CRM_ACCESS,
  "/crm/doctors/new": CAP.CRM_ACCESS,
  "/crm/visit/:doctorId": CAP.CRM_ACCESS,
  "/crm/referral/:doctorId": CAP.CRM_ACCESS,
  "/crm/import": CAP.CRM_IMPORT,
  "/crm/visits/import": CAP.CRM_ACCESS,
  "/crm/progress": CAP.CRM_ACCESS,
  "/flow/admin": CAP.ADMIN,
  "/care-followups": CAP.CARE_FOLLOWUPS,
};

export const ROLE_NAV_ALLOWLIST = {
  [ROLES.OBT]: ["/obt-dashboard", "/ghm", "/find", "/giniflow/stations"],
  [ROLES.CARE_COORDINATOR]: [
    "/care-followups",
    "/find",
    "/giniflow/stations",
    "/giniflow/triage",
    "/giniflow/manager",
    "/giniflow/station/doctor",
    "/giniflow/station/referrals",
  ],
  // The prescription explainer holds GINIFLOW_VIEW only because `/api/giniflow*` is
  // prefix-gated on it, so a plain capability nav would also offer them the
  // manager board. The allowlist keeps the nav to the launcher, which shows
  // them the one station they can open.
  [ROLES.RX]: ["/giniflow/stations"],
  [ROLES.RX_MO]: ["/", "/dashboard", "/visit", "/giniflow/stations", "/settings"],
  // Echo and X-Ray Station: same reasoning as RX above, plus they hold
  // PATIENT_READ/LAB_PORTAL for their own station's use (looking a patient
  // up, viewing a report) — a plain capability nav would still offer them
  // Home, Patient and Lab Portal as their own pages. The allowlist keeps
  // them to the launcher, which (46-XRAY-STATION-PLAN.md) already shows only
  // their one station tile.
  [ROLES.ECHO_TECH]: ["/giniflow/stations"],
  [ROLES.XRAY_TECH]: ["/giniflow/stations"],
  // The growth team hold CRM_ACCESS and nothing else, so a capability-driven
  // nav would already be short — but it would still offer them the import
  // wizard beside their home. A rep needs one door.
  [ROLES.GROWTH_EXECUTIVE]: ["/crm/home", "/crm/progress"],
  [ROLES.GROWTH_MANAGER]: ["/crm/home", "/crm/progress"],
  [ROLES.HEAD_OF_GROWTH]: ["/crm/home", "/crm/progress", "/crm/import"],
  [ROLES.AUDITOR]: ["/billing/audit"],
};

const STATION_ROLE_HIDDEN_NAV = [
  "/find",
  "/dashboard",
  "/quick",
  "/mo",
  "/consultant",
  "/plan",
  "/docs",
  "/refills",
  "/dose-change-requests",
  "/lab-requests",
  "/side-effects",
  "/reception-inbox",
  "/history",
  "/outcomes",
  "/ai",
  "/genie-chats",
  "/app-patients",
  "/reports",
  "/analytics",
  "/ci",
  "/ghm",
  "/giniflow/manager",
  "/giniflow/reports",
];

const PHARMACY_HIDDEN_NAV = ["/patient", "/refills", "/dose-change-requests", "/giniflow/stations"];

export const ROLE_NAV_HIDDEN = {
  [ROLES.CONSULTANT]: STATION_ROLE_HIDDEN_NAV,
  [ROLES.MO]: STATION_ROLE_HIDDEN_NAV,
  [ROLES.PHARMACY]: PHARMACY_HIDDEN_NAV,
  [ROLES.PHARMACY_ADMIN]: PHARMACY_HIDDEN_NAV,
  [ROLES.CARE_COORDINATOR]: ["/ghm"],
  [ROLES.RX_MO]: [
    "/find",
    "/mo",
    "/consultant",
    "/ghm",
    "/opd",
    "/companion",
    "/lab-requests",
    "/lab-inbox",
    "/reception-inbox",
    "/messages",
    "/app-patients",
    "/genie-chats",
  ],
};

export const ROLE_HOME = {
  [ROLES.CONSULTANT]: "/giniflow/station/doctor",
  [ROLES.MO]: "/giniflow/station/mo",
  [ROLES.OBT]: "/obt-dashboard",
  [ROLES.CARE_COORDINATOR]: "/care-followups",
  [ROLES.RX]: "/giniflow/station/rx",
  [ROLES.PHARMACY]: "/giniflow/station/pharmacy",
  [ROLES.PHARMACY_ADMIN]: "/pharmacy/dashboard",
  [ROLES.ECHO_TECH]: "/giniflow/station/echo",
  [ROLES.XRAY_TECH]: "/giniflow/station/xray",
  [ROLES.GROWTH_EXECUTIVE]: "/crm/home",
  [ROLES.GROWTH_MANAGER]: "/crm/home",
  [ROLES.HEAD_OF_GROWTH]: "/crm/home",
  [ROLES.AUDITOR]: "/billing/audit",
};

export function navAllowlistForRole(role) {
  return ROLE_NAV_ALLOWLIST[normalizeRole(role)] || null;
}

export function navHiddenForRole(role) {
  return ROLE_NAV_HIDDEN[normalizeRole(role)] || [];
}

export function navOffersPath(role, path) {
  const allowlist = navAllowlistForRole(role);
  return (!allowlist || allowlist.includes(path)) && !navHiddenForRole(role).includes(path);
}

export function isPathHiddenForRole(role, pathname) {
  return navHiddenForRole(role).some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export function homeForRole(role) {
  return ROLE_HOME[normalizeRole(role)] || null;
}
