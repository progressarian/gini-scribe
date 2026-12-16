const MINUTE_MS = 60_000;
const DEFAULT_EVERY_MIN = 15;
const FASTEST_MIN = 5;
const SLOWEST_MIN = 120;
const STALE_GRACE_MIN = 5;

export function parseSyncEveryMin(raw) {
  const minutes = Number(String(raw ?? "").trim() || DEFAULT_EVERY_MIN);
  const valid = Number.isInteger(minutes) && minutes >= FASTEST_MIN && minutes <= SLOWEST_MIN;
  return valid ? minutes : DEFAULT_EVERY_MIN;
}

export const SYNC_EVERY_MIN = parseSyncEveryMin(process.env.HEALTHRAY_SYNC_EVERY_MIN);
export const SYNC_EVERY_MS = SYNC_EVERY_MIN * MINUTE_MS;
export const SYNC_RECENT_MS = (SYNC_EVERY_MIN + STALE_GRACE_MIN) * MINUTE_MS;
export const SYNC_STALE_MIN = SYNC_EVERY_MIN * 2 + STALE_GRACE_MIN;
export const SYNC_STALE_MS = SYNC_STALE_MIN * MINUTE_MS;
