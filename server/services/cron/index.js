import {
  syncTodayWalkingAppointments,
  syncWalkingAppointments,
  syncWalkingAppointmentsByDate,
  syncDateRange,
  getRangeSyncStatus,
  runDailyOpdBackfill,
  runStuckStatusRecovery,
  runMissingMedsRecovery,
  forceResyncDate,
  syncAppointmentStatuses,
} from "./healthraySync.js";
import { manualFloor, labCaseListOnly, machineCaseListOnly } from "../../../shared/manualFloor.js";
import {
  runLabSync,
  retryPendingLabCases,
  retryPartialLabCases,
  runPdfRetryRecovery,
  runBlankLabPdfSweep,
  getLabSyncStatus,
  backfillLabRanges,
  backfillLabPdfs,
} from "./labSync.js";
import { runAuthTokenCleanup } from "./authTokenCleanup.js";
import { runImportSessionSweep } from "./importSessionSweep.js";
import { runDocumentRecovery } from "./documentRecovery.js";
import { runDocumentClassification } from "./documentClassification.js";
import { getLoginCooldownMs } from "../healthray/client.js";
import { msUntilSyncHours, describeSyncHours } from "../healthray/syncHours.js";
import { BATCH_ENABLED, processBatchQueue } from "../batch/batchQueue.js";
import { BATCH_HANDLERS } from "../batch/handlers.js";
import { syncAppointmentsToFlow } from "../giniflow/appointmentSync.js";
import { sweepOutsideStage } from "../giniflow/outsideStage.js";
import { runMachineSync } from "../giniflow/machineSync.js";
import { runRequestedHealthrayRefresh } from "../giniflow/healthrayRefresh.js";
import { autoCategoriseDay } from "../giniflow/triage.js";
import { raiseLabResultAlerts } from "../giniflow/labResultAlerts.js";

// ── Sync intervals ─────────────────────────────────────────────────────────
const RECOVERY_INTERVAL_MS = 15 * 60 * 1000;
const DOC_RECOVERY_INTERVAL_MS = 3 * 60 * 1000;
const DOC_CLASSIFY_INTERVAL_MS = 10 * 60 * 1000;

// HealthRay has no webhook, so we run a continuous loop: each iteration waits
// for the previous sync to finish, then sleeps a short random break (10–15s)
// before starting the next one. This gives near real-time updates without
// stacking concurrent runs.
// Full enrichment sync re-fans-out to every doctor AND re-fetches clinical
// notes — by far the largest request load. It buys nothing to run this every
// 10–15s (enrichment doesn't change that fast), and that cadence was the
// dominant trigger of the WAF 403 IP-block. 2–3 min keeps data fresh at a
// fraction of the volume; the tight status loop below still gives near-real-time
// status/checkout updates.
const HEALTHRAY_LOOP_MIN_BREAK_MS = 120 * 1000;
const HEALTHRAY_LOOP_MAX_BREAK_MS = 180 * 1000;

// Status-only loop runs much tighter (~10s) so checkout / engaged / waiting
// transitions surface in near real-time and the prescription PDF gets pulled
// the moment HealthRay flips an appointment to checkout. Status sync only
// hits the appointment-list endpoint per doctor (no clinical fetch / no AI),
// so the cost is small.
const STATUS_LOOP_MIN_BREAK_MS = 30 * 1000;
const STATUS_LOOP_MAX_BREAK_MS = 45 * 1000;

// Lab sync runs the same continuous-loop pattern, on a 2–3 min break. Lab cases
// trickle in over the day (not second-by-second), and each run does real I/O —
// fetch list + per-case detail + PDF download + Supabase upload. The old 30–40s
// cadence meant near-continuous traffic to labapi.healthray.com from the
// server's own IP, which reads as bot/scrape volume and repeatedly trips
// HealthRay's WAF into a 403 IP-block (see the Lab Auth breaker). A few-minute
// cadence keeps data fresh at a fraction of the request volume. Env-tunable so
// ops can dial it further without a redeploy while there's no static-IP proxy
// (the permanent fix — HEALTHRAY_PROXY_URL — is not yet provisioned).
// Gini Flow's appointment sync reads our own Postgres, never HealthRay, so it is
// not subject to the WAF rate limit that keeps the HealthRay loop at 2–3 minutes.
// 30s keeps the floor board within one HealthRay poll of the truth.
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
const MACHINE_LOOP_BREAK_MS = Number(process.env.GINIFLOW_MACHINE_BREAK_MS) || 90 * 1000;

