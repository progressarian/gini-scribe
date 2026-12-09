import { bridgeForKey } from "../services/labBridge/keys.js";
import { queueClient, queueReady } from "../services/jobs/index.js";
import { queuePrefix } from "../config/queue.js";

const WINDOW_S = 60;
const LIMIT = Number(process.env.LAB_BRIDGE_RATE_LIMIT) || 600;

async function overLimit(bridgeId) {
  try {
    await queueReady(500);
    const key = `${queuePrefix()}:rl:lab-bridge:${bridgeId}:${Math.floor(Date.now() / 1000 / WINDOW_S)}`;
    const client = queueClient();
    const count = await client.incr(key);
    if (count === 1) await client.expire(key, WINDOW_S * 2);
    return count > LIMIT;
  } catch {
    return false;
  }
}

export async function requireBridge(req, res, next) {
  const started = Date.now();
  try {
    const bridge = await bridgeForKey(req.get("x-bridge-key"));
    if (!bridge) {
      console.warn(`[lab-bridge] refused ${req.method} ${req.path} from ${req.ip}: bad key`);
      return res.status(401).json({ error: "Unknown or revoked bridge key" });
    }
    if (await overLimit(bridge.id)) {
      return res.status(429).json({ error: "Too many requests from this bridge" });
    }
    req.bridge = bridge;
    res.on("finish", () =>
      console.log(
        `[lab-bridge] bridge=${bridge.id} ${req.method} ${req.path} ${res.statusCode} ${Date.now() - started}ms`,
      ),
    );
    next();
  } catch (error) {
    console.error("[lab-bridge] auth failed:", error.message);
    res.status(503).json({ error: "Scribe could not check the bridge key" });
  }
}
