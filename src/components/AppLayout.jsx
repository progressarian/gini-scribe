import { useCallback, useEffect, useRef, useState } from "react";
import { Menu } from "lucide-react";
import SavingBar from "./SavingBar";
import { Outlet, useNavigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import api from "../services/api";
import useAuthStore from "../stores/authStore";
import usePatientStore from "../stores/patientStore";
import useVisitStore from "../stores/visitStore";
import useUiStore, { toast } from "../stores/uiStore";
import useMessagingStore from "../stores/messagingStore";
import { useApprovalsWaiting } from "../queries/hooks/useApprovals";
import { usePurchasesToApprove } from "../queries/hooks/usePharmacyPurchases";
import PageErrorBoundary from "./PageErrorBoundary";
import AppSidebar from "./sidebar/AppSidebar";
import { PAGE_CAPABILITIES as C, navOffersPath } from "../config/routes";
import { hasAnyCapability } from "../../shared/permissions";
import { useIsMobile } from "../hooks/useIsMobile";
import HeaderActions from "./header/HeaderActions";
import PageBar from "./header/PageBar";
import PatientContextBar from "./header/PatientContextBar";
import { PageChromeContext, usePageHeaderOwner } from "./header/pageChrome";
import { hydrateCategories } from "../../shared/patientCategories.js";

import "../styles/App.css";

export default function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef(null);
  const pageHeader = usePageHeaderOwner();
  const drawerShown = isMobile && drawerOpen;
  const wasDrawerShown = useRef(false);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname, isMobile]);

  useEffect(() => {
    if (wasDrawerShown.current && !drawerShown) menuButtonRef.current?.focus();
    wasDrawerShown.current = drawerShown;
  }, [drawerShown]);

  const currentDoctor = useAuthStore((s) => s.currentDoctor);
  const handleLogout = useAuthStore((s) => s.handleLogout);
  const { patient, dbPatientId, duplicateWarning, setDuplicateWarning, loadPatientDB, newPatient } =
    usePatientStore();
  const { visitActive, endVisit, updateVisitRoute, saveDraft } = useVisitStore();
  const { saveConsultation } = useUiStore();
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
  const showNav = !(duplicateWarning && !dbPatientId);

  const menu =
    isMobile && showNav ? (
      <button
        ref={menuButtonRef}
        type="button"
        className="header__menu-btn"
        aria-label="Open menu"
        aria-expanded={drawerOpen}
        onClick={() => setDrawerOpen(true)}
      >
        <Menu size={18} aria-hidden="true" />
      </button>
    ) : null;
  const actions = <HeaderActions doctor={currentDoctor} onLogout={onLogout} />;

  return (
    <div className="app-shell">
      {showNav && (
        <AppSidebar
          navState={navState}
          isMobile={isMobile}
          drawerOpen={drawerOpen}
          onCloseDrawer={closeDrawer}
          onLogout={onLogout}
        />
      )}
      <div className="app" inert={drawerShown ? "" : undefined}>
        <SavingBar />
        {pageHeader.owner ? null : <PageBar menu={menu} actions={actions} />}
        <PatientContextBar />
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
        {showNav && visitActive && (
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
          <PageChromeContext.Provider value={{ ...pageHeader, menu, actions }}>
            <Outlet />
          </PageChromeContext.Provider>
        </PageErrorBoundary>
      </div>
    </div>
  );
}
