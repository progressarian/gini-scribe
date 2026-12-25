import { runAuthTokenCleanup } from "./authTokenCleanup.js";
import { runAccessLogCleanup } from "../compliance/accessLog.js";
import { runImportSessionSweep } from "./importSessionSweep.js";
import { runDocumentRecovery } from "./documentRecovery.js";
import { runDocumentClassification } from "./documentClassification.js";
import { BATCH_ENABLED, processBatchQueue } from "../batch/batchQueue.js";
import { BATCH_HANDLERS } from "../batch/handlers.js";
import { syncAppointmentsToFlow } from "../giniflow/appointmentSync.js";
import { sweepOutsideStage } from "../giniflow/outsideStage.js";
import { autoCategoriseDay } from "../giniflow/triage.js";
import { raiseLabResultAlerts } from "../giniflow/labResultAlerts.js";

const DOC_RECOVERY_INTERVAL_MS = 3 * 60 * 1000;
const DOC_CLASSIFY_INTERVAL_MS = 10 * 60 * 1000;
const GINIFLOW_LOOP_BREAK_MS = Number(process.env.GINIFLOW_SYNC_BREAK_MS) || 30 * 1000;
const GINIFLOW_WATCHDOG_MS = 5 * 60 * 1000;
// The triage board works TOMORROW, whose visit rows nothing was building: the
// sync was only ever called for today (18-TRIAGE-BOARD-PLAN.md §3.2b). This
// loop pre-builds the next day and re-runs the categorisation sweep over both,
// so a report landing at 6pm re-colours tomorrow's board without anyone
// pressing anything — and the coordinator does not pay for the day's first
// build on their first page load.
//
// Deliberately slow: tomorrow's list changes on the scale of phone calls, not
// seconds, and a whole-day sweep is not something to run every 30s.
const TRIAGE_LOOP_BREAK_MS = Number(process.env.GINIFLOW_TRIAGE_BREAK_MS) || 5 * 60 * 1000;

function withWatchdog(promise, ms, label) {
  let timer;
  const watchdog = new Promise((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `${label} watchdog: exceeded ${Math.round(ms / 1000)}s — assuming hung; rescheduling`,
          ),
        ),
      ms,
    );
  });
  return Promise.race([promise, watchdog]).finally(() => clearTimeout(timer));
}

let giniflowLoopRunning = false;
let giniflowLoopTimeoutId = null;

function scheduleNextGiniflowSync(delayMs) {
  if (!giniflowLoopRunning) return;
  giniflowLoopTimeoutId = setTimeout(async () => {
    giniflowLoopTimeoutId = null;
    if (!giniflowLoopRunning) return;
    const startedAt = Date.now();
    try {
      const r = await withWatchdog(
        syncAppointmentsToFlow(),
        GINIFLOW_WATCHDOG_MS,
        "Gini Flow appointment sync",
      );
      // Only speak up when something moved — this runs every 30s all day.
      if (r && (r.created || r.advanced || r.errors || r.behind)) {
        console.log(
          `[Cron] Gini Flow sync: ${r.created} created, ${r.advanced} advanced, ${r.refused} refused (a station's own step), ${r.held} held at an un-recorded step, ${r.heldForTests} waiting on tests done in Scribe, ${r.behind} behind a desk, ${r.errors} errors of ${r.considered} in ${Date.now() - startedAt}ms`,
        );
      }
    } catch (e) {
      console.error("[Cron] Gini Flow appointment sync failed:", e.message);
    }
    scheduleNextGiniflowSync(GINIFLOW_LOOP_BREAK_MS);
  }, delayMs);
}

let triageLoopRunning = false;
let triageLoopTimeoutId = null;

const istDay = (offsetDays = 0) => {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000 + offsetDays * 86400 * 1000);
  return ist.toISOString().slice(0, 10);
};

function scheduleNextTriagePrep(delayMs) {
  if (!triageLoopRunning) return;
  triageLoopTimeoutId = setTimeout(async () => {
    triageLoopTimeoutId = null;
    if (!triageLoopRunning) return;
    const tomorrow = istDay(1);
    try {
      const built = await withWatchdog(
        syncAppointmentsToFlow({ date: tomorrow }),
        GINIFLOW_WATCHDOG_MS,
        "Gini Flow tomorrow pre-build",
      );
      const swept = [];
      for (const day of [istDay(0), tomorrow]) {
        swept.push(await autoCategoriseDay(day));
      }
      const updated = swept.reduce((n, s) => n + s.updated, 0);
      if (built?.created || updated) {
        console.log(
          `[Cron] Gini Flow triage: ${built?.created ?? 0} visits pre-built for ${tomorrow}, ${updated} categorised`,
        );
      }
    } catch (e) {
      console.error("[Cron] Gini Flow triage prep failed:", e.message);
    }
    scheduleNextTriagePrep(TRIAGE_LOOP_BREAK_MS);
  }, delayMs);
}

