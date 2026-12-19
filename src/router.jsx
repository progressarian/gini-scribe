import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, useParams } from "react-router-dom";
import AppLayout from "./components/AppLayout";
import ProtectedRoute from "./components/ProtectedRoute";
import RequireCapability from "./components/RequireCapability";
import RoleHome, { ConsultantStationGate } from "./components/RoleHome";
import LoginPage from "./pages/LoginPage";
import { isChunkLoadError } from "./lib/chunkErrors";
const lazyWithRetry = (importer) =>
  lazy(async () => {
    try {
      return await importer();
    } catch (err) {
      if (isChunkLoadError(err) && typeof window !== "undefined") {
        const KEY = "__chunk_reload_at__";
        const last = Number(sessionStorage.getItem(KEY) || 0);
        if (Date.now() - last > 10000) {
          sessionStorage.setItem(KEY, String(Date.now()));
          window.location.reload();
          return new Promise(() => {});
        }
      }
      throw err;
    }
  });

const Companion = lazyWithRetry(() => import("./Companion"));
const DoctorImportPage = lazyWithRetry(() => import("./pages/crm/DoctorImportPage.jsx"));
const VisitSheetPage = lazyWithRetry(() => import("./pages/crm/VisitSheetPage.jsx"));
const ProgressPage = lazyWithRetry(() => import("./pages/crm/ProgressPage.jsx"));
const RepHomePage = lazyWithRetry(() => import("./pages/crm/RepHomePage.jsx"));
const AddVisitPage = lazyWithRetry(() => import("./pages/crm/AddVisitPage.jsx"));
const DoctorFormPage = lazyWithRetry(() => import("./pages/crm/DoctorFormPage.jsx"));
const Doctor360Page = lazyWithRetry(() => import("./pages/crm/Doctor360Page.jsx"));
const AddReferralPage = lazyWithRetry(() => import("./pages/crm/AddReferralPage.jsx"));
const HomeScreen = lazyWithRetry(() => import("./companion/HomeScreen"));
const PatientScreen = lazyWithRetry(() => import("./companion/PatientScreen"));
const CaptureScreen = lazyWithRetry(() => import("./companion/CaptureScreen"));
const MultiCaptureScreen = lazyWithRetry(() => import("./companion/MultiCaptureScreen"));
const HomePage = lazyWithRetry(() => import("./pages/HomePage"));
const DashboardPage = lazyWithRetry(() => import("./pages/DashboardPage"));
const QuickPage = lazyWithRetry(() => import("./pages/QuickPage"));
const PatientPage = lazyWithRetry(() => import("./pages/PatientPage"));
const IntakePage = lazyWithRetry(() => import("./pages/IntakePage"));
const FULoadPage = lazyWithRetry(() => import("./pages/FULoadPage"));
const FUReviewPage = lazyWithRetry(() => import("./pages/FUReviewPage"));
const FUEditPage = lazyWithRetry(() => import("./pages/FUEditPage"));
const FUSymptomsPage = lazyWithRetry(() => import("./pages/FUSymptomsPage"));
const FUGenPage = lazyWithRetry(() => import("./pages/FUGenPage"));
const HistoryClinicalPage = lazyWithRetry(() => import("./pages/HistoryClinicalPage"));
const ExamPage = lazyWithRetry(() => import("./pages/ExamPage"));
const AssessPage = lazyWithRetry(() => import("./pages/AssessPage"));
const VitalsPage = lazyWithRetry(() => import("./pages/VitalsPage"));
const MOPage = lazyWithRetry(() => import("./pages/MOPage"));
const ConsultantPage = lazyWithRetry(() => import("./pages/ConsultantPage"));
const PlanPage = lazyWithRetry(() => import("./pages/PlanPage"));
const DocsPage = lazyWithRetry(() => import("./pages/DocsPage"));
const MessagesPage = lazyWithRetry(() => import("./pages/MessagesPage"));
const GenieChatsPage = lazyWithRetry(() => import("./pages/GenieChatsPage"));
const AppPatientsPage = lazyWithRetry(() => import("./pages/AppPatientsPage"));
const LabInboxPage = lazyWithRetry(() => import("./pages/LabInboxPage"));
const ReceptionInboxPage = lazyWithRetry(() => import("./pages/ReceptionInboxPage"));
const LabPortalPage = lazyWithRetry(() => import("./pages/LabPortalPage"));
const HistoryPage = lazyWithRetry(() => import("./pages/HistoryPage"));
const OutcomesPage = lazyWithRetry(() => import("./pages/OutcomesPage"));
const AIPage = lazyWithRetry(() => import("./pages/AIPage"));
const ReportsPage = lazyWithRetry(() => import("./pages/ReportsPage"));
const AnalyticsPage = lazyWithRetry(() => import("./pages/AnalyticsPage"));
const CIPage = lazyWithRetry(() => import("./pages/CIPage"));
const FindPage = lazyWithRetry(() => import("./pages/FindPage"));
const RefillsPage = lazyWithRetry(() => import("./pages/RefillsPage"));
const PharmacyStockPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyStockPage"));
const PharmacyNeededPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyNeededPage"));
const PharmacyVendorsPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyVendorsPage"));
const PharmacyMedicinesPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyMedicinesPage"));
const PharmacyPurchasesPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyPurchasesPage"));
const PharmacyPurchaseEditorPage = lazyWithRetry(
  () => import("./pages/pharmacy/PharmacyPurchaseEditorPage"),
);
const PharmacySettingsPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacySettingsPage"));
const PharmacyBillsPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyBillsPage"));
const PharmacyNewBillPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyNewBillPage"));
const PharmacyPrescriptionsPage = lazyWithRetry(
  () => import("./pages/pharmacy/PharmacyPrescriptionsPage"),
);
const PharmacyCreditPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyCreditPage"));
const PharmacyTransfersPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyTransfersPage"));
const PharmacyIndentsPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyIndentsPage"));
const PharmacyExpiryPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyExpiryPage"));
const PharmacyReportsPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyReportsPage"));
const PharmacyLedgerPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyLedgerPage"));
const PharmacyTopItemsPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyTopItemsPage"));
const PharmacyPatientAccountPage = lazyWithRetry(
  () => import("./pages/pharmacy/PharmacyPatientAccountPage"),
);
const PharmacyDashboardPage = lazyWithRetry(() => import("./pages/pharmacy/PharmacyDashboardPage"));
const PharmacyBillEditorPage = lazyWithRetry(
  () => import("./pages/pharmacy/PharmacyBillEditorPage"),
);
const PharmacyDepartmentsPage = lazyWithRetry(
  () => import("./pages/pharmacy/PharmacyDepartmentsPage"),
);
const DoseChangeRequestsPage = lazyWithRetry(() => import("./pages/DoseChangeRequestsPage"));
const LabRequestsPage = lazyWithRetry(() => import("./pages/LabRequestsPage"));
const SideEffectsPage = lazyWithRetry(() => import("./pages/SideEffectsPage"));
const OPD = lazyWithRetry(() => import("./OPD"));
const VisitPage = lazyWithRetry(() => import("./pages/VisitPage"));
const GHMPage = lazyWithRetry(() => import("./pages/GHMPage"));
const OBTDashboardPage = lazyWithRetry(() => import("./pages/OBTDashboardPage"));
// Layout review with sample data. Development only, so it never reaches a production build.
const PatientRequestsPage = import.meta.env.DEV
  ? lazyWithRetry(() => import("./pages/requests/PatientRequestsPage"))
  : null;
