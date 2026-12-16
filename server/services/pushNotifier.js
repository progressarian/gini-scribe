import pool from "../config/db.js";
import { isPatientBlocked } from "./patientBlockGuard.js";

let firebaseAdmin = null;
let initAttempted = false;

async function getAdmin() {
  if (initAttempted) return firebaseAdmin;
  initAttempted = true;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    console.log("[pushNotifier] FIREBASE_SERVICE_ACCOUNT not set — push disabled");
    return null;
  }
  try {
    const mod = await import("firebase-admin");
    const admin = mod.default || mod;
    if (!admin.apps?.length) {
      const creds = JSON.parse(raw);
      admin.initializeApp({ credential: admin.credential.cert(creds) });
    }
    firebaseAdmin = admin;
    return admin;
  } catch (e) {
    console.warn("[pushNotifier] init failed:", e.message);
    return null;
  }
}

async function fetchTokens(patientId) {
  const { rows } = await pool.query(
    `SELECT fcm_token FROM patient_push_tokens WHERE patient_id = $1`,
    [patientId],
  );
  return rows.map((r) => r.fcm_token);
}

async function pruneToken(token) {
  await pool.query(`DELETE FROM patient_push_tokens WHERE fcm_token = $1`, [token]);
}

// Two kinds of token share patient_push_tokens: native FCM tokens (sent via
// firebase-admin, needs FIREBASE_SERVICE_ACCOUNT) and Expo push tokens from the
// myhealthgenie app (sent via Expo's push API, which holds the FCM/APNs creds
// on EAS — no server secret needed). The column keeps its fcm_token name.
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const isExpoToken = (t) => /^Expo(nent)?PushToken\[.+\]$/.test(t);

async function sendViaExpo(tokens, { title, body, data }) {
  if (!tokens.length) return 0;
  const resp = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(
      tokens.map((to) => ({
        to,
        title,
        body,
        data,
        sound: "default",
        priority: "high",
        channelId: "care-team",
      })),
    ),
  });
  if (!resp.ok) {
    console.warn("[pushNotifier] expo push failed:", resp.status);
    return 0;
  }
  const json = await resp.json().catch(() => ({}));
  const tickets = Array.isArray(json?.data) ? json.data : [];
  let sent = 0;
  await Promise.all(
    tickets.map(async (ticket, i) => {
      if (ticket?.status === "ok") {
        sent += 1;
      } else if (ticket?.details?.error === "DeviceNotRegistered") {
        await pruneToken(tokens[i]).catch(() => {});
      } else {
        console.warn(
          "[pushNotifier] expo ticket error:",
          ticket?.details?.error || ticket?.message,
        );
      }
    }),
  );
  return sent;
}

async function sendViaFirebase(admin, tokens, { title, body, data }) {
  const stringData = Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, v == null ? "" : String(v)]),
  );
  const messaging = admin.messaging();
  let sent = 0;
  await Promise.all(
    tokens.map(async (token) => {
      try {
        await messaging.send({
          token,
          notification: { title, body },
          data: stringData,
        });
        sent += 1;
      } catch (e) {
        const code = e?.errorInfo?.code || e?.code || "";
        if (
          code.includes("registration-token-not-registered") ||
          code.includes("invalid-argument")
        ) {
          await pruneToken(token).catch(() => {});
        } else {
          console.warn("[pushNotifier] send failed:", code || e.message);
        }
      }
    }),
  );
  return sent;
}

export async function sendToPatient(patientId, { title, body, data = {} }) {
  if (!patientId) return { sent: 0, skipped: true };
  if (await isPatientBlocked(patientId)) return { sent: 0, skipped: true, reason: "blocked" };
  const tokens = await fetchTokens(patientId);
  if (tokens.length === 0) return { sent: 0, skipped: true, reason: "no-tokens" };
  const expo = tokens.filter(isExpoToken);
  const native = tokens.filter((t) => !isExpoToken(t));
  const admin = native.length ? await getAdmin() : null;
  const sent =
    (await sendViaExpo(expo, { title, body, data })) +
    (admin ? await sendViaFirebase(admin, native, { title, body, data }) : 0);
  return { sent };
}

export async function sendDoseDecisionNotification(patientId, payload) {
  const { kind, medicationName, finalDose, doctorNote, rejectReason, requestId } = payload || {};
  if (!kind) return { sent: 0, skipped: true };
  const title =
    kind === "approved"
      ? "Dose change approved"
      : kind === "rejected"
        ? "Dose change rejected"
        : "Dose change updated";
  const med = medicationName || "your medication";
  const body =
    kind === "approved"
      ? `${med} dose is now ${finalDose}.${doctorNote ? ` ${doctorNote}` : ""}`
      : kind === "rejected"
        ? `${med}: ${rejectReason || "Doctor declined the change."}`
        : `Update on ${med}.`;
  return sendToPatient(patientId, {
    title,
    body,
    data: { kind: "dose_change", status: kind, requestId, medicationName: med },
  });
}