const OUTSIDE_SWEEP_BREAK_MS = Number(process.env.GINIFLOW_OUTSIDE_SWEEP_MS) || 60 * 60 * 1000;
let outsideSweepRunning = false;
let outsideSweepTimeoutId = null;

function scheduleNextOutsideSweep(delayMs) {
  if (!outsideSweepRunning) return;
  outsideSweepTimeoutId = setTimeout(async () => {
    outsideSweepTimeoutId = null;
    if (!outsideSweepRunning) return;
    try {
      const r = await sweepOutsideStage();
      console.log(
        `[Cron] Outside reports stage check: ${r.fixed} of ${r.checked} case(s) corrected`,
      );
    } catch (e) {
      console.error("[Cron] Outside reports stage check failed:", e.message);
    }
    scheduleNextOutsideSweep(OUTSIDE_SWEEP_BREAK_MS);
  }, delayMs);
}

const LAB_ALERT_BREAK_MS = Number(process.env.GINIFLOW_LAB_ALERT_BREAK_MS) || 2 * 60 * 1000;
let labAlertRunning = false;
let labAlertTimeoutId = null;

function scheduleNextLabAlertSweep(delayMs) {
  if (!labAlertRunning) return;
  labAlertTimeoutId = setTimeout(async () => {
    labAlertTimeoutId = null;
    if (!labAlertRunning) return;
    try {
      const r = await withWatchdog(
        raiseLabResultAlerts(),
        GINIFLOW_WATCHDOG_MS,
        "Lab result alerts",
      );
      if (r.raised || r.resolved) {
        console.log(
          `[Cron] Lab result alerts: ${r.visits} visit(s), ${r.raised} open, ${r.resolved} resolved`,
        );
      }
    } catch (e) {
      console.error("[Cron] Lab result alerts failed:", e.message);
    }
    scheduleNextLabAlertSweep(LAB_ALERT_BREAK_MS);
  }, delayMs);
}

let docRecoveryIntervalId = null;
let docClassifyIntervalId = null;
let batchQueueIntervalId = null;
let authTokenCleanupIntervalId = null;
let importSessionSweepIntervalId = null;

