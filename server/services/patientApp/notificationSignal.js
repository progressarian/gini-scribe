import crypto from "node:crypto";
import { SUPABASE_SERVICE_KEY, SUPABASE_URL } from "../../config/storage.js";

const TIMEOUT_MS = 4000;
const BATCH = 100;
export const SIGNAL_EVENT = "changed";

export function signalChannel(patientId) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) return null;
  const name = crypto
    .createHmac("sha256", SUPABASE_SERVICE_KEY)
    .update(`patient-notifications:${patientId}`)
    .digest("hex");
  return `pn-${name}`;
}

async function broadcast(patientIds) {
  const res = await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
    },
    body: JSON.stringify({
      messages: patientIds.map((id) => ({
        topic: signalChannel(id),
        event: SIGNAL_EVENT,
        payload: {},
      })),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
}

export async function signalPatients(patientIds) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) return;
  for (let i = 0; i < patientIds.length; i += BATCH) {
    await broadcast(patientIds.slice(i, i + BATCH)).catch((e) =>
      console.warn("[notifications] live signal failed:", e.message),
    );
  }
}
