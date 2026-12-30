import "./loadEnv.js";
import express from "express";
import compression from "compression";
import path from "path";
import { fileURLToPath } from "url";

import { jsonBody } from "./middleware/jsonBody.js";
import { authMiddleware, requireAuth } from "./middleware/auth.js";
import { patientScope } from "./middleware/patientScope.js";
import { recordPatientAccess } from "./middleware/recordAccess.js";
import { corsPolicy, securityHeaders } from "./middleware/securityHeaders.js";
import { flushAccessLog } from "./services/compliance/accessLog.js";
import { ipLimiter, userLimiter } from "./middleware/rateLimit.js";
import authRoutes from "./routes/auth.js";
import patientAuthRoutes from "./routes/patientAuth.js";
import patientAppRoutes from "./routes/patientApp.js";
import patientAppVisitRoutes from "./routes/patientAppVisit.js";
import appOfferRoutes from "./routes/appOffers.js";
import appLabPackageRoutes from "./routes/appLabPackages.js";
import appNotificationRoutes from "./routes/appNotifications.js";
import appServiceOptionRoutes from "./routes/appServiceOptions.js";
import appLinkRoutes from "./routes/appLinks.js";
import reportPage from "./routes/reportPage.js";
import appPatientsRoutes from "./routes/appPatients.js";
import patientRoutes from "./routes/patients.js";
import crmRoutes from "./routes/crm.js";
import consultationRoutes from "./routes/consultations.js";
import clinicalRoutes from "./routes/clinical.js";
import documentRoutes from "./routes/documents.js";
import outcomeRoutes from "./routes/outcomes.js";
import reportRoutes from "./routes/reports.js";
import analyticsRoutes from "./routes/analytics.js";
import opdSummaryRoutes from "./routes/opdSummary.js";
import rxParameterRoutes from "./routes/rxParameters.js";
import reasoningRoutes from "./routes/reasoning.js";
import appointmentRoutes from "./routes/appointments.js";
import homeStatsRoutes from "./routes/home-stats.js";
import opdRoutes from "./routes/opd.js";
import activeVisitRoutes from "./routes/active-visits.js";
import messageRoutes from "./routes/messages.js";
import aiRoutes from "./routes/ai.js";
import genieChatRoutes from "./routes/genieChat.js";
import alertRoutes from "./routes/alerts.js";
import refillRoutes from "./routes/refills.js";
import doseChangeRequestRoutes from "./routes/doseChangeRequests.js";
import labRequestRoutes from "./routes/labRequests.js";
import sideEffectRoutes from "./routes/sideEffects.js";
import pushTokenRoutes from "./routes/pushTokens.js";
import healthLogRoutes from "./routes/health-logs.js";
import { assistedPatientGuard } from "./middleware/assistedPatientGuard.js";
import visitRoutes from "./routes/visit.js";
import visitWorkupRoutes from "./routes/visitWorkup.js";
import visitNotesRoutes from "./routes/visitNotes.js";
import medicalCertificateRoutes from "./routes/medicalCertificates.js";
import patientMoHistoryRoutes from "./routes/patientMoHistory.js";
import patientDiagnosisTextRoutes from "./routes/patientDiagnosisText.js";
import syncRoutes from "./routes/sync.js";
import extractRoutes from "./routes/extract.js";
import postVisitSummaryRoutes from "./routes/postVisitSummary.js";
import dashboardRoutes from "./routes/dashboard.js";
import ghmAppointmentRoutes from "./routes/ghm-appointments.js";
import patientConsentRoutes from "./routes/patientConsents.js";
import privacyRoutes from "./routes/privacy.js";
import patientSchemeRoutes from "./routes/patientSchemes.js";
import registrationDocumentRoutes from "./routes/registrationDocuments.js";
import billingMasterRoutes from "./routes/billingMaster.js";
import billingSettingsRoutes from "./routes/billingSettings.js";
import billingImportRoutes from "./routes/billingImport.js";
import pharmacyStockRoutes from "./routes/pharmacyStock.js";
import pharmacySheetRoutes from "./routes/pharmacySheets.js";
import pharmacyMasterRoutes from "./routes/pharmacyMasters.js";
import pharmacyInventoryRoutes from "./routes/pharmacyInventory.js";
import pharmacyBillRoutes from "./routes/pharmacyBills.js";
import pharmacyCreditRoutes from "./routes/pharmacyCredit.js";
import pharmacyDepartmentRoutes from "./routes/pharmacyDepartments.js";
import notificationRoutes from "./routes/notifications.js";
import pharmacyAccountRoutes from "./routes/pharmacyAccounts.js";
import billingClaimsRoutes from "./routes/billingClaims.js";
import billingDuesRoutes from "./routes/billingDues.js";
import billingAuditRoutes from "./routes/billingAudit.js";
import patientHistoryRoutes from "./routes/patientHistory.js";
import billingPatientSheetRoutes from "./routes/billingPatientSheet.js";
import labReportsRoutes from "./routes/labReports.js";
import billingReportsRoutes from "./routes/billingReports.js";
import billingDashboardRoutes from "./routes/billingDashboard.js";
import billingRoutes from "./routes/billing.js";
import ghmPatientRecordRoutes from "./routes/ghm-patient-record.js";
import ccCallingRoutes from "./routes/cc-calling.js";
import clinicHolidayRoutes from "./routes/clinic-holidays.js";
import appointmentSlotRoutes from "./routes/appointment-slots.js";
import stationTrackingRoutes from "./routes/station-tracking.js";
import cancellationRoutes from "./routes/cancellations.js";
import walkinRoutes from "./routes/walkins.js";
import obtStatusRoutes from "./routes/obt-status.js";
import obtAssignmentRoutes from "./routes/obtAssignments.js";
import ghmLiveRoutes from "./routes/ghmLive.js";
import pharmacyLiveRoutes from "./routes/pharmacyLive.js";
import pharmacyPrescriptionRoutes from "./routes/pharmacyPrescriptions.js";
import obtDashboardRoutes from "./routes/obt-dashboard.js";
import patientAlertRoutes from "./routes/patient-alerts.js";
import patientBlockRoutes from "./routes/patientBlocks.js";
import pastedVisitRoutes from "./routes/pastedVisits.js";
import patientAppUnlinkRoutes from "./routes/patientAppUnlinks.js";
import diabetesChampionRoutes from "./routes/diabetes-champions.js";
import appInstallRoutes from "./routes/app-installs.js";
import appDownloadRoutes from "./routes/app-download.js";
import doctorScheduleRoutes from "./routes/doctorSchedule.js";
import bookingApprovalRoutes from "./routes/bookingApprovals.js";
import medicineCollectionRoutes from "./routes/medicineCollection.js";
import flowRoutes from "./routes/flow.js";
import giniflowRoutes from "./routes/giniflow.js";
import settingsRoutes from "./routes/settings.js";
import { startEventTailer } from "./services/giniflow/eventTailer.js";
import giniflowStationRoutes from "./routes/giniflowStations.js";
import outsidePendingRefresh from "./middleware/outsidePendingRefresh.js";
import testCancelRequestRoutes from "./routes/testCancelRequests.js";
import approvalRoutes from "./routes/approvals.js";
import dateRequestRoutes from "./routes/dateRequests.js";
import serviceRequestRoutes from "./routes/serviceRequests.js";
import labAppRequestRoutes from "./routes/labAppRequests.js";
import reportReleaseRoutes from "./routes/reportReleases.js";
import careFollowupRoutes from "./routes/careFollowups.js";
import labCatalogRoutes from "./routes/labCatalog.js";
import labLabelRoutes from "./routes/labLabels.js";
import labReportLayoutRoutes from "./routes/labReportLayout.js";
import labBridgeRoutes from "./routes/labBridge.js";
import labAnalyzerRoutes from "./routes/labAnalyzers.js";
import labAnalyzerReviewRoutes from "./routes/labAnalyzerReview.js";
import giniflowTriageRoutes from "./routes/giniflowTriage.js";
import { startBackgroundJobs, stopBackgroundJobs } from "./services/cron/background.js";
import { warmPdfBrowser } from "./services/prescriptionHtmlPdf.js";
import requestTiming from "./middleware/requestTiming.js";
import requestTimingRoutes from "./routes/requestTimings.js";

