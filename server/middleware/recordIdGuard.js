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

export function recordIdGuard(_req, res, next, value) {
  if (!isBrokenRecordId(value)) return next();
  return res.status(400).json({
    error: "That record number is not valid. Open the patient again and retry.",
    code: "invalid_record_id",
  });
}
