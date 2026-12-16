export const LABEL_FIELD = Object.freeze({
  BARCODE: "barcode",
  CASE_NO_LABEL: "case_no_label",
  CASE_NO: "case_no",
  PATIENT_NAME: "patient_name",
  AGE: "age",
  SEX: "sex",
  MOBILE: "mobile",
  COLLECTED_AT: "collected_at",
  PRINTED_AT: "printed_at",
  REFERRAL_DOCTOR: "referral_doctor",
  CONSULTANT: "consultant",
  UHID: "uhid",
  HEALTH_ID: "health_id",
  TOKEN_NO: "token_no",
  SAMPLE_TYPE: "sample_type",
  TUBE_TESTS: "tube_tests",
  ALL_TESTS: "all_tests",
});

export const LABEL_FIELD_OPTIONS = Object.freeze([
  { key: LABEL_FIELD.BARCODE, label: "Barcode" },
  { key: LABEL_FIELD.CASE_NO, label: "Case number" },
  { key: LABEL_FIELD.CASE_NO_LABEL, label: "Case number prefix (“Case No:”)" },
  { key: LABEL_FIELD.PATIENT_NAME, label: "Patient name" },
  { key: LABEL_FIELD.AGE, label: "Age" },
  { key: LABEL_FIELD.SEX, label: "Sex" },
  { key: LABEL_FIELD.MOBILE, label: "Mobile number" },
  { key: LABEL_FIELD.COLLECTED_AT, label: "Collection date-time" },
  { key: LABEL_FIELD.PRINTED_AT, label: "Barcode print date" },
  { key: LABEL_FIELD.REFERRAL_DOCTOR, label: "Referral doctor" },
  { key: LABEL_FIELD.CONSULTANT, label: "Consultant" },
  { key: LABEL_FIELD.UHID, label: "UHID" },
  { key: LABEL_FIELD.HEALTH_ID, label: "Health ID" },
  { key: LABEL_FIELD.TOKEN_NO, label: "Token no" },
  { key: LABEL_FIELD.SAMPLE_TYPE, label: "Sample type" },
  { key: LABEL_FIELD.TUBE_TESTS, label: "Investigations on this tube" },
  { key: LABEL_FIELD.ALL_TESTS, label: "All investigations" },
]);

export const LABEL_FIELD_KEYS = Object.freeze(LABEL_FIELD_OPTIONS.map((option) => option.key));

export const LABEL_LIMITS = Object.freeze({
  WIDTH_MM: { min: 20, max: 120 },
  HEIGHT_MM: { min: 10, max: 80 },
  FONT_SIZE: { min: 5, max: 14 },
  STICKERS: { min: 1, max: 10 },
  BARCODE_LENGTH: { min: 8, max: 30 },
});

export const SAMPLE_SUFFIX_PATTERN = /^[A-Z0-9]{1,6}$/;
export const TUBE_HEX_PATTERN = /^#[0-9A-F]{6}$/;

export const tubeHexTyped = (value) => {
  const digits = String(value || "")
    .toUpperCase()
    .replace(/[^0-9A-F]/g, "")
    .slice(0, 6);
  return digits ? `#${digits}` : "";
};
export const FLOOR_CASE_PREFIX_PATTERN = /^[A-Z]{1,3}$/;
export const HEALTHRAY_CASE_PREFIX = "G";
export const FLOOR_CASE_DIGITS = 5;
export const REPRINT_REASON_MAX = 200;

export const SAMPLE_SOURCE = Object.freeze({
  HEALTHRAY_CASE: "healthray_case",
  FLOOR_ORDER: "floor_order",
});

export const accessionFor = (caseNo, suffix) => `${caseNo}-${suffix}`;

export const longestFloorAccession = (prefix, suffix) =>
  accessionFor(`${prefix}${"9".repeat(FLOOR_CASE_DIGITS)}`, suffix).length;
