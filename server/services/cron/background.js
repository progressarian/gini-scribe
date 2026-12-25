import { startCronJobs, stopCronJobs } from "./index.js";
import { startGenieSyncCron, stopGenieSyncCron } from "./genieSync.js";
import { startStaleVisitSweepCron, stopStaleVisitSweepCron } from "./staleVisitSweep.js";
import { startAnalyticsSnapshotCron, stopAnalyticsSnapshotCron } from "./analyticsSnapshot.js";
import {
  startAppointmentInsertListener,
  stopAppointmentInsertListener,
} from "./appointmentInsertListener.js";
import { startReadOnlyGuardCron, stopReadOnlyGuardCron } from "./readOnlyGuard.js";
import { startCareFollowupsCron, stopCareFollowupsCron } from "./careFollowupsCollect.js";
import { startPharmacyAlertsCron, stopPharmacyAlertsCron } from "./pharmacyAlertsSweep.js";
import { startRateEndingCron, stopRateEndingCron } from "./rateEndingSweep.js";
import {
  startNotificationCampaignsCron,
  stopNotificationCampaignsCron,
} from "./notificationCampaigns.js";
import { startJobWorkers, stopJobWorkers } from "../jobs/workers.js";

const JOBS = Object.freeze([
  ["cron", startCronJobs, stopCronJobs],
  ["genie", startGenieSyncCron, stopGenieSyncCron],
  ["analytics snapshot", startAnalyticsSnapshotCron, stopAnalyticsSnapshotCron],
  ["stale visits", startStaleVisitSweepCron, stopStaleVisitSweepCron],
  ["read-only guard", startReadOnlyGuardCron, stopReadOnlyGuardCron],
  ["care followups", startCareFollowupsCron, stopCareFollowupsCron],
  ["pharmacy alerts", startPharmacyAlertsCron, stopPharmacyAlertsCron],
  ["rate ending", startRateEndingCron, stopRateEndingCron],
  ["notification campaigns", startNotificationCampaignsCron, stopNotificationCampaignsCron],
  ["job workers", startJobWorkers, stopJobWorkers],
  ["appointment listener", startAppointmentInsertListener, stopAppointmentInsertListener],
]);

let started = false;

const runEach = (action, pick) =>
  Promise.all(
    JOBS.map(async (job) => {
      try {
        await pick(job)();
      } catch (e) {
        console.error(`[Background] ${job[0]} failed to ${action}:`, e.message);
      }
    }),
  );

export function startBackgroundJobs() {
  if (started) return Promise.resolve();
  started = true;
  return runEach("start", ([, start]) => start);
}

export function stopBackgroundJobs() {
  if (!started) return Promise.resolve();
  started = false;
  return runEach("stop", ([, , stop]) => stop);
}
