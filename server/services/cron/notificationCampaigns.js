import { cronPool } from "../../config/db.js";
import { runDueCampaigns } from "../patientApp/campaigns.js";
import { CRON_LOCK_KEYS, tryAcquireCronLock } from "./lowPriority.js";

// "Send now" is a campaign due now, so this is also how long staff wait.
const TICK_MS = 15 * 1000;
const DUE = `SELECT 1 FROM app_notification_campaigns
              WHERE status = 'sending' OR (status = 'scheduled' AND scheduled_at <= NOW()) LIMIT 1`;

let timer = null;

async function tick() {
  let release = null;
  try {
    // Cheap look first, so the lock is taken only when there is something to send.
    if ((await cronPool.query(DUE)).rowCount) {
      release = await tryAcquireCronLock(
        "notification-campaigns",
        CRON_LOCK_KEYS.NOTIFICATION_CAMPAIGNS,
      );
      if (release) {
        const count = await runDueCampaigns(cronPool);
        console.log(`[App messages] handled ${count}`);
      }
    }
  } catch (e) {
    console.error("[App messages] check failed:", e.message);
  } finally {
    if (release) await release();
    if (timer) timer = setTimeout(tick, TICK_MS);
  }
}

export function startNotificationCampaignsCron() {
  if (timer) return;
  timer = setTimeout(tick, TICK_MS);
  console.log("[App messages] checking every 15 s");
}

export function stopNotificationCampaignsCron() {
  if (timer) clearTimeout(timer);
  timer = null;
}
