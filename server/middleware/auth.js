import jwt from "jsonwebtoken";
import pool from "../config/db.js";
import { routePath } from "../utils/routePath.js";
import {
  CAPABILITIES as CAP,
  PATIENT_RECORDS_CAPABILITIES,
  hasAnyCapability,
  canViewAnalytics,
} from "../../shared/permissions.js";

function getJwtSecret() {
  if (!process.env.JWT_SECRET) {
    throw new Error(
      "JWT_SECRET is not set — a random per-process secret would silently invalidate every session on restart",
    );
  }
  return process.env.JWT_SECRET;
}

export const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers["authorization"] || req.headers["Authorization"];
  const bearerMatch = typeof authHeader === "string" && /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const token =
    req.headers["x-auth-token"] ||
    (bearerMatch && bearerMatch[1]) ||
    (typeof req.query?.token === "string" ? req.query.token : null);
  if (!token) return next();
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    const session = await pool.query(
      "SELECT 1 FROM auth_sessions WHERE token=$1 AND expires_at > NOW()",
      [decoded.jti],
    );
    if (session.rows.length === 0) return next();

    if (decoded.kind === "patient") {
      req.patient = {
        id: decoded.patient_id, // integer (hospital) or uuid string (app)
        db: decoded.db || "hospital", // 'hospital' | 'app' — legacy tokens default
        phone: decoded.phone,
        name: decoded.name,
        jti: decoded.jti,
      };
    } else {
      req.doctor = decoded;
    }
  } catch {
    // invalid or expired token — leave req.{doctor,patient} unset
  }
  next();
};

const PUBLIC_PATHS = [
  "/api/health",
  "/api/doctors",
  "/api/auth/login",
  "/api/auth/refresh",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/convert-heic",
  // Patient auth — all of these are pre-auth by design.
  "/api/patient/auth/check",
  "/api/patient/auth/send-otp",
  "/api/patient/auth/verify-otp",
  "/api/patient/auth/set-password",
  "/api/patient/auth/login",
  "/api/patient/auth/refresh",
];

const PUBLIC_PREFIXES = ["/api/lab-bridge/"];

const APP_PATTERNS = [
  /^\/api\/patients\/[^/]+\/care-team$/,
  /^\/api\/patients\/[^/]+\/conversations\/[^/]+\/chat-attachment$/,
  /^\/api\/patients\/[^/]+\/chat-attachments\/sign-url$/,
  /^\/api\/patients\/[^/]+\/appointments\/[^/]+\/pre-visit-symptoms$/,
];

const appLoginRequired = () => process.env.PATIENT_APP_LOGIN_REQUIRED === "1";

const PUBLIC_PATTERNS = [
  // Patient flow tracking page — read-only, by opaque visit token, no login.
  // Plus the file-gated verify/assessment posts on the same public page.
  /^\/api\/flow\/track\/[^/]+$/,
  // Lab report share link (WhatsApp) — the opaque 32-byte token is the only
  // credential. services/patientApp/reportLinks.js keeps the payload minimal.
  /^\/api\/public\/report\/[A-Za-z0-9_-]{43}(\/file)?$/,
  // Same page, the Gini Flow module's own journeys.
  /^\/api\/giniflow\/track\/[^/]+$/,
  /^\/api\/flow\/track\/[^/]+\/(verify|assessment)$/,
];

const DOCTOR_ONLY_PREFIXES = [
  "/api/privacy",
  "/api/visit-notes",
  "/api/lab-catalog",
  "/api/lab-labels",
  "/api/lab-report-layout",
  "/api/lab-analyzers",
  "/api/lab-analyzer-review",
  "/api/app-offers",
  "/api/app-lab-packages",
  "/api/app-notifications",
  "/api/app-service-options",
  "/api/pharmacy",
  "/api/active-visits",
  "/api/consultations",
  "/api/clinical",
  "/api/extract",
  "/api/sync",
  "/api/opd",
  "/api/dashboard",
  "/api/analytics",
  "/api/alerts",
  "/api/reasoning",
  "/api/dose-change-requests",
  "/api/refills",
  "/api/flow",
  "/api/billing",
  "/api/patient-history",
  "/api/lab-reports",
  "/api/approvals",
];

