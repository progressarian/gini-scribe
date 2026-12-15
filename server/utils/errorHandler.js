const RAISED_BY_OUR_SQL = "P0001";

const isRawDatabaseError = (e) =>
  Boolean(e?.severity) && /^[0-9A-Z]{5}$/.test(e?.code ?? "") && e.code !== RAISED_BY_OUR_SQL;

export function handleError(res, e, context = "Request") {
  console.error(`${context} error:`, e?.message, e?.detail || "", e?.stack || "");

  const status = Number.isInteger(e?.status)
    ? e.status
    : Number.isInteger(e?.statusCode)
      ? e.statusCode
      : 500;

  const message =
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
