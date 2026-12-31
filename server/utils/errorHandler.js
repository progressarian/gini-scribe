import crypto from "node:crypto";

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
const REPEATED_ITEM = {
  status: 409,
  message: "The same item is on this list twice. Remove the repeated one and save again.",
};
const ALREADY_SAVED = {
  status: 409,
  message: "This has already been saved. Reload the page to see it before adding it again.",
};
const STILL_IN_USE = {
  status: 409,
  message: "This can't be removed because other records still use it.",
};
const LINK_GONE = {
  status: 409,
  message:
    "Something this record depends on no longer exists. Reload the page, choose it again and save.",
};
const VALUE_MISSING = {
  status: 400,
  message: "Some required information is missing. Check the form and save again.",
};
const VALUE_NOT_ALLOWED = {
  status: 400,
  message: "One of the values entered isn't allowed here. Check the form and save again.",
};
const TEXT_TOO_LONG = {
  status: 400,
  message: "One of the entries is too long. Shorten it and save again.",
};
const INVALID_DATE = {
  status: 400,
  message: "A date or time entered is not valid. Correct it and save again.",
};
const NUMBER_TOO_LARGE = {
  status: 400,
  message: "A number entered is too large. Correct it and save again.",
};
const TOOK_TOO_LONG = {
  status: 503,
  message:
    "The server took too long to finish this. Wait a minute, check whether it was saved, then try again.",
};
const SERVER_BUSY = {
  status: 503,
  message:
    "The server is busy or a service it needs isn't answering. Wait a minute, check whether it was saved, then try again.",
};

const KNOWN_DATABASE_FAILURES = {
  21000: REPEATED_ITEM,
  22001: TEXT_TOO_LONG,
  22003: NUMBER_TOO_LARGE,
  22007: INVALID_DATE,
  22008: INVALID_DATE,
  "22P02": INVALID_VALUE,
  23502: VALUE_MISSING,
  23503: LINK_GONE,
  23505: ALREADY_SAVED,
  23514: VALUE_NOT_ALLOWED,
  40001: BUSY_RECORD,
  "40P01": BUSY_RECORD,
  "55P03": BUSY_RECORD,
  57014: TOOK_TOO_LONG,
};

const SERVER_BUSY_CLASSES = ["08", "53", "57"];
const CONNECTION_CODES = [
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
];
const CONNECTION_MESSAGE =
  /^(timeout exceeded when trying to connect|connection terminated|query read timeout|fetch failed)/i;
const PROGRAMMING_ERRORS = [TypeError, ReferenceError, RangeError, SyntaxError];

export const knownDatabaseFailure = (e) => {
  if (!isRawDatabaseError(e) || Number.isInteger(e?.status)) return null;
  if (e.code === "23503" && /still referenced/i.test(`${e.detail ?? ""}`)) return STILL_IN_USE;
  if (KNOWN_DATABASE_FAILURES[e.code]) return KNOWN_DATABASE_FAILURES[e.code];
  return SERVER_BUSY_CLASSES.includes(e.code.slice(0, 2)) ? SERVER_BUSY : null;
};

const isConnectionFailure = (e) =>
  !Number.isInteger(e?.status) &&
  (CONNECTION_CODES.includes(e?.code) || CONNECTION_MESSAGE.test(e?.message ?? ""));

export const knownFailure = (e) =>
  knownDatabaseFailure(e) ?? (isConnectionFailure(e) ? SERVER_BUSY : null);

export const newErrorRef = () => crypto.randomBytes(4).toString("hex");

export const appFaultMessage = (ref) =>
  `This didn't finish because of a fault in the app, not because of anything you entered. Check whether it was saved before trying again. (ref ${ref})`;

const isAppFault = (e) =>
  isRawDatabaseError(e) || PROGRAMMING_ERRORS.some((kind) => e instanceof kind);

const statusOf = (e) => [e?.status, e?.statusCode].find(Number.isInteger) ?? 500;

const ownMessage = (e, context) =>
  [e?.message, e?.detail].find((text) => typeof text === "string" && text.trim())?.trim() ||
  `${context} failed`;

export const writtenForStaff = (e) => e?.constructor === Error && Number.isInteger(e.status);

export function handleError(res, e, context = "Request") {
  const known = knownFailure(e);
  const ref = !known && isAppFault(e) ? newErrorRef() : undefined;
  console.error(
    `${context} error${ref ? ` [ref ${ref}]` : ""}:`,
    e?.message,
    e?.detail || "",
    e?.stack || "",
  );

  res.status(known?.status ?? statusOf(e)).json({
    error: known?.message ?? (ref ? appFaultMessage(ref) : ownMessage(e, context)),
    explained: Boolean(known || ref || writtenForStaff(e)),
    code: e?.code || undefined,
    ref,
    context,
  });
}

export function serviceFailed(res, service, cause, status = 502) {
  console.error(`${service} failed:`, cause);
  res.status(status).json({
    error: `${service} isn't working right now, so this was not completed. Wait a minute and try again.`,
    explained: true,
  });
}