const ROUTE_CAPABILITIES = [
  ["/api/billing", CAP.BILLING_DESK],
  ["/api/billing/master", CAP.BILLING_MASTER],
  ["/api/billing/import", CAP.BILLING_MASTER],
  ["/api/billing/settings", CAP.BILLING_SETTINGS],
  ["/api/billing/claims", CAP.BILLING_CLAIMS],
  ["/api/billing/reports", CAP.BILLING_REPORTS],
  ["/api/billing/dues-register", CAP.BILLING_DUES],
  ["/api/billing/audit", CAP.BILLING_AUDIT],
  ["/api/billing/patient-sheet", CAP.BILLING_REPORTS],
  ["/api/patient-history", PATIENT_RECORDS_CAPABILITIES],
  ["/api/lab-reports", CAP.LAB_REPORTS],
  ["/api/privacy", CAP.PRIVACY_MANAGE],
  ["/api/app-offers", CAP.APP_OFFERS_MANAGE],
  ["/api/app-lab-packages", CAP.APP_OFFERS_MANAGE],
  ["/api/app-notifications", CAP.APP_NOTIFICATIONS_MANAGE],
  ["/api/app-service-options", CAP.APP_OFFERS_MANAGE],
  [
    "/api/approvals",
    [
      CAP.BILLING_MASTER,
      CAP.GINIFLOW_TEST_CANCEL_DECIDE,
      CAP.LAB_REPORT_RELEASE_DECIDE,
      CAP.APP_DATE_VISIT_DECIDE,
      CAP.APP_DATE_LAB_DECIDE,
    ],
  ],
  ["/api/date-requests", [CAP.APP_DATE_VISIT_DECIDE, CAP.APP_DATE_LAB_DECIDE]],
  // App service requests are booked on /ghm, so the /ghm visit deciders own them.
  ["/api/service-requests", [CAP.APP_DATE_VISIT_DECIDE, CAP.APP_DATE_LAB_DECIDE]],
  // App lab orders are answered in the lab room, where approving books home visits.
  ["/api/lab-app-requests", [CAP.APP_DATE_LAB_DECIDE, CAP.APP_DATE_VISIT_DECIDE]],
  ["/api/home-stats", null],
  ["/api/reports", CAP.ANALYTICS],
  ["/api/reports/opd", CAP.OPD_SUMMARY],
  ["/api/analytics", CAP.ANALYTICS],
  ["/api/dashboard", CAP.ANALYTICS],
  ["/api/stats", CAP.ANALYTICS],
  ["/api/consultations", CAP.CLINICAL_WRITE],
  ["/api/clinical", CAP.CLINICAL_WRITE],
  ["/api/reasoning", CAP.CLINICAL_WRITE],
  ["/api/post-visit-summary", CAP.CLINICAL_WRITE],
  ["/api/visit", CAP.CLINICAL_WRITE],
  ["/api/visit-notes", CAP.PATIENT_CHART],
  ["/api/active-visit", CAP.CLINICAL_WRITE],
  ["/api/active-visits", CAP.CLINICAL_WRITE],
  ["/api/alerts", CAP.CLINICAL_WRITE],
  ["/api/patient-alerts", CAP.CLINICAL_WRITE],
  ["/api/patient-blocks", CAP.ADMIN],
  ["/api/pasted-visits", CAP.ADMIN],
  ["/api/patient-app-unlinks", CAP.ADMIN],
  ["/api/patient-block-status", CAP.PATIENT_READ],
  ["/api/rx-feedback", CAP.CLINICAL_WRITE],
  ["/api/ai", CAP.AI_TOOLS],
  ["/api/ai/complete", [CAP.AI_TOOLS, CAP.FLOW_RECEPTION, CAP.OBT_OPS]],
  ["/api/genie-chats", CAP.AI_TOOLS],
  ["/api/genie-patients", CAP.AI_TOOLS],
  ["/api/app-patients", CAP.AI_TOOLS],
  ["/api/refill-requests", CAP.REFILLS],
  ["/api/dose-change-requests", CAP.DOSE_REVIEWS],
  ["/api/lab-requests", CAP.LAB_REQUESTS],
  ["/api/side-effects", CAP.SIDE_EFFECTS],
  ["/api/opd", CAP.RECEPTION_OPS],
  ["/api/opd/appointments", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/appointments", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/appointment-slots", CAP.RECEPTION_OPS],
  ["/api/appointment-changes", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/ghm-appointments", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/ghm-patient-record", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/walkins", CAP.RECEPTION_OPS],
  ["/api/cancellations", CAP.RECEPTION_OPS],
  ["/api/station-tracking", CAP.RECEPTION_OPS],
  // Call logging on the GHM sheet — the part of it OBT actually works.
  ["/api/cc-calling", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/call-attempts", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/call-sessions", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/clinic-holidays", CAP.RECEPTION_OPS],
  ["/api/obt-status", CAP.OBT_OPS],
  ["/api/care-followups", CAP.CARE_FOLLOWUPS],
  ["/api/lab-catalog", [CAP.ADMIN, CAP.LAB_TEST_CATALOG]],
  ["/api/lab-labels", [CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG]],
  ["/api/lab-report-layout", [CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG]],
  ["/api/lab-analyzers", [CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG]],
  ["/api/lab-analyzer-review", CAP.LAB_ANALYZER_REVIEW],
  ["/api/obt-assignments", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/ghm-live", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  // Gini Flow. The board is read-only, so one capability covers every route
  // here; the SLA write is separately gated with requireCapability on the route.
  // Station routes carry their own per-station capability on the route itself;
  // the prefix keeps them doctor-only and out of reach of a patient token.
  // The triage board writes the clinical category and the day's assignments, so
  // it is narrower than the read-only board prefix below it. Listed FIRST —
  // these prefixes match in order, and /api/giniflow would otherwise swallow it.
  ["/api/giniflow/triage", CAP.GINIFLOW_TRIAGE],
  ["/api/giniflow/follow-up-load", [CAP.GINIFLOW_VIEW, CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  [
    "/api/giniflow/home-collection-load",
    [
      CAP.GINIFLOW_STATION_LAB_COLLECT,
      CAP.RECEPTION_OPS,
      CAP.OBT_OPS,
      CAP.APP_DATE_LAB_DECIDE,
      CAP.APP_DATE_VISIT_DECIDE,
    ],
  ],
  ["/api/giniflow/stations", CAP.GINIFLOW_VIEW],
  ["/api/giniflow", CAP.GINIFLOW_VIEW],
  ["/api/obt-dashboard", CAP.OBT_OPS],
  ["/api/diabetes-champions", CAP.RECEPTION_OPS],
  // The registration doctor picker. Listed before /api/crm so the growth CRM's
  // own capability does not swallow it: front-desk staff answer "who referred
  // you?" without being CRM users, so this rides on the same capability as the
  // registration form it sits in.
  ["/api/crm/registration", CAP.PATIENT_READ],
  ["/api/crm/import", CAP.CRM_IMPORT],
  ["/api/crm/assignments", CAP.CRM_IMPORT],
  ["/api/crm", CAP.CRM_ACCESS],
  ["/api/patients", CAP.PATIENT_READ],
  ["/api/patients/directory-export", CAP.ADMIN],
  ["/api/documents", [CAP.PATIENT_CHART, CAP.OBT_OPS]],
  ["/api/registration-documents", CAP.PATIENT_CHART],
  ["/api/outcomes", CAP.PATIENT_CHART],
  ["/api/conversations", CAP.PATIENT_READ],
  ["/api/messages", CAP.PATIENT_READ],
  ["/api/companion", CAP.PATIENT_READ],
  ["/api/patient", CAP.PATIENT_READ],
  ["/api/push-tokens", CAP.PATIENT_READ],
  ["/api/extract", CAP.CLINICAL_WRITE],
  ["/api/sync", CAP.ADMIN],
  // Pharmacy counter worklist (docs/medicines-management/).
  ["/api/pharmacy", CAP.MED_COLLECTION],
  ["/api/pharmacy/stock", CAP.PHARMACY_STOCK_VIEW],
  ["/api/pharmacy/vendors", [CAP.PHARMACY_MASTER, CAP.PHARMACY_PURCHASE]],
  [
    "/api/pharmacy/medicines",
    [CAP.PHARMACY_MASTER, CAP.PHARMACY_PURCHASE, CAP.PHARMACY_BILL, CAP.PHARMACY_INDENT],
  ],
  ["/api/pharmacy/locations", [CAP.PHARMACY_MASTER, CAP.PHARMACY_DEPT_MANAGE, CAP.PHARMACY_INDENT]],
  ["/api/pharmacy/settings", CAP.PHARMACY_MASTER],
  ["/api/pharmacy/purchases", [CAP.PHARMACY_PURCHASE, CAP.PHARMACY_RECEIVE]],
  ["/api/pharmacy/vendor-returns", CAP.PHARMACY_PURCHASE],
  ["/api/pharmacy/adjustments", CAP.PHARMACY_STOCK_ADJUST],
  [
    "/api/pharmacy/batches",
    [CAP.PHARMACY_STOCK_VIEW, CAP.PHARMACY_BILL, CAP.PHARMACY_INDENT, CAP.PHARMACY_DEPT_MANAGE],
  ],
  ["/api/pharmacy/expiry", [CAP.PHARMACY_STOCK_VIEW, CAP.PHARMACY_PURCHASE]],
  ["/api/pharmacy/bills", CAP.PHARMACY_BILL],
  ["/api/pharmacy/prescriptions", CAP.PHARMACY_BILL],
  ["/api/pharmacy/credit", [CAP.PHARMACY_CREDIT_REQUEST, CAP.PHARMACY_CREDIT_APPROVE]],
  [
    "/api/pharmacy/live",
    [CAP.PHARMACY_BILL, CAP.PHARMACY_CREDIT_REQUEST, CAP.PHARMACY_CREDIT_APPROVE],
  ],
  ["/api/pharmacy/transfers", CAP.PHARMACY_DEPT_MANAGE],
  ["/api/pharmacy/indents", [CAP.PHARMACY_INDENT, CAP.PHARMACY_DEPT_MANAGE]],
  ["/api/pharmacy/collect", CAP.PHARMACY_COLLECT],
  ["/api/pharmacy/reports", CAP.PHARMACY_REPORTS],
  [
    "/api/pharmacy/accounts",
    [CAP.PHARMACY_BILL, CAP.PHARMACY_COLLECT, CAP.PHARMACY_CREDIT_APPROVE, CAP.PHARMACY_REPORTS],
  ],
  ["/api/doctors", CAP.RECEPTION_OPS],
  // Slot availability — drives the time-slot picker on both /find and /ghm.
  ["/api/availability", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/slot-catalog", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  ["/api/booking-approvals", [CAP.RECEPTION_OPS, CAP.OBT_OPS]],
  // App-install funnel, tracked per registering coordinator (registered_by_cc).
  ["/api/app-installs", CAP.RECEPTION_OPS],
  [
    "/api/flow",
    [
      CAP.FLOW_RECEPTION,
      CAP.FLOW_COORDINATOR,
      CAP.FLOW_FLOOR_VIEW,
      CAP.FLOW_STATION,
      CAP.FLOW_PHARMACY,
    ],
  ],
  ["/api/flow/checkin", CAP.FLOW_RECEPTION],
  // Today's booking list behind the check-in screen. Its own row (not the
  // any-of base) so station/pharmacy roles can't read the day's bookings.
  ["/api/flow/appointments", CAP.FLOW_RECEPTION],
  ["/api/flow/from-appointment", CAP.FLOW_RECEPTION],
  ["/api/flow/by-appointments", CAP.FLOW_RECEPTION],
  ["/api/flow/patient-appointment", CAP.FLOW_RECEPTION],
  ["/api/flow/queue", [CAP.FLOW_STATION, CAP.FLOW_PHARMACY, CAP.FLOW_COORDINATOR]],
  ["/api/flow/demo", CAP.ADMIN],
  // One-off backfill/repair endpoints. Was a PUBLIC_PREFIX (unauthenticated).
  ["/api/admin", CAP.ADMIN],
  ["/api/settings/rx-order", CAP.RX_ORDER_SETTINGS],
];

export const capabilityForPath = (path) => {
  let best = null;
  let bestLen = -1;
  for (const [prefix, cap] of ROUTE_CAPABILITIES) {
    if (path === prefix || path.startsWith(prefix + "/")) {
      if (prefix.length > bestLen) {
        best = cap;
        bestLen = prefix.length;
      }
    }
  }
  return best;
};

// Accept either a doctor or patient session for any protected route, unless
// the path falls under DOCTOR_ONLY_PREFIXES. Doctor sessions are additionally
// gated by the ROUTE_CAPABILITIES map (role-based access control).
export const requireAuth = (req, res, next) => {
  const path = routePath(req);
  if (!path.startsWith("/api/") || PUBLIC_PATHS.includes(path)) return next();
  if (PUBLIC_PREFIXES.some((p) => path.startsWith(p))) return next();
  if (PUBLIC_PATTERNS.some((r) => r.test(path))) return next();
  if (!appLoginRequired() && APP_PATTERNS.some((r) => r.test(path))) return next();

  const isDoctorOnly = DOCTOR_ONLY_PREFIXES.some((p) => path.startsWith(p));
  if (isDoctorOnly && !req.doctor) {
    return res.status(403).json({ error: "Doctor account required" });
  }

  if (!req.doctor && !req.patient) {
    return res.status(401).json({ error: "Authentication required" });
  }

  // Role-based capability check — applies only to doctor sessions.
  if (req.doctor) {
    const requiredCap = capabilityForPath(path);
    if (requiredCap && !hasAnyCapability(req.doctor, requiredCap)) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    // Narrower than the capability above: the Population analytics surface is
    // restricted to one named admin (see canViewAnalytics). /api/reports,
    // /api/dashboard and /api/stats keep the plain CAP.ANALYTICS gate.
    if (
      (path === "/api/analytics" || path.startsWith("/api/analytics/")) &&
      !canViewAnalytics(req.doctor)
    ) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
  }

  return next();
};

// Per-route guard for endpoints that must NOT accept a patient JWT
// (clinical workflows, doctor admin, sync). Use as middleware on a router:
//   router.post("/active-visits", requireDoctor, handler)
export const requireDoctor = (req, res, next) => {
  if (!req.doctor) return res.status(403).json({ error: "Doctor account required" });
  next();
};

// Per-route capability guard, for endpoints the prefix map can't cover (e.g.
// a path that's in PUBLIC_PATHS for one method but privileged for another, like
// POST /api/doctors). Use as middleware on a router:
//   router.post("/doctors", requireCapability(CAPABILITIES.ADMIN), handler)
// Accepts an array for an any-of gate, matching ROUTE_CAPABILITIES.
export const requireCapability = (capability) => (req, res, next) => {
  if (!req.doctor) return res.status(403).json({ error: "Doctor account required" });
  if (!hasAnyCapability(req.doctor, capability)) {
    return res.status(403).json({ error: "Insufficient permissions" });
  }
  next();
};
