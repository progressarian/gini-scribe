import { useEffect, useRef } from "react";
import {
  ArrowLeftRight,
  PackageX,
  BookOpen,
  Building2,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Factory,
  FileBarChart,
  Hourglass,
  LayoutDashboard,
  Package,
  PackageCheck,
  PackagePlus,
  Pill,
  ReceiptText,
  Repeat,
  Settings,
  SlidersHorizontal,
  Stethoscope,
  Store,
  TrendingUp,
  Warehouse,
  TriangleAlert,
} from "lucide-react";
import { Outlet, NavLink, useNavigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import api from "../services/api";
import { makeNavClick } from "../lib/navClick";
import useAuthStore from "../stores/authStore";
import usePatientStore from "../stores/patientStore";
import useVisitStore from "../stores/visitStore";
import useUiStore, { toast } from "../stores/uiStore";
import useMessagingStore from "../stores/messagingStore";
import { useApprovalsWaiting } from "../queries/hooks/useApprovals";
import { usePurchasesToApprove } from "../queries/hooks/usePharmacyPurchases";
import PageErrorBoundary from "./PageErrorBoundary";
import NavMenu from "./NavMenu";
import {
  PAGE_CAPABILITIES,
  navAllowlistForRole,
  navOffersPath,
  navHiddenForRole,
  homeForRole,
} from "../config/routes";
import { CAPABILITIES, hasAnyCapability, canViewAnalytics, ROLES } from "../../shared/permissions";
import NotificationBell from "./NotificationBell";
import { hydrateCategories } from "../../shared/patientCategories.js";

import "../styles/App.css";

// Each item's `cap` is the capability required to see it (from the shared
// PAGE_CAPABILITIES map; paths without one are always visible). The `show`
// predicates carry only CONTEXTUAL gating (active visit, loaded patient,
// follow-up vs new). Role gating flows entirely through `cap` + the matrix in
// shared/permissions.js, and is ENFORCED. Note this only hides the tab —
// RequireCapability is what actually blocks the route.
const C = PAGE_CAPABILITIES;

const isLabDesk = (role) => role === ROLES.LAB || role === ROLES.TECH;
const isPharmacyDesk = (role) => role === ROLES.PHARMACY || role === ROLES.PHARMACY_ADMIN;

const NAV_GROUP_ICONS = { pharmacy: Pill };

const DESK_GROUPS = {
  reports: { label: "Reports", icon: FileBarChart },
  inventory: { label: "Inventory", icon: Warehouse },
  setup: { label: "Setup", icon: SlidersHorizontal },
};

const NAV_GROUPS = {
  pharmacy: "Pharmacy",
  inbox: "💬 Inbox",
  flow: "🧭 Gini Flow",
  billing: "💰 Billing",
  reports: "📊 Reports",
  ghm: "📞 GHM",
  crm: "🤝 CRM",
  admin: "⚙️ Admin",
};

const NAV_ITEMS = [
  { path: "/", label: "🏠 Home", show: (s) => !homeForRole(s.role) },
  { path: "/find", label: "🔍 Find", cap: C["/find"], show: () => true },
  { path: "/opd", label: "🏥 OPD", cap: C["/opd"], show: () => true },
  { path: "/dashboard", label: "📋 Patient", cap: C["/dashboard"], show: (s) => s.hasPatient },
  { path: "/visit", label: "👁 Visit", cap: C["/visit"], show: (s) => s.hasPatient },
  { path: "/patient", label: "👤", cap: C["/patient"], show: (s) => !s.visitActive },
  // Follow-up visit workflow
  {
    path: "/fu-load",
    label: "📤 Load",
    cap: C["/fu-load"],
    show: (s) => s.visitActive && s.isFollowUp,
  },
  {
    path: "/fu-review",
    label: "📊 Review",
    cap: C["/fu-review"],
    show: (s) => s.visitActive && s.isFollowUp,
  },
  {
    path: "/fu-edit",
    label: "📋 Edit Plan",
    cap: C["/fu-edit"],
    show: (s) => s.visitActive && s.isFollowUp,
  },
  {
    path: "/fu-symptoms",
    label: "🗣️ Symptoms",
    cap: C["/fu-symptoms"],
    show: (s) => s.visitActive && s.isFollowUp,
  },
  {
    path: "/fu-gen",
    label: "🤖 Create Plan",
    cap: C["/fu-gen"],
    show: (s) => s.visitActive && s.isFollowUp,
  },
  // New patient visit workflow
  {
    path: "/intake",
    label: "📝 Intake",
    cap: C["/intake"],
    show: (s) => s.visitActive && !s.isFollowUp,
  },
  {
    path: "/history-clinical",
    label: "📜 History",
    cap: C["/history-clinical"],
    show: (s) => s.visitActive && !s.isFollowUp,
  },
  { path: "/exam", label: "🔍 Exam", cap: C["/exam"], show: (s) => s.visitActive && !s.isFollowUp },
  {
    path: "/assess",
    label: "🧪 Assess",
    cap: C["/assess"],
    show: (s) => s.visitActive && !s.isFollowUp,
  },
  // Documentation
  { path: "/docs", label: "📎 Docs", cap: C["/docs"], show: (s) => s.hasPatient },
  { path: "/lab-portal", label: "🔬 Upload", cap: C["/lab-portal"], show: () => true },
  {
    path: "/refills",
    group: "pharmacy",
    label: "Refills",
    icon: Repeat,
    cap: C["/refills"],
    show: () => true,
  },
  {
    path: "/pharmacy/dashboard",
    group: "pharmacy",
    label: "Pharmacy Today",
    icon: LayoutDashboard,
    cap: C["/pharmacy/dashboard"],
    show: () => true,
  },
  {
    path: "/pharmacy/reports/top-items",
    deskGroup: "reports",
    group: "pharmacy",
    label: "Top Selling Items",
    icon: TrendingUp,
    cap: C["/pharmacy/reports"],
    show: () => true,
  },
  {
    path: "/pharmacy/ledger",
    deskGroup: "reports",
    group: "pharmacy",
    label: "Patient Ledger",
    icon: BookOpen,
    cap: C["/pharmacy/ledger"],
    show: () => true,
  },
  {
    path: "/pharmacy/reports",
    deskGroup: "reports",
    group: "pharmacy",
    label: "Pharmacy Reports",
    icon: FileBarChart,
    cap: C["/pharmacy/reports"],
    match: (pathname) => pathname === "/pharmacy/reports",
    show: () => true,
  },
  {
    path: "/pharmacy/prescriptions",
    group: "pharmacy",
    label: "Prescriptions",
    icon: ClipboardList,
    cap: C["/pharmacy/prescriptions"],
    show: () => true,
  },
  {
    path: "/pharmacy/billing",
    group: "pharmacy",
    label: "Pharmacy Bills",
    icon: ReceiptText,
    cap: C["/pharmacy/billing"],
    show: () => true,
  },
  {
    path: "/pharmacy/credit",
    group: "pharmacy",
    label: "Pharmacy Credit",
    icon: CreditCard,
    cap: C["/pharmacy/credit"],
    show: () => true,
  },
  {
    path: "/pharmacy/stock",
    deskGroup: "inventory",
    group: "pharmacy",
    label: "Stock",
    icon: Package,
    cap: C["/pharmacy/stock"],
    show: () => true,
  },
  {
    path: "/pharmacy/needed",
    deskGroup: "inventory",
    group: "pharmacy",
    label: "Needed in Stock",
    icon: PackageX,
    cap: C["/pharmacy/needed"],
    show: () => true,
  },
  {
    path: "/pharmacy/purchases",
    deskGroup: "inventory",
    group: "pharmacy",
    label: "Goods Receipts",
    icon: PackagePlus,
    cap: C["/pharmacy/purchases"],
    show: (s) => hasAnyCapability(s.role, CAPABILITIES.PHARMACY_PURCHASE),
    count: (s) => s.receiptsToApprove,
    countLabel: (n) => `${n} waiting for approval`,
  },
  {
    path: "/pharmacy/purchases",
    group: "pharmacy",
    label: "Goods Receive",
    icon: PackagePlus,
    cap: C["/pharmacy/purchases"],
    show: (s) => !hasAnyCapability(s.role, CAPABILITIES.PHARMACY_PURCHASE),
  },
  {
    path: "/pharmacy/expiry",
    deskGroup: "inventory",
    group: "pharmacy",
    label: "Expiry",
    icon: Hourglass,
    cap: C["/pharmacy/expiry"],
    show: () => true,
  },
  {
    path: "/pharmacy/transfers",
    deskGroup: "inventory",
    group: "pharmacy",
    label: "Stock Transfers",
    icon: ArrowLeftRight,
    cap: C["/pharmacy/transfers"],
    show: () => true,
  },
  {
    path: "/pharmacy/indents",
    deskGroup: "inventory",
    group: "pharmacy",
    label: "Department Indents",
    icon: Stethoscope,
    cap: C["/pharmacy/indents"],
    show: () => true,
  },
  {
    path: "/pharmacy/vendors",
    deskGroup: "setup",
    group: "pharmacy",
    label: "Vendors",
    icon: Factory,
    cap: C["/pharmacy/vendors"],
    show: () => true,
  },
  {
    path: "/pharmacy/medicines",
    deskGroup: "setup",
    group: "pharmacy",
    label: "Medicines",
    icon: Pill,
    cap: C["/pharmacy/medicines"],
    show: () => true,
  },
  {
    path: "/pharmacy/departments",
    deskGroup: "setup",
    group: "pharmacy",
    label: "Departments",
    icon: Building2,
    cap: C["/pharmacy/departments"],
    show: () => true,
  },
  {
    path: "/pharmacy/settings",
    deskGroup: "setup",
    group: "pharmacy",
    label: "Pharmacy Settings",
    icon: Settings,
    cap: C["/pharmacy/settings"],
    show: () => true,
  },
  {
    path: "/dose-change-requests",
    group: "pharmacy",
    label: "Dose Reviews",
    icon: ClipboardCheck,
    cap: C["/dose-change-requests"],
    show: () => true,
  },
  {
    path: "/lab-requests",
    group: "inbox",
    label: "🧪 Lab Requests",
    cap: C["/lab-requests"],
    show: () => true,
    count: (s) => s.labRequestCount,
  },
  {
    path: "/side-effects",
    group: "pharmacy",
    label: "Side FX",
    icon: TriangleAlert,
    cap: C["/side-effects"],
    show: () => true,
  },
  // { path: "/messages", label: "💬 Messages", show: () => true, badge: (s) => s.unreadCount > 0 },
  {
    path: "/reception-inbox",
    group: "inbox",
    label: "🏥 Reception",
    cap: C["/reception-inbox"],
    show: () => true,
    count: (s) => s.receptionCount,
  },
  { path: "/lab-inbox", label: "🔬 Lab Chat", cap: C["/lab-inbox"], show: () => false },
  { path: "/history", label: "📜 Hx", cap: C["/history"], show: (s) => s.hasPatient },
  { path: "/outcomes", label: "📊", cap: C["/outcomes"], show: (s) => !!s.dbPatientId },
  {
    path: "/desk-requests",
    label: "📥 Desk requests",
    cap: C["/desk-requests"],
    show: () => true,
    count: (s) => s.approvalsWaiting,
    countLabel: (n) => `${n} waiting for you`,
  },
  { path: "/ai", label: "🤖 AI", cap: C["/ai"], show: () => true },
  {
    path: "/genie-chats",
    group: "inbox",
    label: "🧞 Genie Chats",
    cap: C["/genie-chats"],
    show: () => true,
  },
  {
    path: "/app-patients",
    group: "inbox",
    label: "📱 App Patients",
    cap: C["/genie-chats"],
    show: () => true,
  },
  { path: "/reports", group: "reports", label: "📊 Reports", cap: C["/reports"], show: () => true },
  {
    path: "/analytics",
    group: "reports",
    label: "📈 Population",
    cap: C["/analytics"],
    show: (s) => canViewAnalytics(s.doctor),
  },
  { path: "/ci", group: "reports", label: "🧠 CI", cap: C["/ci"], show: () => true },
  // GHM Operations — single page
  {
    path: "/obt-dashboard",
    group: "ghm",
    label: "📞 OBT Dashboard",
    cap: C["/obt-dashboard"],
    show: () => true,
  },
  {
    path: "/care-followups",
    group: "ghm",
    label: "🧭 Follow-ups",
    cap: C["/care-followups"],
    show: () => true,
  },
  { path: "/ghm", group: "ghm", label: "🏥 GHM Ops", cap: C["/ghm"], show: () => true },
  // Pharmacy: medicine collection tracking
  {
    path: "/medicine-collection",
    group: "pharmacy",
    label: "Medicine Collection",
    icon: PackageCheck,
    cap: C["/medicine-collection"],
    show: () => true,
  },
  // The lab desk works one screen: samples in, results out. Neither floor board
  // is theirs to run, and a tab they never open is a tab they can tap by mistake
  // in the middle of a collection. Capability already keeps Flow Floor away from
  // them; this holds even if that is ever widened.
  // Patient Flow Management
  // Gini Flow. Runs alongside the old Flow Floor board until parity is signed
  // off, then that one and its FLOW_* keys are deleted (docs/gini-flow/).
  // One way in: the launcher lists every station this role can open, with live
  // counts. A tab per station duplicates it and grows with each station built.
  {
    path: "/giniflow/stations",
    group: "flow",
    label: "🧭 GF Stations",
    cap: C["/giniflow/stations"],
    show: (s) => !isPharmacyDesk(s.role),
  },
  {
    path: "/giniflow/station/pharmacy",
    label: "Pharmacy Station",
    icon: Store,
    cap: C["/giniflow/station/pharmacy"],
    show: (s) => isPharmacyDesk(s.role),
  },
  {
    path: "/giniflow/manager",
    group: "flow",
    label: "🕐 Gini Flow",
    cap: C["/giniflow/manager"],
    show: (s) => !isLabDesk(s.role),
  },
  {
    path: "/giniflow/tokens",
    group: "flow",
    label: "🎫 Chief Tokens",
    cap: C["/giniflow/tokens"],
    show: () => true,
  },
  {
    path: "/giniflow/reports",
    group: "flow",
    label: "📊 Flow Reports",
    cap: C["/giniflow/reports"],
    show: () => true,
  },
  {
    path: "/billing/dashboard",
    group: "billing",
    label: "📈 Billing Dashboard",
    cap: C["/billing/dashboard"],
    show: () => true,
  },
  {
    path: "/billing/staff",
    group: "billing",
    label: "👥 Staff & shifts",
    cap: C["/billing/staff"],
    show: () => true,
  },
  {
    path: "/billing/reports",
    group: "billing",
    label: "💹 Billing Reports",
    cap: C["/billing/reports"],
    show: () => true,
  },
  {
    path: "/reports/monthly",
    group: "reports",
    label: "📅 Monthly summary",
    cap: C["/reports/monthly"],
    show: () => true,
  },
  {
    path: "/reports/opd-dashboard",
    group: "reports",
    label: "📈 OPD dashboard",
    cap: C["/reports/opd-dashboard"],
    show: () => true,
  },
  {
    path: "/billing/cghs-register",
    group: "billing",
    label: "🧾 CGHS register",
    cap: C["/billing/cghs-register"],
    show: () => true,
  },
  {
    path: "/billing/dues",
    group: "billing",
    label: "💰 Dues",
    cap: C["/billing/dues"],
    show: () => true,
  },
  {
    path: "/billing/memberships",
    group: "billing",
    label: "🎫 Memberships",
    cap: C["/billing/memberships"],
    show: () => true,
  },
  {
    path: "/billing/audit",
    group: "billing",
    label: "🔎 Billing audit",
    cap: C["/billing/audit"],
    show: () => true,
  },
  { path: "/crm/home", group: "crm", label: "🤝 CRM", cap: C["/crm/home"], show: () => true },
  {
    path: "/crm/progress",
    group: "crm",
    label: "📈 Progress",
    cap: C["/crm/progress"],
    show: () => true,
  },
  {
    path: "/crm/import",
    group: "crm",
    label: "📥 Import doctors",
    cap: C["/crm/import"],
    show: () => true,
  },
  // Admin: the patient blocklist
  {
    path: "/admin/blocklist",
    group: "admin",
    label: "🚫 Blocked Patients",
    cap: C["/admin/blocklist"],
    show: () => true,
  },
  {
    path: "/settings",
    label: "⚙️ Settings",
    cap: C["/settings"],
    show: () => true,
  },
];

export default function AppLayout() {
  const navigate = useNavigate();
  const navClick = makeNavClick(navigate);
  const location = useLocation();
  const tabsRef = useRef(null);

  const currentDoctor = useAuthStore((s) => s.currentDoctor);
  const handleLogout = useAuthStore((s) => s.handleLogout);
  const { patient, dbPatientId, duplicateWarning, setDuplicateWarning, loadPatientDB, newPatient } =
    usePatientStore();
  const { visitActive, endVisit, updateVisitRoute, saveDraft } = useVisitStore();
  const { saveStatus, draftSaved, saveConsultation } = useUiStore();
  const { unreadCount } = useMessagingStore();

  // Pending lab-request count for the nav badge. Polls modestly so the badge
  // reflects new patient bookings without a manual refresh.
  const labRequestCountQuery = useQuery({
    queryKey: ["labRequests", "navCount"],
    queryFn: async () => {
      const { data } = await api.get("/api/lab-requests?status=pending");
      return Array.isArray(data) ? data.length : 0;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    enabled:
      hasAnyCapability(currentDoctor?.role, C["/lab-requests"]) &&
      navOffersPath(currentDoctor?.role, "/lab-requests"),
  });
  const labRequestCount = labRequestCountQuery.data || 0;

  // The scheme vocabulary moved from a hardcoded array into `patient_schemes`,
  // so every screen that renders a scheme pill needs the live list before it
  // draws (33-PATIENT-SCHEME-PLAN.md §1). Fetched once here rather than in each
  // page: the helpers in shared/patientCategories.js are synchronous by design
  // and read a module-level cache, and until this lands they answer from the
  // seed — the five schemes that have existed for months — rather than blank.
  const schemesQuery = useQuery({
    queryKey: ["patient-schemes"],
    queryFn: async () => (await api.get("/api/patient-schemes")).data,
    staleTime: 5 * 60_000,
    enabled: !!currentDoctor,
  });
  useEffect(() => {
    if (Array.isArray(schemesQuery.data)) hydrateCategories(schemesQuery.data);
  }, [schemesQuery.data]);

  // Unread reception-chat count for the nav badge — sum of team_unread_count
  // across the shared reception conversations.
  const receptionCountQuery = useQuery({
    queryKey: ["conversations", "reception", "navCount"],
    queryFn: async () => {
      const { data } = await api.get("/api/conversations", { params: { kind: "reception" } });
      const list = data?.data ?? [];
      return list.reduce((n, c) => n + (c.team_unread_count || 0), 0);
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
    enabled:
      hasAnyCapability(currentDoctor?.role, C["/reception-inbox"]) &&
      navOffersPath(currentDoctor?.role, "/reception-inbox"),
  });
  const receptionCount = receptionCountQuery.data || 0;
  const approvalsWaiting = useApprovalsWaiting().total;
  const receiptsToApprove = usePurchasesToApprove();

  // Track route changes during active visit so refresh lands on the right page
  const prevPath = useRef(location.pathname);
  useEffect(() => {
    if (visitActive && location.pathname !== prevPath.current) {
      prevPath.current = location.pathname;
      updateVisitRoute(location.pathname);
    }
  }, [visitActive, location.pathname, updateVisitRoute]);

  const isFollowUp = usePatientStore((s) => s.getIsFollowUp());
  const role = currentDoctor?.role;
  const hasPatient = !!dbPatientId || !!patient.name;

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const bar = tabsRef.current;
      const tab = bar?.querySelector(".tab-btn--active");
      if (!bar || !tab || bar.scrollWidth <= bar.clientWidth) return;
      const barBox = bar.getBoundingClientRect();
      const tabBox = tab.getBoundingClientRect();
      bar.scrollTo({
        left: bar.scrollLeft + tabBox.left - barBox.left - (barBox.width - tabBox.width) / 2,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.pathname, role, hasPatient]);
  const navAllowlist = navAllowlistForRole(role);
  const navHidden = navHiddenForRole(role);

  const navState = {
    role,
    doctor: currentDoctor,
    hasPatient,
    visitActive,
    isFollowUp,
    dbPatientId,
    unreadCount,
    labRequestCount,
    receptionCount,
    approvalsWaiting,
    receiptsToApprove,
  };

  const onLogout = () => {
    handleLogout();
    navigate("/login", { replace: true });
  };

  const STORAGE_KEY = "gini_scribe_session";

  return (
    <div className="app">
      {/* Header */}
      <div className="header">
        <div className="header__brand">
          <div className="header__logo">G</div>
          <div>
            <div className="header__title">Gini Scribe</div>
            {currentDoctor && (
              <div className="header__doctor">
                {currentDoctor.name}
                {currentDoctor.specialty ? ` · ${currentDoctor.specialty}` : ""}
              </div>
            )}
          </div>
        </div>
        <div className="header__spacer" />
        {patient.name && location.pathname !== "/dashboard" && (
          <div className="patient-bar patient-bar--inline">
            <div className="patient-bar__avatar">{patient.name.charAt(0).toUpperCase()}</div>
            <div className="patient-bar__info">
              <span className="patient-bar__name">{patient.name}</span>
              <span className="patient-bar__age">
                {patient.age}Y/{patient.sex?.charAt(0)}
              </span>
              {patient.fileNo && <span className="patient-bar__fileno">{patient.fileNo}</span>}
              {patient.phone && <span className="patient-bar__phone">📱 {patient.phone}</span>}
            </div>
            {dbPatientId && <span className="patient-bar__db-id">DB #{dbPatientId}</span>}
            <button
              type="button"
              className="patient-bar__clear"
              title="Deselect this patient"
              aria-label={`Deselect ${patient.name}`}
              onClick={() => {
                // newPatient() resets every clinical store and drops the local
                // session, so mid-visit it discards in-progress work (the visit
                // row itself survives in the DB). Ask first in that case only.
                if (
                  visitActive &&
                  !window.confirm(
                    `A visit is in progress for ${patient.name}. Deselect anyway? Unsaved consultation work will be cleared.`,
                  )
                ) {
                  return;
                }
                newPatient();
                toast("Patient deselected", "success", 2000);
              }}
            >
              ✕
            </button>
          </div>
        )}
        <div className="header__spacer" />
        {draftSaved && <span className="header__draft">{draftSaved}</span>}
        {saveStatus && (
          <span
            className={`header__save-status ${saveStatus.includes("✅") ? "header__save-status--success" : "header__save-status--pending"}`}
          >
            {saveStatus}
          </span>
        )}
        {duplicateWarning && (
          <div className="dup-banner">
            <span className="dup-banner__icon">⚠️</span>
            <div className="dup-banner__content">
              <div className="dup-banner__title">Patient Already Exists!</div>
              <div className="dup-banner__details">
                <b>{duplicateWarning.name}</b>
                {duplicateWarning.file_no ? ` · ${duplicateWarning.file_no}` : ""}
                {duplicateWarning.phone ? ` · ${duplicateWarning.phone}` : ""}
                {duplicateWarning.age
                  ? ` · ${duplicateWarning.age}Y/${(duplicateWarning.sex || "?").charAt(0)}`
                  : ""}
              </div>
              <div className="dup-banner__hint">
                Please look up this patient from Find Patient, or use a different file number.
              </div>
            </div>
            <button
              onClick={() => {
                loadPatientDB({
                  id: duplicateWarning.id,
                  name: duplicateWarning.name,
                  phone: duplicateWarning.phone,
                  file_no: duplicateWarning.file_no,
                  age: duplicateWarning.age,
                  sex: duplicateWarning.sex,
                });
                setDuplicateWarning(null);
              }}
              className="dup-banner__load-btn"
            >
              Load This Patient
            </button>
            <button onClick={() => setDuplicateWarning(null)} className="dup-banner__dismiss-btn">
              ✕ Dismiss
            </button>
          </div>
        )}
        <div className="header__actions">
          {!navAllowlist && (
            <button
              onClick={navClick("/find")}
              className={`header__find-btn ${location.pathname === "/find" ? "header__find-btn--active" : "header__find-btn--inactive"}`}
            >
              🔍 Find
            </button>
          )}
          {patient.name && (
            <button
              onClick={() => {
                saveDraft();
                toast("Draft saved", "success", 2000);
              }}
              className="header__save-btn"
            >
              💾 Draft
            </button>
          )}
          {patient.name && (
            <button
              onClick={async (e) => {
                await saveConsultation();
                newPatient();
                if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)) {
                  window.open("/patient", "_blank", "noopener,noreferrer");
                } else {
                  navigate("/patient");
                }
              }}
              className="header__new-btn"
            >
              💾 Save & New
            </button>
          )}
          <NotificationBell />
          <button onClick={onLogout} className="header__logout-btn">
            Logout
          </button>
        </div>
      </div>

      {/* Navigation */}
      {!(duplicateWarning && !dbPatientId) && (
        <div ref={tabsRef} className="tabs">
          {(() => {
            const flat = isPharmacyDesk(role);
            const capable = NAV_ITEMS.filter(
              // t.cap may be one capability or an array (any-of).
              (t) =>
                (!t.cap || hasAnyCapability(navState.doctor, t.cap)) &&
                t.show(navState) &&
                !navHidden.includes(t.path),
            );
            const visible = navAllowlist
              ? navAllowlist.map((p) => capable.find((t) => t.path === p)).filter(Boolean)
              : capable;
            const rendered = [];
            const grouped = new Set();
            let lastSection = null;
            const tabOf = (t) => (
              <NavLink
                key={t.path}
                to={t.path}
                end={t.path === "/"}
                className={({ isActive }) => {
                  const on = t.match ? t.match(location.pathname) : isActive;
                  return `tab-btn ${on ? "tab-btn--active" : "tab-btn--inactive"}`;
                }}
              >
                {t.icon ? <t.icon size={14} className="tab-btn__icon" aria-hidden="true" /> : null}
                {t.label}
                {t.count && t.count(navState) > 0 && (
                  <span
                    className={`tab-count${t.countLabel ? " tab-count--alert" : ""}`}
                    aria-label={t.countLabel?.(t.count(navState))}
                  >
                    {t.count(navState) > 99 ? "99+" : t.count(navState)}
                  </span>
                )}
                {t.badge && t.badge(navState) && !location.pathname.startsWith(t.path) && (
                  <span className="tab-badge" />
                )}
              </NavLink>
            );
            for (const t of visible) {
              const sec = t.section || null;
              if (sec && sec !== lastSection) {
                rendered.push(
                  <span key={`sep-${sec}`} className="tab-section-sep">
                    {sec}
                  </span>,
                );
                lastSection = sec;
              } else if (!sec && lastSection) {
                lastSection = null;
              }
              const groupKey = flat ? t.deskGroup : t.group;
              if (!groupKey) {
                rendered.push(tabOf(t));
                continue;
              }
              if (grouped.has(groupKey)) continue;
              grouped.add(groupKey);
              const members = visible.filter(
                (item) => (flat ? item.deskGroup : item.group) === groupKey,
              );
              rendered.push(
                members.length === 1 ? (
                  tabOf(t)
                ) : (
                  <NavMenu
                    key={`group-${groupKey}`}
                    label={flat ? DESK_GROUPS[groupKey].label : NAV_GROUPS[groupKey]}
                    icon={flat ? DESK_GROUPS[groupKey].icon : NAV_GROUP_ICONS[groupKey]}
                    items={members}
                    navState={navState}
                    pathname={location.pathname}
                  />
                ),
              );
            }
            return rendered;
          })()}
        </div>
      )}

      {/* Duplicate Patient Blocker */}
      {duplicateWarning && !dbPatientId && (
        <div className="dup-blocker">
          <div className="dup-blocker__icon">🚫</div>
          <div className="dup-blocker__title">Patient File Already Exists</div>
          <div className="dup-blocker__text">
            A patient with this {duplicateWarning.file_no ? "file number" : "phone number"} is
            already in the system:
          </div>
          <div className="dup-blocker__card">
            <div className="dup-blocker__card-name">{duplicateWarning.name}</div>
            <div className="dup-blocker__card-details">
              {duplicateWarning.file_no ? `File: ${duplicateWarning.file_no}` : ""}
              {duplicateWarning.file_no && duplicateWarning.phone ? " · " : ""}
              {duplicateWarning.phone ? `Phone: ${duplicateWarning.phone}` : ""}
            </div>
          </div>
          <div className="dup-blocker__actions">
            <button
              onClick={() => {
                loadPatientDB({
                  id: duplicateWarning.id,
                  name: duplicateWarning.name,
                  phone: duplicateWarning.phone,
                  file_no: duplicateWarning.file_no,
                });
                setDuplicateWarning(null);
              }}
              className="dup-blocker__load-btn"
            >
              Load Existing Patient
            </button>
            <button onClick={() => newPatient()} className="dup-blocker__fresh-btn">
              + Start Fresh
            </button>
          </div>
        </div>
      )}

      {/* Visit Active Banner */}
      {!(duplicateWarning && !dbPatientId) && visitActive && (
        <div className="visit-banner">
          <div className="visit-banner__pulse" />
          <span className="visit-banner__text">
            🩺 VISIT IN PROGRESS — {patient.name || "Patient"}
          </span>
          <button
            onClick={() => {
              saveDraft();
              toast("Draft saved", "success", 2000);
            }}
            className="visit-banner__btn"
          >
            💾 Draft
          </button>
          <button
            onClick={async () => {
              await saveConsultation();
              endVisit(true);
              localStorage.removeItem(STORAGE_KEY);
              navigate("/");
            }}
            className="visit-banner__btn visit-banner__btn--save-end"
          >
            💾 Save & End
          </button>
          <button
            onClick={async () => {
              await saveConsultation();
              endVisit(true);
              localStorage.removeItem(STORAGE_KEY);
              navigate("/");
            }}
            className="visit-banner__btn visit-banner__btn--end"
          >
            ✕ End
          </button>
        </div>
      )}

      {/* Page Content */}
      <PageErrorBoundary name="Page">
        <Outlet />
      </PageErrorBoundary>
    </div>
  );
}