const LAB_LOOP_MIN_BREAK_MS = Number(process.env.LAB_LOOP_MIN_BREAK_MS) || 120 * 1000;
const LAB_LOOP_MAX_BREAK_MS = Number(process.env.LAB_LOOP_MAX_BREAK_MS) || 180 * 1000;

// Partial-results recovery: same continuous-loop pattern, on a 3–4 min break.
// This loop re-polls a whole batch of "Gini Lab Partial" cases (one case_detail
// fetch each) every tick, so it was the single largest driver of WAF-tripping
// request volume at the old 30–40s cadence. Partial panels finalise over
// hours/minutes, not seconds, so a few-minute cadence still surfaces newly-ready
// panels promptly while slashing traffic. Env-tunable (same rationale as above).
const PARTIAL_LOOP_MIN_BREAK_MS = Number(process.env.PARTIAL_LOOP_MIN_BREAK_MS) || 180 * 1000;
const PARTIAL_LOOP_MAX_BREAK_MS = Number(process.env.PARTIAL_LOOP_MAX_BREAK_MS) || 240 * 1000;

let healthrayLoopRunning = false;
let healthrayLoopTimeoutId = null;
let statusLoopRunning = false;
let statusLoopTimeoutId = null;
let labLoopRunning = false;
let labLoopTimeoutId = null;
let partialLoopRunning = false;
let partialLoopTimeoutId = null;

// Max wall-clock a single loop iteration may take before we assume it hung and
// reschedule anyway. Without this, one stuck run (e.g. a DB query with no
// server-side timeout blocked on a row lock held by another cron job) silently
// kills the self-rescheduling loop forever — the next run is only scheduled
// after the await settles, so a run that never settles ends the loop until a
// worker restart. Budgets sit well above normal runtimes (status ~13s, full
// sync ~130s) so legitimate runs are never cut short. The per-sync in-flight
// guard (syncInFlight / statusSyncInFlight / status.isRunning / cron advisory
// lock) keeps a rescheduled tick from running concurrently with the lingering
// one until it finally settles (statement_timeout guarantees it eventually does).
const STATUS_WATCHDOG_MS = 60 * 1000;
const HEALTHRAY_WATCHDOG_MS = 5 * 60 * 1000;
const LAB_WATCHDOG_MS = 5 * 60 * 1000;
const PARTIAL_WATCHDOG_MS = 3 * 60 * 1000;

// Race a loop iteration against a max-runtime timeout so the loop always
// reschedules even if the awaited run never settles. Promise.race does NOT
// cancel the underlying work — the lingering promise resolves/rejects on its
// own later — it only unblocks the loop so the next tick can fire.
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

const syncHoursPausedLogged = new Set();

function pausedForSyncHours(label, reschedule) {
  const waitMs = msUntilSyncHours();
  if (!waitMs) {
    syncHoursPausedLogged.delete(label);
    return false;
  }
  if (!syncHoursPausedLogged.has(label)) {
    syncHoursPausedLogged.add(label);
    console.log(
      `[Cron] ${label} paused outside ${describeSyncHours()} — resumes in ~${Math.round(waitMs / 60000)}min`,
    );
  }
  reschedule(waitMs);
  return true;
}

function todayISTDate() {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().split("T")[0];
}

function scheduleNextStatusSync(delayMs) {
  if (!statusLoopRunning) return;
  statusLoopTimeoutId = setTimeout(async () => {
    statusLoopTimeoutId = null;
    if (!statusLoopRunning) return;
    if (pausedForSyncHours("Status sync", scheduleNextStatusSync)) return;
    const startedAt = Date.now();
    try {
      await withWatchdog(
        syncAppointmentStatuses(todayISTDate()),
        STATUS_WATCHDOG_MS,
        "Status sync",
      );
    } catch (e) {
      console.error("[Cron] Status sync failed:", e.message);
    }
    const elapsed = Date.now() - startedAt;
    let breakMs =
      STATUS_LOOP_MIN_BREAK_MS +
      Math.floor(Math.random() * (STATUS_LOOP_MAX_BREAK_MS - STATUS_LOOP_MIN_BREAK_MS + 1));
    // While HealthRay has us blocked, wait out the cooldown instead of poking
    // its endpoints every ~10s and sustaining the 403 block.
    breakMs = Math.max(breakMs, getLoginCooldownMs());
    if (elapsed > 5000) {
      console.log(
        `[Cron] Status sync finished in ${elapsed}ms; next run in ${Math.round(breakMs / 1000)}s`,
      );
    }
    scheduleNextStatusSync(breakMs);
  }, delayMs);
}

