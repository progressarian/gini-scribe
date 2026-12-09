const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function parseSyncHours(raw) {
  const match = String(raw ?? "7-20")
    .trim()
    .match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (start >= end || start < 0 || end > 24 || (start === 0 && end === 24)) return null;
  return { start, end };
}

export const SYNC_HOURS = parseSyncHours(process.env.HEALTHRAY_SYNC_HOURS);

export function msUntilSyncHours(now = Date.now()) {
  if (!SYNC_HOURS) return 0;
  const msIntoIstDay = (((now + IST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  const startMs = SYNC_HOURS.start * HOUR_MS;
  const endMs = SYNC_HOURS.end * HOUR_MS;
  if (msIntoIstDay >= startMs && msIntoIstDay < endMs) return 0;
  return (startMs - msIntoIstDay + DAY_MS) % DAY_MS;
}

export function describeSyncHours() {
  if (!SYNC_HOURS) return "all day";
  const pad = (h) => `${String(h).padStart(2, "0")}:00`;
  return `${pad(SYNC_HOURS.start)}–${pad(SYNC_HOURS.end)} IST`;
}

export function assertWithinSyncHours() {
  const waitMs = msUntilSyncHours();
  if (!waitMs) return;
  throw Object.assign(
    new Error(
      `HealthRay sync is paused outside ${describeSyncHours()} — resumes in ~${Math.round(waitMs / 60000)}min`,
    ),
    { healthrayBlocked: true, outsideSyncHours: true },
  );
}
