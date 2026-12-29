const MAX_RECORD_ID = 2147483647;
const EMPTY_WORDS = new Set(["nan", "null", "undefined"]);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NUMBER = /^-?\d+(\.\d+)?$/;

export function isBrokenRecordId(value) {
  const text = String(value ?? "").trim();
  if (EMPTY_WORDS.has(text.toLowerCase()) || UUID.test(text)) return true;
  if (!NUMBER.test(text)) return false;
  const id = Number(text);
  return !Number.isInteger(id) || id < 1 || id > MAX_RECORD_ID;
}

export function recordIdOrNull(value) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return id >= 1 && id <= MAX_RECORD_ID ? id : null;
}

const INVALID_RECORD_ID = {
  error: "That record number is not valid. Open the patient again and retry.",
  code: "invalid_record_id",
};

export const isBrokenSignedId = (value) =>
  isBrokenRecordId(
    String(value ?? "")
      .trim()
      .replace(/^-/, ""),
  );

export const invalidRecordIdError = () =>
  Object.assign(new Error(INVALID_RECORD_ID.error), { status: 400, code: INVALID_RECORD_ID.code });

export function recordIdGuard(_req, res, next, value) {
  if (!isBrokenRecordId(value)) return next();
  return res.status(400).json(INVALID_RECORD_ID);
}

export function signedRecordIdGuard(_req, res, next, value) {
  if (!isBrokenSignedId(value)) return next();
  return res.status(400).json(INVALID_RECORD_ID);
}

export const recordIdParam = (name) => (req, res, next) =>
  recordIdGuard(req, res, next, req.params[name]);

export const recordIdFields =
  (...names) =>
  (req, res, next) => {
    const sent = names.flatMap((name) => [req.query?.[name], req.body?.[name]]);
    const broken = sent.some(
      (value) =>
        value !== undefined &&
        value !== null &&
        value !== "" &&
        Number(value) !== 0 &&
        !recordIdOrNull(value),
    );
    return broken ? res.status(400).json(INVALID_RECORD_ID) : next();
  };