const CareFollowupsPage = lazyWithRetry(() => import("./pages/care/CareFollowupsPage"));
const DoctorManagementPage = lazyWithRetry(() => import("./pages/DoctorManagementPage"));
const PatientBlocklistPage = lazyWithRetry(() => import("./pages/PatientBlocklistPage"));
const PrescriptionFooterPage = lazyWithRetry(() => import("./pages/PrescriptionFooterPage"));
const MedicineOrderSettingsPage = lazyWithRetry(() => import("./pages/MedicineOrderSettingsPage"));
const SchemesSettingsPage = lazyWithRetry(() => import("./pages/SchemesSettingsPage"));
const ServicesSettingsPage = lazyWithRetry(() => import("./pages/billing/ServicesSettingsPage"));
const CategoryRatesPage = lazyWithRetry(() => import("./pages/billing/CategoryRatesPage"));
const PriceListPage = lazyWithRetry(() => import("./pages/billing/PriceListPage"));
const ConsultantFeesPage = lazyWithRetry(() => import("./pages/billing/ConsultantFeesPage"));
const DiscountsSettingsPage = lazyWithRetry(() => import("./pages/billing/DiscountsSettingsPage"));
const AppOffersSettingsPage = lazyWithRetry(() => import("./pages/billing/AppOffersSettingsPage"));
const MembershipPlansPage = lazyWithRetry(() => import("./pages/billing/MembershipPlansPage"));
const DeskRequestsHome = lazyWithRetry(() => import("./pages/billing/DeskRequestsHome"));
const BillingSettingsPage = lazyWithRetry(() => import("./pages/billing/BillingSettingsPage"));
const BillingImportPage = lazyWithRetry(() => import("./pages/billing/BillingImportPage"));
const BillingCounterPage = lazyWithRetry(() => import("./pages/billing/BillingCounterPage"));
const BillingReportsPage = lazyWithRetry(() => import("./pages/billing/BillingReportsPage"));
const BillingDashboardPage = lazyWithRetry(() => import("./pages/billing/BillingDashboardPage"));
const StaffDashboardPage = lazyWithRetry(() => import("./pages/billing/StaffDashboardPage"));
const StaffShiftPage = lazyWithRetry(() => import("./pages/billing/StaffShiftPage"));
const ShiftSlipPage = lazyWithRetry(() => import("./pages/billing/ShiftSlipPage"));
const MonthlySummaryPage = lazyWithRetry(() => import("./pages/reports/MonthlySummaryPage"));
const OpdDashboardPage = lazyWithRetry(() => import("./pages/reports/OpdDashboardPage"));
const OpdVisitsPage = lazyWithRetry(() => import("./pages/reports/OpdVisitsPage"));
const CghsRegisterPage = lazyWithRetry(() => import("./pages/billing/CghsRegisterPage"));
const DuesRegisterPage = lazyWithRetry(() => import("./pages/billing/DuesRegisterPage"));
const MembershipRegisterPage = lazyWithRetry(
  () => import("./pages/billing/MembershipRegisterPage"),
);
const AuditReportPage = lazyWithRetry(() => import("./pages/billing/AuditReportPage"));
const TestCatalogPage = lazyWithRetry(() => import("./pages/TestCatalogPage"));
const LabSettingsPage = lazyWithRetry(() => import("./pages/labSettings/LabSettingsPage"));
const TestDetailPage = lazyWithRetry(() => import("./pages/TestDetailPage"));
const PrivacySettingsPage = lazyWithRetry(
  () => import("./pages/privacySettings/PrivacySettingsPage"),
);
const SettingsLayout = lazyWithRetry(() => import("./pages/SettingsLayout"));
const MedicineCollectionPage = lazyWithRetry(() => import("./pages/MedicineCollectionPage"));
const GiniFlowManagerPage = lazyWithRetry(() => import("./pages/giniflow/FlowManagerPage"));
const GiniFlowReportsPage = lazyWithRetry(() => import("./pages/giniflow/FlowReportsPage"));
const GiniFlowTokensPage = lazyWithRetry(() => import("./pages/giniflow/TokenQueuePage"));
const GiniFlowStationsPage = lazyWithRetry(() => import("./pages/giniflow/StationsLauncherPage"));
const GiniFlowTriagePage = lazyWithRetry(() => import("./pages/giniflow/TriageBoardPage"));
const GiniFlowVitalsPage = lazyWithRetry(() => import("./pages/giniflow/VitalsStationPage"));
const GiniFlowReceptionPage = lazyWithRetry(() => import("./pages/giniflow/ReceptionStationPage"));
const GiniFlowLabPage = lazyWithRetry(() => import("./pages/giniflow/LabStationPage"));
const GiniFlowLabCollectionPage = lazyWithRetry(
  () => import("./pages/giniflow/LabCollectionStationPage"),
);
const GiniFlowLabProcessingPage = lazyWithRetry(
  () => import("./pages/giniflow/LabProcessingStationPage"),
);
const GiniFlowMachinePage = lazyWithRetry(() => import("./pages/giniflow/MachineStationPage"));
const GiniFlowEchoPage = lazyWithRetry(() => import("./pages/giniflow/EchoStationPage"));
const GiniFlowXrayPage = lazyWithRetry(() => import("./pages/giniflow/XrayStationPage"));
const GiniFlowMoPage = lazyWithRetry(() => import("./pages/giniflow/MoStationPage"));
const GiniFlowDoctorPage = lazyWithRetry(() => import("./pages/giniflow/DoctorStationPage"));
const GiniFlowConsultPage = lazyWithRetry(() => import("./pages/giniflow/DoctorConsultPage"));
const GiniFlowPharmacyPage = lazyWithRetry(() => import("./pages/giniflow/PharmacyStationPage"));
const GiniFlowRxPage = lazyWithRetry(() => import("./pages/giniflow/RxStationPage"));
const GiniFlowReferralsPage = lazyWithRetry(() => import("./pages/giniflow/ReferralsStationPage"));
const FlowMyPatientsPage = lazyWithRetry(() => import("./pages/flow/FlowMyPatientsPage"));
const FlowConsultantsPage = lazyWithRetry(() => import("./pages/flow/FlowConsultantsPage"));
const PatientJourneyPage = lazyWithRetry(() => import("./pages/PatientJourneyPage"));
const ReportLinkPage = lazyWithRetry(() => import("./pages/ReportLinkPage"));
const FlowAdminPage = lazyWithRetry(() => import("./pages/flow/FlowAdminPage"));
const RouteFallback = () => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      minHeight: "60vh",
      color: "#6b7d90",
      fontSize: 14,
    }}
  >
    Loading…
  </div>
);

