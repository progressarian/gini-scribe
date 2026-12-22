import "./loadEnv.js";
import { startCronJobs, stopCronJobs } from "./services/cron/index.js";
import { startSheetsCron, stopSheetsCron } from "./services/cron/sheetsSync.js";
import { startTodaysShowCron, stopTodaysShowCron } from "./services/cron/todaysShowSync.js";
import { startGenieSyncCron, stopGenieSyncCron } from "./services/cron/genieSync.js";
import {
  startStaleVisitSweepCron,
  stopStaleVisitSweepCron,
} from "./services/cron/staleVisitSweep.js";
import {
  startAnalyticsSnapshotCron,
  stopAnalyticsSnapshotCron,
} from "./services/cron/analyticsSnapshot.js";
import {
  startAppointmentInsertListener,
  stopAppointmentInsertListener,
} from "./services/cron/appointmentInsertListener.js";
import { startReadOnlyGuardCron, stopReadOnlyGuardCron } from "./services/cron/readOnlyGuard.js";
import {
  startHealthrayPatientsCron,
  stopHealthrayPatientsCron,
} from "./services/cron/healthrayPatientsSync.js";
import {
  startCareFollowupsCron,
  stopCareFollowupsCron,
} from "./services/cron/careFollowupsCollect.js";
import {
  startPharmacyAlertsCron,
  stopPharmacyAlertsCron,
} from "./services/cron/pharmacyAlertsSweep.js";
import { startRateEndingCron, stopRateEndingCron } from "./services/cron/rateEndingSweep.js";
import {
  startNotificationCampaignsCron,
  stopNotificationCampaignsCron,
} from "./services/cron/notificationCampaigns.js";
import { startJobWorkers, stopJobWorkers } from "./services/jobs/workers.js";
import pool from "./config/db.js";

console.log("🛠️  Gini Scribe Worker starting...");

startCronJobs();
startSheetsCron();
startTodaysShowCron();
startGenieSyncCron();
startAnalyticsSnapshotCron();
startStaleVisitSweepCron();
startReadOnlyGuardCron();
startHealthrayPatientsCron();
startCareFollowupsCron();
startPharmacyAlertsCron();
startRateEndingCron();
startNotificationCampaignsCron();
startJobWorkers();
startAppointmentInsertListener().catch((e) =>
  console.error("[Worker] appointment-insert listener failed to start:", e.message),
);

console.log("✅ Worker ready — cron jobs active (separate from API process)");

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Worker] ${signal} received — stopping cron jobs...`);
  try {
    stopCronJobs();
    stopSheetsCron();
    stopTodaysShowCron();
    stopGenieSyncCron();
    stopAnalyticsSnapshotCron();
    stopStaleVisitSweepCron();
    stopReadOnlyGuardCron();
    stopHealthrayPatientsCron();
    stopCareFollowupsCron();
    stopPharmacyAlertsCron();
    stopRateEndingCron();
    stopNotificationCampaignsCron();
    await stopAppointmentInsertListener();
  } catch (e) {
    console.error("[Worker] error stopping cron:", e.message);
  }
  try {
    await stopJobWorkers();
  } catch (e) {
    console.error("[Worker] error stopping job workers:", e.message);
  }
  try {
    await pool.end();
  } catch (e) {
    console.error("[Worker] error closing pool:", e.message);
  }
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (err) => {
  console.error("[Worker] unhandledRejection:", err);
});
process.on("uncaughtException", (err) => {
  console.error("[Worker] uncaughtException:", err);
});
