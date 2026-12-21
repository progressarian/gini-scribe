import jwt from "jsonwebtoken";

const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CHANNEL_ID = "care-team";
const REFRESH_EARLY_MS = 60_000;
const TIMEOUT_MS = 5000;

let warned = false;
let access = { token: null, expiresAt: 0, account: null };

function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (!raw) return null;
  try {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const account = JSON.parse(json);
    if (!account.project_id || !account.client_email || !account.private_key)
      throw new Error("project_id, client_email or private_key is missing");
    return { ...account, private_key: account.private_key.replace(/\\n/g, "\n") };
  } catch (e) {
    if (!warned) console.warn("[firebase] FIREBASE_SERVICE_ACCOUNT is not usable:", e.message);
    warned = true;
    return null;
  }
}

export const firebaseConfigured = () => serviceAccount() !== null;

async function accessTokenFor(account) {
  if (access.account === account.client_email && Date.now() < access.expiresAt) return access.token;
  const assertion = jwt.sign({ scope: SCOPE }, account.private_key, {
    algorithm: "RS256",
    issuer: account.client_email,
    audience: TOKEN_URL,
    expiresIn: "1h",
  });
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token)
    throw new Error(`Firebase sign-in failed (${res.status} ${json.error || ""})`.trim());
  access = {
    token: json.access_token,
    expiresAt: Date.now() + Number(json.expires_in || 3600) * 1000 - REFRESH_EARLY_MS,
    account: account.client_email,
  };
  return access.token;
}

const textValues = (data) =>
  Object.fromEntries(
    Object.entries(data)
      .filter(([, value]) => value != null)
      .map(([key, value]) => [key, String(value)]),
  );

const isDeadToken = (status, error) =>
  status === 404 || (error?.details || []).some((d) => d.errorCode === "UNREGISTERED");

export async function sendFirebase(tokens, { title, body, data = {} }) {
  const account = tokens.length ? serviceAccount() : null;
  if (!account) return { sent: 0, dead: [] };
  const bearer = await accessTokenFor(account);
  const url = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
  const outcomes = await Promise.all(
    tokens.map(async (token) => {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
          body: JSON.stringify({
            message: {
              token,
              notification: { title, body },
              data: textValues(data),
              android: { priority: "HIGH", notification: { channel_id: CHANNEL_ID } },
            },
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.ok) return "sent";
        const { error } = await res.json().catch(() => ({}));
        if (isDeadToken(res.status, error)) return "dead";
        console.warn("[firebase] send failed:", res.status, error?.status || "");
        return "failed";
      } catch (e) {
        console.warn("[firebase] send failed:", e.message);
        return "failed";
      }
    }),
  );
  return {
    sent: outcomes.filter((o) => o === "sent").length,
    dead: tokens.filter((_, i) => outcomes[i] === "dead"),
  };
}