// Patient app settings moved from /settings/app-offers; old bookmarks still work.
function OldAppSettings() {
  const { section } = useParams();
  return <Navigate to={`/settings/app${section ? `/${section}` : ""}`} replace />;
}

const lazyEl = (Component) => (
  <Suspense fallback={<RouteFallback />}>
    <Component />
  </Suspense>
);

const router = createBrowserRouter([
  // Public routes
  { path: "/login", element: <LoginPage /> },
  // Public patient visit tracker — no login (opaque token, sanitized data)
  { path: "/visit/:token", element: lazyEl(PatientJourneyPage) },
  // Public lab report link (WhatsApp / push) — opaque token, minimal payload.
  { path: "/r/:token", element: lazyEl(ReportLinkPage) },

  ...(import.meta.env.DEV
    ? [{ path: "/dev/patient-requests", element: lazyEl(PatientRequestsPage) }]
    : []),

  // Protected routes (require login)
  {
    element: <ProtectedRoute />,
    children: [
      // Companion — own layout, no AppLayout. Still wrapped in RequireCapability
      // (which renders a bare <Outlet/>, not chrome) so it isn't the one clinical
      // screen any logged-in role can open by URL.
      {
        element: <RequireCapability />,
        children: [
          {
            path: "/companion",
            element: lazyEl(Companion),
            children: [
              { index: true, element: lazyEl(HomeScreen) },
              { path: "record/:id", element: lazyEl(PatientScreen) },
              { path: "capture/:id", element: lazyEl(CaptureScreen) },
              { path: "multi-capture/:id", element: lazyEl(MultiCaptureScreen) },
            ],
          },
          { path: "/billing/shift-slip/:id", element: lazyEl(ShiftSlipPage) },
        ],
      },
      {
        element: <AppLayout />,
        children: [
          {
            // RBAC guard — blocks direct-URL access to pages the role can't open
            element: <RequireCapability />,
            children: [
              { path: "/", element: <RoleHome>{lazyEl(HomePage)}</RoleHome> },
              { path: "/find", element: lazyEl(FindPage) },
              { path: "/refills", element: lazyEl(RefillsPage) },
              { path: "/pharmacy/stock", element: lazyEl(PharmacyStockPage) },
              { path: "/pharmacy/needed", element: lazyEl(PharmacyNeededPage) },
              { path: "/pharmacy/vendors", element: lazyEl(PharmacyVendorsPage) },
              { path: "/pharmacy/medicines", element: lazyEl(PharmacyMedicinesPage) },
              { path: "/pharmacy/departments", element: lazyEl(PharmacyDepartmentsPage) },
              { path: "/pharmacy/settings", element: lazyEl(PharmacySettingsPage) },
              { path: "/pharmacy/purchases", element: lazyEl(PharmacyPurchasesPage) },
              { path: "/pharmacy/purchases/:id", element: lazyEl(PharmacyPurchaseEditorPage) },
              { path: "/pharmacy/billing", element: lazyEl(PharmacyBillsPage) },
              { path: "/pharmacy/prescriptions", element: lazyEl(PharmacyPrescriptionsPage) },
              { path: "/pharmacy/billing/new", element: lazyEl(PharmacyNewBillPage) },
              { path: "/pharmacy/billing/:id", element: lazyEl(PharmacyBillEditorPage) },
              { path: "/pharmacy/credit", element: lazyEl(PharmacyCreditPage) },
              { path: "/pharmacy/transfers", element: lazyEl(PharmacyTransfersPage) },
              { path: "/pharmacy/indents", element: lazyEl(PharmacyIndentsPage) },
              { path: "/pharmacy/expiry", element: lazyEl(PharmacyExpiryPage) },
              { path: "/pharmacy/reports", element: lazyEl(PharmacyReportsPage) },
              { path: "/pharmacy/reports/top-items", element: lazyEl(PharmacyTopItemsPage) },
              { path: "/pharmacy/ledger", element: lazyEl(PharmacyLedgerPage) },
              {
                path: "/pharmacy/accounts/:patientId",
                element: lazyEl(PharmacyPatientAccountPage),
              },
              { path: "/pharmacy/dashboard", element: lazyEl(PharmacyDashboardPage) },
              { path: "/dose-change-requests", element: lazyEl(DoseChangeRequestsPage) },
              { path: "/lab-requests", element: lazyEl(LabRequestsPage) },
              { path: "/side-effects", element: lazyEl(SideEffectsPage) },
              { path: "/dashboard", element: lazyEl(DashboardPage) },
              { path: "/quick", element: lazyEl(QuickPage) },
              { path: "/patient", element: lazyEl(PatientPage) },
              // Visit workflow - Follow-up
              { path: "/fu-load", element: lazyEl(FULoadPage) },
              { path: "/fu-review", element: lazyEl(FUReviewPage) },
              { path: "/fu-edit", element: lazyEl(FUEditPage) },
              { path: "/fu-symptoms", element: lazyEl(FUSymptomsPage) },
              { path: "/fu-gen", element: lazyEl(FUGenPage) },
              // Visit workflow - New patient
              { path: "/intake", element: lazyEl(IntakePage) },
              { path: "/history-clinical", element: lazyEl(HistoryClinicalPage) },
              { path: "/exam", element: lazyEl(ExamPage) },
              { path: "/assess", element: lazyEl(AssessPage) },
              // Clinical
              { path: "/vitals", element: lazyEl(VitalsPage) },
              { path: "/mo", element: lazyEl(MOPage) },
              { path: "/consultant", element: lazyEl(ConsultantPage) },
              { path: "/plan", element: lazyEl(PlanPage) },
              // Tools
              { path: "/docs", element: lazyEl(DocsPage) },
              { path: "/messages", element: lazyEl(MessagesPage) },
              { path: "/genie-chats", element: lazyEl(GenieChatsPage) },
              { path: "/app-patients", element: lazyEl(AppPatientsPage) },
              { path: "/lab-inbox", element: lazyEl(LabInboxPage) },
              { path: "/reception-inbox", element: lazyEl(ReceptionInboxPage) },
              { path: "/lab-portal", element: lazyEl(LabPortalPage) },
              // Analysis
              { path: "/history", element: lazyEl(HistoryPage) },
              { path: "/outcomes", element: lazyEl(OutcomesPage) },
              { path: "/ai", element: lazyEl(AIPage) },
              { path: "/reports", element: lazyEl(ReportsPage) },
              { path: "/analytics", element: lazyEl(AnalyticsPage) },
              { path: "/ci", element: lazyEl(CIPage) },
              // OPD Manager
              { path: "/opd", element: lazyEl(OPD) },
              // Visit view
              { path: "/visit", element: lazyEl(VisitPage) },
              { path: "/ghm", element: lazyEl(GHMPage) },
              { path: "/obt-dashboard", element: lazyEl(OBTDashboardPage) },
              { path: "/care-followups", element: lazyEl(CareFollowupsPage) },
              { path: "/staff-management", element: <Navigate to="/settings/slots" replace /> },
              {
                path: "/doctor-management",
                element: <Navigate to="/settings/slots" replace />,
              },
              { path: "/admin/blocklist", element: lazyEl(PatientBlocklistPage) },
              { path: "/desk-requests", element: lazyEl(DeskRequestsHome) },
              {
                path: "/settings",
                element: lazyEl(SettingsLayout),
                children: [
                  { path: "flow", element: lazyEl(FlowAdminPage) },
                  { path: "slots", element: lazyEl(DoctorManagementPage) },
                  { path: "prescription", element: lazyEl(PrescriptionFooterPage) },
                  { path: "medicine-order", element: lazyEl(MedicineOrderSettingsPage) },
                  { path: "tests", element: lazyEl(TestCatalogPage) },
                  { path: "tests/:id", element: lazyEl(TestDetailPage) },
                  { path: "lab", element: lazyEl(LabSettingsPage) },
                  { path: "lab/:section", element: lazyEl(LabSettingsPage) },
                  {
                    path: "lab-labels",
                    element: <Navigate to="/settings/lab/labels" replace />,
                  },
                  {
                    path: "lab-analyzers",
                    element: <Navigate to="/settings/lab/analyzers" replace />,
                  },
                  {
                    path: "lab-analyzer-codes",
                    element: <Navigate to="/settings/lab/codes" replace />,
                  },
                  { path: "schemes", element: lazyEl(SchemesSettingsPage) },
                  { path: "services", element: lazyEl(ServicesSettingsPage) },
                  { path: "category-rates", element: lazyEl(CategoryRatesPage) },
                  { path: "price-list", element: lazyEl(PriceListPage) },
                  { path: "consultant-fees", element: lazyEl(ConsultantFeesPage) },
                  { path: "discounts", element: lazyEl(DiscountsSettingsPage) },
                  { path: "app", element: lazyEl(AppOffersSettingsPage) },
                  { path: "app/:section", element: lazyEl(AppOffersSettingsPage) },
                  { path: "app-offers", element: <OldAppSettings /> },
                  { path: "app-offers/:section", element: <OldAppSettings /> },
                  { path: "membership-plans", element: lazyEl(MembershipPlansPage) },
                  { path: "desk-requests", element: <Navigate to="/desk-requests" replace /> },
                  {
                    path: "test-cancellations",
                    element: <Navigate to="/desk-requests?tab=tests" replace />,
                  },
                  { path: "bulk-import", element: lazyEl(BillingImportPage) },
                  { path: "billing", element: lazyEl(BillingSettingsPage) },
                  { path: "privacy", element: lazyEl(PrivacySettingsPage) },
                  { path: "privacy/:section", element: lazyEl(PrivacySettingsPage) },
                ],
              },
              {
                path: "/admin/prescription-footer",
                element: <Navigate to="/settings/prescription" replace />,
              },
              {
                path: "/admin/test-catalog",
                element: <Navigate to="/settings/tests" replace />,
              },
              { path: "/medicine-collection", element: lazyEl(MedicineCollectionPage) },
              {
                path: "/flow/checkin",
                element: <Navigate to="/giniflow/station/reception" replace />,
              },
              { path: "/flow/coordinator", element: <Navigate to="/giniflow/manager" replace /> },
              { path: "/giniflow/stations", element: lazyEl(GiniFlowStationsPage) },
              { path: "/giniflow/manager", element: lazyEl(GiniFlowManagerPage) },
              { path: "/giniflow/reports", element: lazyEl(GiniFlowReportsPage) },
              { path: "/giniflow/tokens", element: lazyEl(GiniFlowTokensPage) },
              { path: "/giniflow/triage", element: lazyEl(GiniFlowTriagePage) },
              { path: "/giniflow/station/vitals", element: lazyEl(GiniFlowVitalsPage) },
              { path: "/giniflow/station/reception", element: lazyEl(GiniFlowReceptionPage) },
              { path: "/giniflow/station/lab", element: lazyEl(GiniFlowLabPage) },
              {
                path: "/giniflow/station/lab/collection",
                element: lazyEl(GiniFlowLabCollectionPage),
              },
              {
                path: "/giniflow/station/lab/processing",
                element: lazyEl(GiniFlowLabProcessingPage),
              },
              { path: "/giniflow/station/machine", element: lazyEl(GiniFlowMachinePage) },
              { path: "/giniflow/station/echo", element: lazyEl(GiniFlowEchoPage) },
              { path: "/giniflow/station/xray", element: lazyEl(GiniFlowXrayPage) },
              { path: "/giniflow/station/mo", element: lazyEl(GiniFlowMoPage) },
              {
                path: "/giniflow/station/doctor",
                element: (
                  <ConsultantStationGate>{lazyEl(GiniFlowDoctorPage)}</ConsultantStationGate>
                ),
              },
              {
                path: "/giniflow/station/doctor/:visitId",
                element: (
                  <ConsultantStationGate>{lazyEl(GiniFlowConsultPage)}</ConsultantStationGate>
                ),
              },
              { path: "/giniflow/station/rx", element: lazyEl(GiniFlowRxPage) },
              { path: "/giniflow/station/pharmacy", element: lazyEl(GiniFlowPharmacyPage) },
              { path: "/giniflow/station/referrals", element: lazyEl(GiniFlowReferralsPage) },
              { path: "/giniflow/station/billing", element: lazyEl(BillingCounterPage) },
              { path: "/billing/reports", element: lazyEl(BillingReportsPage) },
              { path: "/billing/dashboard", element: lazyEl(BillingDashboardPage) },
              { path: "/billing/staff", element: lazyEl(StaffDashboardPage) },
              { path: "/billing/staff/shifts/:id", element: lazyEl(StaffShiftPage) },
              { path: "/reports/monthly", element: lazyEl(MonthlySummaryPage) },
              { path: "/reports/opd-dashboard", element: lazyEl(OpdDashboardPage) },
              { path: "/reports/opd-dashboard/visits", element: lazyEl(OpdVisitsPage) },
              { path: "/billing/cghs-register", element: lazyEl(CghsRegisterPage) },
              { path: "/billing/dues", element: lazyEl(DuesRegisterPage) },
              { path: "/billing/memberships", element: lazyEl(MembershipRegisterPage) },
              { path: "/billing/audit", element: lazyEl(AuditReportPage) },
              { path: "/crm/home", element: lazyEl(RepHomePage) },
              { path: "/crm/visit/:doctorId", element: lazyEl(AddVisitPage) },
              { path: "/crm/doctor/:doctorId", element: lazyEl(Doctor360Page) },
              { path: "/crm/doctor/:doctorId/edit", element: lazyEl(DoctorFormPage) },
              { path: "/crm/doctors/new", element: lazyEl(DoctorFormPage) },
              { path: "/crm/referral/:doctorId", element: lazyEl(AddReferralPage) },
              { path: "/crm/import", element: lazyEl(DoctorImportPage) },
              { path: "/crm/visits/import", element: lazyEl(VisitSheetPage) },
              { path: "/crm/progress", element: lazyEl(ProgressPage) },
              { path: "/flow/my-patients", element: lazyEl(FlowMyPatientsPage) },
              { path: "/flow/consultants", element: lazyEl(FlowConsultantsPage) },
              { path: "/flow/station", element: <Navigate to="/giniflow/stations" replace /> },
              {
                path: "/flow/station/vitals",
                element: <Navigate to="/giniflow/station/vitals" replace />,
              },
              {
                path: "/flow/station/:role",
                element: <Navigate to="/giniflow/stations" replace />,
              },
              { path: "/flow/admin", element: <Navigate to="/settings/flow" replace /> },
            ],
          },
        ],
      },
    ],
  },
]);

export default router;