const RUN_CRON_IN_API = process.env.RUN_CRON_IN_API === "1";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set("case sensitive routing", true);
app.set("trust proxy", 1); // trust first proxy (Railway/Render) for accurate IP
app.use(corsPolicy, securityHeaders);

app.use(compression({ threshold: 1024, level: 6 }));
app.use(requestTiming);

app.use((req, res, next) => {
  const p = req.path;

  const isLarge =
    (p === "/api/consultations" && req.method === "POST") ||
    (p.includes("/visit/") && p.endsWith("/document")) ||
    p.includes("/upload-file") ||
    p.endsWith("/attachments") ||
    p.endsWith("/chat-attachment") ||
    p.includes("/audio") ||
    p === "/api/convert-heic" ||
    p === "/api/patient/app/avatar" ||
    p.startsWith("/api/ai/");

  const isMedium =
    p.includes("/documents") ||
    p.includes("/document") ||
    p.includes("/reasoning") ||
    p.includes("/rx-feedback") ||
    p.includes("/history") ||
    p.includes("/prescription-logo");

  const isStationReport =
    (p.startsWith("/api/giniflow/stations/") && /\/reports?$/.test(p)) ||
    (p.startsWith("/api/billing/") &&
      (p.endsWith("/scanned-reports") || p.endsWith("/deposit/consent")));

  const limit = isLarge ? "50mb" : isStationReport ? "7mb" : isMedium ? "5mb" : "1mb";
  jsonBody({ limit })(req, res, next);
});

