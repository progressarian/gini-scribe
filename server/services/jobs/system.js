import { queueEnabled, queuePrefix } from "../../config/queue.js";
import { queueClient, queueReady } from "./index.js";

const HEARTBEAT_TTL_SECONDS = 300;

const heartbeatKey = () => `${queuePrefix()}:worker:heartbeat`;

export async function recordWorkerHeartbeat() {
  const at = new Date().toISOString();
  await queueClient().set(heartbeatKey(), at, "EX", HEARTBEAT_TTL_SECONDS);
  return { at };
}

export async function queueStatus() {
  if (!queueEnabled()) return { status: "disabled" };
  try {
    const client = await queueReady();
    const pong = await client.ping();
    const workerSeenAt = await client.get(heartbeatKey());
    return { status: pong === "PONG" ? "connected" : "error", workerSeenAt };
  } catch {
    return { status: "unreachable" };
  }
}
