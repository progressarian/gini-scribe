const RAISED_BY_OUR_SQL = "P0001";

const isRawDatabaseError = (e) =>
  Boolean(e?.severity) && /^[0-9A-Z]{5}$/.test(e?.code ?? "") && e.code !== RAISED_BY_OUR_SQL;

const BUSY_RECORD = {
  status: 409,
  message: "Someone else was updating this record at the same moment. Please try again.",
};
const INVALID_VALUE = {
  status: 400,
  message: "A value sent to the server is not valid. Reload the page and try again.",
};
const KNOWN_DATABASE_FAILURES = {
  "40P01": BUSY_RECORD,
  22003: INVALID_VALUE,
  "22P02": INVALID_VALUE,
};

export const knownDatabaseFailure = (e) =>
  isRawDatabaseError(e) && !Number.isInteger(e?.status)
    ? (KNOWN_DATABASE_FAILURES[e.code] ?? null)
    : null;

export function handleError(res, e, context = "Request") {
  console.error(`${context} error:`, e?.message, e?.detail || "", e?.stack || "");

  const known = knownDatabaseFailure(e);
  const status = known
    ? known.status
    : Number.isInteger(e?.status)
      ? e.status
      : Number.isInteger(e?.statusCode)
        ? e.statusCode
        : 500;

  const message =
    known?.message ||
    (isRawDatabaseError(e) &&
      "Something went wrong on the server. Please try again. If it keeps happening, contact an administrator.") ||
    (typeof e?.message === "string" && e.message.trim()) ||
    (typeof e?.detail === "string" && e.detail.trim()) ||
    `${context} failed`;

  res.status(status).json({
    error: message,
    code: e?.code || undefined,
    context,
  });
}