const BODY_ERRORS = {
  "entity.parse.failed": "The request body isn't valid JSON",
  "entity.too.large": "The request body is too large",
};

app.use((error, req, res, next) => {
  const message = BODY_ERRORS[error?.type];
  if (!message || res.headersSent) return next(error);
  res.status(error.status || error.statusCode || 400).json({ error: message });
});

app.use(authMiddleware);
app.use(requireAuth);
app.use(patientScope);
app.use(recordPatientAccess);
app.use(assistedPatientGuard);
app.use(outsidePendingRefresh);

// Rate limiting — IP-based for unauthenticated, user-based for authenticated
app.use("/api", ipLimiter);
app.use("/api", userLimiter);

// Routes
app.use("/api", authRoutes);
app.use("/api", requestTimingRoutes);
app.use("/api", syncRoutes);
app.use("/api", extractRoutes);
app.use("/api", patientAuthRoutes);
app.use("/api", patientAppRoutes);
app.use("/api", patientAppVisitRoutes);
app.use("/api", appOfferRoutes);
app.use("/api", appLabPackageRoutes);
app.use("/api", appNotificationRoutes);
app.use("/api", appServiceOptionRoutes);
app.use("/api", appPatientsRoutes);
app.use("/api", patientRoutes);
app.use("/api", crmRoutes);
app.use("/api", consultationRoutes);
app.use("/api", clinicalRoutes);
app.use("/api", documentRoutes);
app.use("/api", outcomeRoutes);
app.use("/api", reportRoutes);
app.use("/api", analyticsRoutes);
app.use("/api", opdSummaryRoutes);
app.use("/api", rxParameterRoutes);
app.use("/api", reasoningRoutes);
app.use("/api", appointmentRoutes);
app.use("/api", homeStatsRoutes);
app.use("/api", opdRoutes);
app.use("/api", activeVisitRoutes);
app.use("/api", messageRoutes);
app.use("/api", aiRoutes);
app.use("/api", genieChatRoutes);
app.use("/api", alertRoutes);
app.use("/api", refillRoutes);
app.use("/api", doseChangeRequestRoutes);
app.use("/api", labRequestRoutes);
app.use("/api", sideEffectRoutes);
app.use("/api", pushTokenRoutes);
app.use("/api", healthLogRoutes);
app.use("/api", visitWorkupRoutes);
app.use("/api", visitNotesRoutes);
app.use("/api", medicalCertificateRoutes);
app.use("/api", patientMoHistoryRoutes);
app.use("/api", patientDiagnosisTextRoutes);
app.use("/api", visitRoutes);
app.use("/api", postVisitSummaryRoutes);
app.use("/api", dashboardRoutes);
// GHM + CC system routes
app.use("/api", ghmAppointmentRoutes);
app.use("/api", patientSchemeRoutes);
app.use("/api", patientConsentRoutes);
app.use("/api", privacyRoutes);
app.use("/api", registrationDocumentRoutes);
app.use("/api", billingMasterRoutes);
app.use("/api", billingSettingsRoutes);
app.use("/api", billingImportRoutes);
app.use("/api", pharmacyStockRoutes);
app.use("/api", pharmacySheetRoutes);
app.use("/api", pharmacyMasterRoutes);
app.use("/api", pharmacyInventoryRoutes);
app.use("/api", pharmacyBillRoutes);
app.use("/api", pharmacyCreditRoutes);
app.use("/api", pharmacyDepartmentRoutes);
app.use("/api", notificationRoutes);
app.use("/api", pharmacyAccountRoutes);
app.use("/api", billingClaimsRoutes);
app.use("/api", billingDuesRoutes);
app.use("/api", billingAuditRoutes);
app.use("/api", billingPatientSheetRoutes);
app.use("/api", patientHistoryRoutes);
app.use("/api", labReportsRoutes);
app.use("/api", billingReportsRoutes);
app.use("/api", billingDashboardRoutes);
app.use("/api", billingRoutes);
app.use("/api", ghmPatientRecordRoutes);
app.use("/api", ccCallingRoutes);
app.use("/api", clinicHolidayRoutes);
app.use("/api", appointmentSlotRoutes);
app.use("/api", stationTrackingRoutes);
app.use("/api", cancellationRoutes);
app.use("/api", walkinRoutes);
app.use("/api", obtStatusRoutes);
app.use("/api", obtAssignmentRoutes);
app.use("/api", ghmLiveRoutes);
app.use("/api", pharmacyLiveRoutes);
app.use("/api", pharmacyPrescriptionRoutes);
app.use("/api", obtDashboardRoutes);
app.use("/api", patientAlertRoutes);
app.use("/api", patientBlockRoutes);
app.use("/api", pastedVisitRoutes);
app.use("/api", patientAppUnlinkRoutes);
app.use("/api", diabetesChampionRoutes);
app.use("/api", appInstallRoutes);
app.use("/api", doctorScheduleRoutes);
app.use("/api", bookingApprovalRoutes);
app.use("/api", medicineCollectionRoutes);
app.use("/api", flowRoutes);
app.use("/api", settingsRoutes);
app.use("/api", giniflowRoutes);
app.use("/api", labLabelRoutes);
app.use("/api", labBridgeRoutes);
app.use("/api", labReportLayoutRoutes);
app.use("/api", labAnalyzerRoutes);
app.use("/api", labAnalyzerReviewRoutes);
app.use("/api", giniflowStationRoutes);
app.use("/api", testCancelRequestRoutes);
app.use("/api", approvalRoutes);
app.use("/api", dateRequestRoutes);
app.use("/api", serviceRequestRoutes);
app.use("/api", labAppRequestRoutes);
app.use("/api", reportReleaseRoutes);
app.use("/api", careFollowupRoutes);
app.use("/api", labCatalogRoutes);
app.use("/api", giniflowTriageRoutes);