function scheduleNextHealthraySync(delayMs) {
  if (!healthrayLoopRunning) return;
  healthrayLoopTimeoutId = setTimeout(async () => {
    healthrayLoopTimeoutId = null;
    if (!healthrayLoopRunning) return;
    if (pausedForSyncHours("HealthRay sync", scheduleNextHealthraySync)) return;
    const startedAt = Date.now();
    try {
      await withWatchdog(syncTodayWalkingAppointments(), HEALTHRAY_WATCHDOG_MS, "HealthRay sync");
    } catch (e) {
      console.error("[Cron] Scheduled sync failed:", e.message);
    }
    const elapsed = Date.now() - startedAt;
    let breakMs =
      HEALTHRAY_LOOP_MIN_BREAK_MS +
      Math.floor(Math.random() * (HEALTHRAY_LOOP_MAX_BREAK_MS - HEALTHRAY_LOOP_MIN_BREAK_MS + 1));
    // While HealthRay has us blocked, wait out the cooldown instead of poking
    // its endpoints every ~10s and sustaining the 403 block.
    breakMs = Math.max(breakMs, getLoginCooldownMs());
    console.log(
      `[Cron] HealthRay sync finished in ${elapsed}ms; next run in ${Math.round(breakMs / 1000)}s`,
    );
    scheduleNextHealthraySync(breakMs);
  }, delayMs);
}

function scheduleNextPartialRetry(delayMs) {
  if (!partialLoopRunning) return;
  partialLoopTimeoutId = setTimeout(async () => {
    partialLoopTimeoutId = null;
    if (!partialLoopRunning) return;
    if (pausedForSyncHours("Lab partial retry", scheduleNextPartialRetry)) return;
    const startedAt = Date.now();
    try {
      await withWatchdog(retryPartialLabCases(), PARTIAL_WATCHDOG_MS, "Lab partial retry");
    } catch (e) {
      console.error("[Cron] Lab partial retry failed:", e.message);
    }
    const elapsed = Date.now() - startedAt;
    const breakMs =
      PARTIAL_LOOP_MIN_BREAK_MS +
      Math.floor(Math.random() * (PARTIAL_LOOP_MAX_BREAK_MS - PARTIAL_LOOP_MIN_BREAK_MS + 1));
    console.log(
      `[Cron] Lab partial retry finished in ${elapsed}ms; next run in ${Math.round(breakMs / 1000)}s`,
    );
    scheduleNextPartialRetry(breakMs);
  }, delayMs);
}

function scheduleNextLabSync(delayMs) {
  if (!labLoopRunning) return;
  labLoopTimeoutId = setTimeout(async () => {
    labLoopTimeoutId = null;
    if (!labLoopRunning) return;
    if (pausedForSyncHours("Lab sync", scheduleNextLabSync)) return;
    const startedAt = Date.now();
    try {
      await withWatchdog(
        runLabSync(undefined, { listOnly: labCaseListOnly() }),
        LAB_WATCHDOG_MS,
        "Lab sync",
      );
    } catch (e) {
      console.error("[Cron] Lab sync failed:", e.message);
    }
    const elapsed = Date.now() - startedAt;
    const breakMs =
      LAB_LOOP_MIN_BREAK_MS +
      Math.floor(Math.random() * (LAB_LOOP_MAX_BREAK_MS - LAB_LOOP_MIN_BREAK_MS + 1));
    console.log(
      `[Cron] Lab sync finished in ${elapsed}ms; next run in ${Math.round(breakMs / 1000)}s`,
    );
    scheduleNextLabSync(breakMs);
  }, delayMs);
}

let machineLoopRunning = false;
let machineLoopTimeoutId = null;

const REFRESH_POLL_MS = Number(process.env.RECEPTION_REFRESH_POLL_MS) || 10 * 1000;
let refreshLoopRunning = false;
let refreshLoopTimeoutId = null;