export function startCronJobs() {
  if (process.env.GINIFLOW_SYNC_DISABLED === "1") {
    console.log("[Cron] Gini Flow appointment sync disabled by GINIFLOW_SYNC_DISABLED");
  } else {
    giniflowLoopRunning = true;
    scheduleNextGiniflowSync(5_000);
    console.log(
      `[Cron] Gini Flow appointment sync every ${Math.round(GINIFLOW_LOOP_BREAK_MS / 1000)}s`,
    );
    triageLoopRunning = true;
    scheduleNextTriagePrep(20_000);
    outsideSweepRunning = true;
    scheduleNextOutsideSweep(OUTSIDE_SWEEP_BREAK_MS);
    labAlertRunning = true;
    scheduleNextLabAlertSweep(45_000);
    console.log(
      `[Cron] Gini Flow triage prep (tomorrow + categorisation) every ${Math.round(TRIAGE_LOOP_BREAK_MS / 60000)}m`,
    );
  }

  // ── Document recovery: clean orphans + re-kick stuck extractions ──
  // Every 3 min. Handles the refresh-mid-upload case where /upload-file
  // never completed (→ orphan) and the case where the server restarted
  // between upload-file and its fire-and-forget extraction (→ stuck
  // pending with a file). First run delayed by 90s to let startup settle.
  console.log("[Cron] Starting document recovery (every 3 min)...");
  setTimeout(() => {
    runDocumentRecovery().catch((e) =>
      console.error("[Cron] Document recovery failed:", e.message),
    );
    docRecoveryIntervalId = setInterval(() => {
      runDocumentRecovery().catch((e) =>
        console.error("[Cron] Document recovery failed:", e.message),
      );
    }, DOC_RECOVERY_INTERVAL_MS);
  }, 90 * 1000);

  // ── Document classification: re-type HealthRay 'other' docs ──────────
  // Every 10 min. HealthRay files ABI/VPT/echo reports under record_type
  // "Other" with an auto-generated filename, so mapRecordType() can't tell
  // them apart and they land in the Labs tab's catch-all bucket. This reads
  // the file itself and moves them to the right tab. Small batches — each
  // doc costs one Claude call — and every row it looks at is marked so it
  // is never re-billed. First run delayed by 3 min to stay clear of the
  // startup sync burst.
  console.log("[Cron] Starting document classification (every 10 min)...");
  setTimeout(
    () => {
      runDocumentClassification({ source: "supabase" }).catch((e) =>
        console.error("[Cron] Document classification failed:", e.message),
      );
      docClassifyIntervalId = setInterval(() => {
        runDocumentClassification({ source: "supabase" }).catch((e) =>
          console.error("[Cron] Document classification failed:", e.message),
        );
      }, DOC_CLASSIFY_INTERVAL_MS);
    },
    3 * 60 * 1000,
  );

  // ── Auth token cleanup: delete long-expired auth_sessions/refresh_tokens ──
  // Access/refresh rotation writes far more rows than the old single-login
  // auth_sessions ever did (docs/ACCESS_REFRESH_TOKEN_AUTH_PLAN.md). Runs 20
  // min after startup, then once a day — nothing time-sensitive about it, it
  // only ever touches rows already a week past being useful.
  const AUTH_TOKEN_CLEANUP_DELAY_MS = 20 * 60 * 1000;
  const AUTH_TOKEN_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
  setTimeout(() => {
    runAuthTokenCleanup().catch((e) =>
      console.error("[Cron] Auth token cleanup failed:", e.message),
    );
    runAccessLogCleanup();
    authTokenCleanupIntervalId = setInterval(() => {
      runAuthTokenCleanup().catch((e) =>
        console.error("[Cron] Auth token cleanup failed:", e.message),
      );
      runAccessLogCleanup();
    }, AUTH_TOKEN_CLEANUP_INTERVAL_MS);
  }, AUTH_TOKEN_CLEANUP_DELAY_MS);

  const IMPORT_SESSION_SWEEP_DELAY_MS = 25 * 60 * 1000;
  const IMPORT_SESSION_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
  setTimeout(() => {
    runImportSessionSweep().catch((e) =>
      console.error("[Cron] Import session sweep failed:", e.message),
    );
    importSessionSweepIntervalId = setInterval(() => {
      runImportSessionSweep().catch((e) =>
        console.error("[Cron] Import session sweep failed:", e.message),
      );
    }, IMPORT_SESSION_SWEEP_INTERVAL_MS);
  }, IMPORT_SESSION_SWEEP_DELAY_MS);

  // ── AI batch queue: submit pending + poll/apply results ──────────────────
  // Only when AI_BATCH_ENABLED=true. Submits queued med-side-effects and
  // OPD-parse requests to Anthropic's Message Batches API (50% cheaper, async)
  // and applies results as batches complete. First run 3 min after boot, then
  // every 5 min. With the flag off this is never registered.
  if (BATCH_ENABLED) {
    const BATCH_QUEUE_INTERVAL_MS = 5 * 60 * 1000;
    console.log("[Cron] AI batch queue enabled (submit + poll every 5 min)...");
    setTimeout(
      () => {
        processBatchQueue(BATCH_HANDLERS).catch((e) =>
          console.error("[Cron] Batch queue failed:", e.message),
        );
        batchQueueIntervalId = setInterval(() => {
          processBatchQueue(BATCH_HANDLERS).catch((e) =>
            console.error("[Cron] Batch queue failed:", e.message),
          );
        }, BATCH_QUEUE_INTERVAL_MS);
      },
      3 * 60 * 1000,
    );
  }
}

export function stopCronJobs() {
  giniflowLoopRunning = false;
  if (giniflowLoopTimeoutId) {
    clearTimeout(giniflowLoopTimeoutId);
    giniflowLoopTimeoutId = null;
  }
  triageLoopRunning = false;
  if (triageLoopTimeoutId) {
    clearTimeout(triageLoopTimeoutId);
    triageLoopTimeoutId = null;
  }
  outsideSweepRunning = false;
  if (outsideSweepTimeoutId) {
    clearTimeout(outsideSweepTimeoutId);
    outsideSweepTimeoutId = null;
  }
  labAlertRunning = false;
  if (labAlertTimeoutId) {
    clearTimeout(labAlertTimeoutId);
    labAlertTimeoutId = null;
  }
  if (batchQueueIntervalId) {
    clearInterval(batchQueueIntervalId);
    batchQueueIntervalId = null;
    console.log("[Cron] AI batch queue stopped");
  }
  if (docRecoveryIntervalId) {
    clearInterval(docRecoveryIntervalId);
    docRecoveryIntervalId = null;
    console.log("[Cron] Document recovery stopped");
  }
  if (docClassifyIntervalId) {
    clearInterval(docClassifyIntervalId);
    docClassifyIntervalId = null;
    console.log("[Cron] Document classification stopped");
  }
  if (authTokenCleanupIntervalId) {
    clearInterval(authTokenCleanupIntervalId);
    authTokenCleanupIntervalId = null;
    console.log("[Cron] Auth token cleanup stopped");
  }
  if (importSessionSweepIntervalId) {
    clearInterval(importSessionSweepIntervalId);
    importSessionSweepIntervalId = null;
    console.log("[Cron] Import session sweep stopped");
  }
}
