export const REF_NO_PATTERN = /^P_\d+$/;

export const REF_NO_HINT = "must be P_ followed by digits, e.g. P_155780";

export const normalizeRefNo = (value) =>
  String(value ?? "")
    .trim()
    .toUpperCase();

export const isValidRefNo = (value) => {
  const ref = normalizeRefNo(value);
  return !ref || REF_NO_PATTERN.test(ref);
};
