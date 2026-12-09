import { queueEnabled } from "../../config/queue.js";
import { closeQueues, registerWorker, scheduleEvery } from "./index.js";
import { JOBS, QUEUES } from "./queues.js";
import { recordWorkerHeartbeat } from "./system.js";

const HEARTBEAT_EVERY_MS = 60000;
const SCHEDULE_RETRY_MS = 30000;

let scheduleTimer = null;
let stopped = false;

const PROCESSORS = Object.freeze({
  [QUEUES.SYSTEM]: {
    [JOBS.WORKER_HEARTBEAT]: () => recordWorkerHeartbeat(),
  },
});

const SCHEDULES = Object.freeze([
  { queue: QUEUES.SYSTEM, job: JOBS.WORKER_HEARTBEAT, everyMs: HEARTBEAT_EVERY_MS },
]);

async function applySchedules() {
  if (stopped) return;
  try {
    await Promise.all(SCHEDULES.map((s) => scheduleEvery(s.queue, s.job, s.everyMs)));
    console.log(`[Queue] ${SCHEDULES.length} repeating job(s) scheduled`);
  } catch (error) {
    console.error("[Queue] scheduling failed, retrying:", error.message);
    scheduleTimer = setTimeout(applySchedules, SCHEDULE_RETRY_MS);
  }
}

export function startJobWorkers() {
  if (!queueEnabled()) {
    console.warn("⚠️  Background queue disabled — set VALKEY_URL to enable job workers");
    return false;
  }
  stopped = false;
  for (const [queue, processors] of Object.entries(PROCESSORS)) registerWorker(queue, processors);
  applySchedules();
  console.log(`✅ Job workers started: ${Object.keys(PROCESSORS).join(", ")}`);
  return true;
}

export async function stopJobWorkers() {
  stopped = true;
  clearTimeout(scheduleTimer);
  await closeQueues();
}
