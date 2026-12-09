import { cronPool } from "../../config/db.js";
import { CRON_LOCK_KEYS, tryAcquireCronLock } from "./lowPriority.js";
import { runRateEndingSweep } from "../billing/rateEndingAlerts.js";

const TICK_MS = 3 * 60 * 60 * 1000;
const FIRST_RUN_MS = 3 * 60 * 1000;

let timer = null;

const enabled = () => process.env.RATE_ENDING_ALERTS !== "0";

async function tick() {
  const release = await tryAcquireCronLock(
    "rate-ending-sweep",
    CRON_LOCK_KEYS.RATE_ENDING_SWEEP,
  ).catch(() => null);
  try {
    if (release) {
      const result = await runRateEndingSweep(cronPool);
      console.log(`[Rate Ending] ${JSON.stringify(result)}`);
    }
  } catch (e) {
    console.error("[Rate Ending] sweep failed:", e.message);
  } finally {
    if (release) await release();
    if (timer) timer = setTimeout(tick, TICK_MS);
  }
}

export function startRateEndingCron() {
  if (!enabled() || timer) return;
  timer = setTimeout(tick, FIRST_RUN_MS);
  console.log("[Rate Ending] sweep every 3 h");
}

export function stopRateEndingCron() {
  if (timer) clearTimeout(timer);
  timer = null;
}