function scheduleNextReceptionRefresh(delayMs) {
  if (!refreshLoopRunning) return;
  refreshLoopTimeoutId = setTimeout(async () => {
    refreshLoopTimeoutId = null;
    if (!refreshLoopRunning) return;
    try {
      const r = await runRequestedHealthrayRefresh({
        syncToday: () =>
          withWatchdog(syncTodayWalkingAppointments(), HEALTHRAY_WATCHDOG_MS, "Reception refresh"),
        syncFlow: () => syncAppointmentsToFlow({ reuseRecent: false }),
      });
      if (r) console.log(`[Cron] Reception HealthRay refresh: ${JSON.stringify(r)}`);
    } catch (e) {
      console.error("[Cron] Reception HealthRay refresh failed:", e.message);
    }
    scheduleNextReceptionRefresh(REFRESH_POLL_MS);
  }, delayMs);
}

function scheduleNextMachineSync(delayMs) {
  if (!machineLoopRunning) return;
  machineLoopTimeoutId = setTimeout(async () => {
    machineLoopTimeoutId = null;
    if (!machineLoopRunning) return;
    try {
      const r = await runMachineSync();
      if (r.raised) {
        console.log(
          `[Cron] Machine case list: raised ${r.raised} order(s) from ${r.scanned} visit(s)`,
        );
      }
    } catch (e) {
      console.error("[Cron] Machine case list failed:", e.message);
    }
    scheduleNextMachineSync(MACHINE_LOOP_BREAK_MS);
  }, delayMs);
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

let recoveryIntervalId = null;
let dailyBackfillIntervalId = null;
let stuckStatusIntervalId = null;
let docRecoveryIntervalId = null;
let docClassifyIntervalId = null;
let missingMedsIntervalId = null;
let pdfRetryIntervalId = null;
let blankSweepIntervalId = null;
let batchQueueIntervalId = null;
let authTokenCleanupIntervalId = null;
let importSessionSweepIntervalId = null;

export function startCronJobs() {
  if (!process.env.HEALTHRAY_MOBILE && !process.env.HEALTHRAY_SESSION) {
    console.log("[Cron] HealthRay credentials not set — walking appointment sync disabled");
  } else {
    console.log(
      `[Cron] Starting walking appointment sync (continuous loop, ${HEALTHRAY_LOOP_MIN_BREAK_MS / 1000}–${HEALTHRAY_LOOP_MAX_BREAK_MS / 1000}s break between runs)...`,
    );

    healthrayLoopRunning = true;
    refreshLoopRunning = true;
    scheduleNextReceptionRefresh(REFRESH_POLL_MS);

    // Run initial full sync on startup, then enter the continuous today-sync loop
    (async () => {
      try {
        if (!msUntilSyncHours()) await syncWalkingAppointments();
      } catch (e) {
        console.error("[Cron] Initial sync failed:", e.message);
      }
      scheduleNextHealthraySync(0);
    })();
  }

  // ── Real-time status sync (continuous loop, 10–12s break) ────────────────
  // Cheap loop that pulls only the appointment list per doctor for today and
  // mirrors HealthRay's status onto our rows. When status flips to checkout
  // we proactively pull the prescription PDF in the same tick so the row can
  // promote to `seen` immediately. Independent of the heavy enrichment loop
  // above, so a slow AI parse never blocks status updates.
  if (process.env.HEALTHRAY_MOBILE || process.env.HEALTHRAY_SESSION) {
    console.log(
      `[Cron] Starting HealthRay status sync (continuous loop, ${STATUS_LOOP_MIN_BREAK_MS / 1000}–${STATUS_LOOP_MAX_BREAK_MS / 1000}s break)...`,
    );
    if (manualFloor()) {
      console.log("[Cron] HealthRay status mirroring OFF — the floor moves its own patients");
    } else {
      statusLoopRunning = true;
      scheduleNextStatusSync(5_000); // 5s after boot — let initial full sync start first
    }
  }

  // ── Lab HealthRay sync (continuous loop, 30–40s break between runs) ──────
  // Same pattern as the HealthRay appointment loop: each iteration awaits
  // the previous run, then sleeps a short randomized break before kicking
  // off the next one. This avoids stacked runs and keeps lab cases /
  // results / PDFs flowing in near real-time without depending on a fixed
  // timer that can drift behind a long-running sync.
  console.log(
    `[Cron] Starting lab sync (continuous loop, ${LAB_LOOP_MIN_BREAK_MS / 1000}–${LAB_LOOP_MAX_BREAK_MS / 1000}s break between runs)...`,
  );

  // The lab's own record is the floor's: results and report PDFs come from
  // somebody at a bench pressing a button (38-MANUAL-FLOOR-PLAN.md). But the
  // Chief and the consultants order their tests in HealthRay, so the case LIST
  // still syncs — otherwise those patients reach no bench at all
  // (39-HYBRID-FLOOR-PLAN.md §15).
  if (labCaseListOnly()) {
    console.log(
      "[Cron] Lab sync LIST ONLY — HealthRay says who needs a test; the bench records every step",
    );
    labLoopRunning = true;
    scheduleNextLabSync(0);
  } else if (manualFloor()) {
    console.log("[Cron] Lab HealthRay sync OFF — Scribe is the system of record");
  } else {
    labLoopRunning = true;
    scheduleNextLabSync(0);
  }

  // Gini Flow floor board. Reads the appointments table the HealthRay loop
  // maintains; writes only giniflow_* — it never touches the older flow_* module.
  if (process.env.GINIFLOW_SYNC_DISABLED === "1") {
    console.log("[Cron] Gini Flow appointment sync disabled by GINIFLOW_SYNC_DISABLED");
  } else {
    giniflowLoopRunning = true;
    scheduleNextGiniflowSync(5_000);
    console.log(
      `[Cron] Gini Flow appointment sync every ${Math.round(GINIFLOW_LOOP_BREAK_MS / 1000)}s`,
    );
    if (machineCaseListOnly()) {
      machineLoopRunning = true;
      scheduleNextMachineSync(15_000);
      console.log(
        `[Cron] Machine case list ON — HealthRay says who was billed for a machine test; the technician records every step (every ${Math.round(MACHINE_LOOP_BREAK_MS / 1000)}s)`,
      );
    } else {
      console.log("[Cron] Machine case list OFF by SCRIBE_MACHINE_CASE_LIST=0");
    }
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

  // Recovery job every 15 min. Behind the flag with the sync it recovers: a
  // retry is the same write arriving late, and a case left pending the day the
  // floor took over is not a case the floor wants finished for it.
  if (manualFloor()) {
    console.log("[Cron] Lab pending-case recovery OFF — the bench files its own results");
  } else {
    recoveryIntervalId = setInterval(() => {
      retryPendingLabCases().catch((e) => console.error("[Cron] Lab recovery failed:", e.message));
    }, RECOVERY_INTERVAL_MS);
  }

  // ── Partial-results recovery (continuous loop, 30–40s break) ─────────────
  // Picks up lab cases stuck at "Gini Lab Partial" (results_synced=TRUE but
  // HealthRay hasn't stamped reported_on yet) and re-polls detail in a
  // continuous loop with a 30–40s break between runs — same pattern as
  // runLabSync / HealthRay sync. Per-row throttle inside getPartialLabCases
  // (30s on last_retry_at) keeps each case to ~one fetch per loop tick.
  // Distinct from retryPendingLabCases (which only handles results_synced=FALSE).
  console.log(
    `[Cron] Starting lab partial-results recovery (continuous loop, ${PARTIAL_LOOP_MIN_BREAK_MS / 1000}–${PARTIAL_LOOP_MAX_BREAK_MS / 1000}s break)...`,
  );
  if (manualFloor()) {
    console.log("[Cron] Partial-results recovery OFF — no results arrive from HealthRay");
  } else {
    partialLoopRunning = true;
  }
  scheduleNextPartialRetry(0);

  // ── Lab PDF retry recovery ────────────────────────────────────────────────
  // Picks up lab cases whose PDF backoff window (pdf_next_attempt_at) has
  // elapsed and re-attempts the download. Per-case backoff is 30–40 min after
  // the first failure, then every 4 h for up to 3 days. We only need to wake
  // up often enough to catch the shortest window — every 15 min is plenty.
  const PDF_RETRY_INTERVAL_MS = 15 * 60 * 1000;
  if (manualFloor()) {
    console.log("[Cron] Lab PDF retry OFF — report PDFs are uploaded at the bench");
  } else {
    console.log("[Cron] Starting lab PDF retry recovery (every 15 min)...");
    setTimeout(
      () => {
        runPdfRetryRecovery().catch((e) =>
          console.error("[Cron] Lab PDF retry failed:", e.message),
        );
        pdfRetryIntervalId = setInterval(() => {
          runPdfRetryRecovery().catch((e) =>
            console.error("[Cron] Lab PDF retry failed:", e.message),
          );
        }, PDF_RETRY_INTERVAL_MS);
      },
      5 * 60 * 1000,
    ); // start 5 min after boot to let the regular sync settle
  }

  // ── Blank-PDF safety-net sweep ───────────────────────────────────────────
  // Every 30 min, re-checks stored lab PDFs that are at least 2 hours old.
  // If a stored file is still the placeholder template, clears it so the
  // PDF-retry cron will re-download the real report. The 2-hour age is
  // enforced inside sweepBlankStoredLabPdfs, so this interval just needs to
  // be small enough to keep latency on the safety net low.
  const BLANK_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
  if (manualFloor()) {
    console.log("[Cron] Blank lab PDF sweep OFF — nothing re-downloads a report from HealthRay");
  } else {
    console.log("[Cron] Starting blank lab PDF sweep (every 30 min, 2h age threshold)...");
    setTimeout(
      () => {
        runBlankLabPdfSweep().catch((e) =>
          console.error("[Cron] Blank lab PDF sweep failed:", e.message),
        );
        blankSweepIntervalId = setInterval(() => {
          runBlankLabPdfSweep().catch((e) =>
            console.error("[Cron] Blank lab PDF sweep failed:", e.message),
          );
        }, BLANK_SWEEP_INTERVAL_MS);
      },
      7 * 60 * 1000, // start 7 min after boot, offset from PDF retry (5 min)
    );
  }

  // ── Daily OPD re-parse: fixes diagnoses + medicines for today's patients ──
  // Runs 30 min after startup (lets initial sync settle), then every 24 hours.
  // Re-parses clinical notes to correct stale "Absent" diagnoses in JSONB.
  const DAILY_BACKFILL_DELAY_MS = 30 * 60 * 1000; // 30 min initial delay
  const DAILY_BACKFILL_INTERVAL_MS = 24 * 60 * 60 * 1000; // every 24 hours
  setTimeout(() => {
    runDailyOpdBackfill().catch((e) =>
      console.error("[Cron] Daily OPD backfill failed:", e.message),
    );
    dailyBackfillIntervalId = setInterval(() => {
      runDailyOpdBackfill().catch((e) =>
        console.error("[Cron] Daily OPD backfill failed:", e.message),
      );
    }, DAILY_BACKFILL_INTERVAL_MS);
  }, DAILY_BACKFILL_DELAY_MS);

  // ── Stuck-status recovery: appointments enriched but never marked 'seen' ──
  // Window defaults to 5 days, override via STUCK_STATUS_WINDOW_DAYS.
  // Runs 2 min after startup, then every 30 min.
  const STUCK_STATUS_DELAY_MS = 2 * 60 * 1000;
  const STUCK_STATUS_INTERVAL_MS = 30 * 60 * 1000;
  setTimeout(() => {
    runStuckStatusRecovery().catch((e) =>
      console.error("[Cron] Stuck status recovery failed:", e.message),
    );
    stuckStatusIntervalId = setInterval(() => {
      runStuckStatusRecovery().catch((e) =>
        console.error("[Cron] Stuck status recovery failed:", e.message),
      );
    }, STUCK_STATUS_INTERVAL_MS);
  }, STUCK_STATUS_DELAY_MS);

  // ── Missing medications recovery ───────────────────────────────────────
  // Detects patients with an upcoming appointment whose latest HealthRay
  // prescription has zero active healthray-tagged rows in `medications` and
  // re-runs the chronological sync. First run 10 min after startup, then hourly.
  const MISSING_MEDS_DELAY_MS = 10 * 60 * 1000;
  const MISSING_MEDS_INTERVAL_MS = 60 * 60 * 1000;
  setTimeout(() => {
    runMissingMedsRecovery().catch((e) =>
      console.error("[Cron] Missing meds recovery failed:", e.message),
    );
    missingMedsIntervalId = setInterval(() => {
      runMissingMedsRecovery().catch((e) =>
        console.error("[Cron] Missing meds recovery failed:", e.message),
      );
    }, MISSING_MEDS_INTERVAL_MS);
  }, MISSING_MEDS_DELAY_MS);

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
      runDocumentClassification().catch((e) =>
        console.error("[Cron] Document classification failed:", e.message),
      );
      docClassifyIntervalId = setInterval(() => {
        runDocumentClassification().catch((e) =>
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
    authTokenCleanupIntervalId = setInterval(() => {
      runAuthTokenCleanup().catch((e) =>
        console.error("[Cron] Auth token cleanup failed:", e.message),
      );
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
  refreshLoopRunning = false;
  if (refreshLoopTimeoutId) {
    clearTimeout(refreshLoopTimeoutId);
    refreshLoopTimeoutId = null;
  }
  machineLoopRunning = false;
  if (machineLoopTimeoutId) {
    clearTimeout(machineLoopTimeoutId);
    machineLoopTimeoutId = null;
  }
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
  if (healthrayLoopRunning || healthrayLoopTimeoutId) {
    healthrayLoopRunning = false;
    if (healthrayLoopTimeoutId) {
      clearTimeout(healthrayLoopTimeoutId);
      healthrayLoopTimeoutId = null;
    }
    console.log("[Cron] Walking appointment sync stopped");
  }
  if (statusLoopRunning || statusLoopTimeoutId) {
    statusLoopRunning = false;
    if (statusLoopTimeoutId) {
      clearTimeout(statusLoopTimeoutId);
      statusLoopTimeoutId = null;
    }
    console.log("[Cron] Status sync stopped");
  }
  if (labLoopRunning) {
    labLoopRunning = false;
    if (labLoopTimeoutId) {
      clearTimeout(labLoopTimeoutId);
      labLoopTimeoutId = null;
    }
    console.log("[Cron] Lab sync loop stopped");
  }
  if (recoveryIntervalId) {
    clearInterval(recoveryIntervalId);
    recoveryIntervalId = null;
    console.log("[Cron] Lab recovery stopped");
  }
  if (dailyBackfillIntervalId) {
    clearInterval(dailyBackfillIntervalId);
    dailyBackfillIntervalId = null;
    console.log("[Cron] Daily OPD backfill stopped");
  }
  if (batchQueueIntervalId) {
    clearInterval(batchQueueIntervalId);
    batchQueueIntervalId = null;
    console.log("[Cron] AI batch queue stopped");
  }
  if (stuckStatusIntervalId) {
    clearInterval(stuckStatusIntervalId);
    stuckStatusIntervalId = null;
    console.log("[Cron] Stuck status recovery stopped");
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
  if (missingMedsIntervalId) {
    clearInterval(missingMedsIntervalId);
    missingMedsIntervalId = null;
    console.log("[Cron] Missing meds recovery stopped");
  }
  if (pdfRetryIntervalId) {
    clearInterval(pdfRetryIntervalId);
    pdfRetryIntervalId = null;
    console.log("[Cron] Lab PDF retry recovery stopped");
  }
  if (blankSweepIntervalId) {
    clearInterval(blankSweepIntervalId);
    blankSweepIntervalId = null;
    console.log("[Cron] Blank lab PDF sweep stopped");
  }
  if (partialLoopRunning) {
    partialLoopRunning = false;
    if (partialLoopTimeoutId) {
      clearTimeout(partialLoopTimeoutId);
      partialLoopTimeoutId = null;
    }
    console.log("[Cron] Lab partial-results recovery stopped");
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

// Manual trigger exports
export {
  syncWalkingAppointments,
  syncTodayWalkingAppointments,
  syncWalkingAppointmentsByDate,
  syncDateRange,
  getRangeSyncStatus,
  runLabSync,
  getLabSyncStatus,
  backfillLabRanges,
  backfillLabPdfs,
  runPdfRetryRecovery,
  runBlankLabPdfSweep,
  retryPartialLabCases,
  runDailyOpdBackfill,
  runStuckStatusRecovery,
  runMissingMedsRecovery,
  runDocumentRecovery,
  runDocumentClassification,
  forceResyncDate,
  syncAppointmentStatuses,
  runAuthTokenCleanup,
  runImportSessionSweep,
};
