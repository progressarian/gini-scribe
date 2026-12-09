import { cronPool } from "../../config/db.js";
import {
  processIntake,
  recordFailure,
  reresolveUnmatched,
  sweepIntake,
} from "../labBridge/process.js";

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

export const sweepJob = () => sweepIntake(cronPool);