app.use(appDownloadRoutes);

app.use(appLinkRoutes);

// Serve frontend
const distPath = path.join(__dirname, "..", "dist");
app.use(
  "/assets",
  express.static(path.join(distPath, "assets"), {
    index: false,
    immutable: true,
    maxAge: "1y",
  }),
);
app.use(reportPage(path.join(distPath, "index.html")));
app.use(express.static(distPath));
app.get("*", (req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "Not found" });
  res.sendFile(path.join(distPath, "index.html"));
});

process.once("SIGTERM", () =>
  Promise.allSettled([stopBackgroundJobs(), flushAccessLog()]).finally(() => process.exit(0)),
);

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`🚀 Gini Scribe API + Frontend running on port ${PORT}`);
  if (process.env.GENIE_SUPABASE_URL && process.env.GENIE_SUPABASE_SERVICE_KEY) {
    console.log("✓ Genie sync: enabled");
  } else {
    console.warn(
      "⚠️  Genie sync: DISABLED — set GENIE_SUPABASE_URL and GENIE_SUPABASE_SERVICE_KEY in .env to enable Track data sync",
    );
  }
  if (process.env.RAILWAY_ENVIRONMENT || process.env.WARM_PDF_BROWSER === "1") warmPdfBrowser();
  startEventTailer()
    .then((r) => console.log(`✅ Gini Flow live updates: tailing from`, r.watermarks))
    .catch((e) => console.warn("⚠️  Gini Flow live updates disabled:", e.message));

  if (RUN_CRON_IN_API) {
    console.log("✅ RUN_CRON_IN_API=1 — background jobs running in the API process");
    startBackgroundJobs();
  } else {
    console.log("ℹ️  background jobs are off — set RUN_CRON_IN_API=1 to run them");
  }
});
