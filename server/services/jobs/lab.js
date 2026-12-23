import { cronPool } from "../../config/db.js";
import {
  processIntake,
  recordFailure,
  reresolveUnmatched,
  sweepIntake,
} from "../labBridge/process.js";
import { autoRetryFailed } from "../labBridge/messages.js";
import { applyImport } from "../labBridge/admin/codes.js";
import { monitorBridges } from "../labBridge/monitor.js";

export async function processIntakeJob(job) {
  try {
    return await processIntake(job.data.intakeId, cronPool);
  } catch (error) {
    await recordFailure(job.data.intakeId, error, cronPool);
    throw error;
  }
}

export const reresolveJob = (job) =>
  reresolveUnmatched({ modelId: job.data?.modelId ?? null }, cronPool);

export const sweepJob = async () => ({
  ...(await sweepIntake(cronPool)),
  retried: await autoRetryFailed(cronPool),
});

export const importJob = (job) =>
  applyImport(
    job.data.modelId,
    job.data.rows,
    job.data.actorId,
    { onBatch: (progress) => job.updateProgress(progress) },
    cronPool,
  );

export const monitorJob = () => monitorBridges(cronPool);
