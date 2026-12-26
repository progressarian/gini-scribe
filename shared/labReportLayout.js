import { RX_COLOR_PATTERN } from "./rxLetterhead.js";

export const LAB_REPORT_COLOR_PATTERN = RX_COLOR_PATTERN;
export const DEFAULT_LAB_BAND_COLOR = "#FFFFFF";
export const DEFAULT_LAB_ACCENT_COLOR = "#D4A017";

export const LAB_REPORT_LIMITS = {
  header: {
    name: 120,
    tagline: 120,
    address: 300,
    phone: 120,
    email: 120,
    website: 120,
    registration: 160,
  },
  results: { title: 60, testLabel: 30, resultLabel: 30, unitLabel: 30, rangeLabel: 30 },
  signatory: { name: 80, qualification: 120, registration: 80 },
  qr: { caption: 120 },
  footer: { note: 300, appLine: 120, storeLine: 120, endText: 60 },
  FONT_SIZE: { min: 8, max: 12 },
  QR_SIZE_MM: { min: 22, max: 40 },
};

export const SIGNATORY_COUNT = 2;

export const LAB_PATIENT_FIELDS = [
  { key: "name", label: "Name", print: "Name:" },
  { key: "ageSex", label: "Age and sex", print: "Age/Sex:" },
  { key: "referrer", label: "Referring doctor", print: "Referrer:" },
  { key: "uhid", label: "UHID", print: "UHID:" },
  { key: "registered", label: "Registered time", print: "Registered On:" },
  { key: "collected", label: "Sample collected time", print: "Collected On:" },
  { key: "received", label: "Sample received time", print: "Received On:" },
  { key: "reported", label: "Reported time", print: "Reported On:" },
  { key: "healthId", label: "Health ID", print: "Health ID:", hidden: true },
];

export const LAB_PATIENT_FIELD_KEYS = LAB_PATIENT_FIELDS.map((field) => field.key);
export const LAB_REQUIRED_PATIENT_FIELD = "name";
export const LAB_QR_POSITIONS = ["header", "end"];

export const labPatientField = (key) => LAB_PATIENT_FIELDS.find((field) => field.key === key);

const EMPTY_SIGNATORY = { name: "", qualification: "", registration: "" };

export const DEFAULT_LAB_REPORT_LAYOUT = {
  header: {
    showLogo: true,
    showName: true,
    showAccreditation: false,
    name: "GINI ADVANCED CARE HOSPITAL",
    tagline: "",
    address:
      "Gini Health India Private Limited, 2nd Floor, Shivalik Hospital, Sector 69, S.A.S. Nagar\nMohali, Punjab, India, 160062",
    phone: "0172-4120100, +91 91155-16172 (WhatsApp)",
    email: "",
    website: "",
    registration: "",
    color: DEFAULT_LAB_BAND_COLOR,
  },
  patientFields: LAB_PATIENT_FIELDS.map(({ key, hidden }) => ({ key, show: !hidden })),
  results: {
    title: "Laboratory Report",
    testLabel: "TEST",
    resultLabel: "RESULT",
    unitLabel: "UNIT",
    rangeLabel: "REFERENCE RANGE",
    showUnit: true,
    showRange: true,
    highlightAbnormal: true,
    newPagePerPanel: false,
    fontSize: 9,
    accentColor: DEFAULT_LAB_ACCENT_COLOR,
  },
  showSignatures: true,
  signatories: Array.from({ length: SIGNATORY_COUNT }, () => ({ ...EMPTY_SIGNATORY })),
  qr: {
    show: true,
    position: "end",
    sizeMm: 26,
    caption: "Scan to see this report in the My Gini app",
  },
  footer: {
    note: "",
    appLine: "",
    storeLine: "",
    endText: "~ End Of Report ~",
    showPageNumbers: true,
    color: DEFAULT_LAB_BAND_COLOR,
  },
};

const PRINTABLE = /^[\n\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]*$/;

export const LAB_TEXT_HINT = "Use English letters, numbers and common symbols only";

export const isPrintableLabText = (text) => PRINTABLE.test(String(text ?? ""));

const normalizeColor = (raw, fallback) => {
  const color = String(raw ?? "")
    .trim()
    .toUpperCase();
  return LAB_REPORT_COLOR_PATTERN.test(color) ? color : fallback;
};

const clampNumber = (raw, { min, max }, fallback) => {
  const n = Number(raw);
  if (raw === null || raw === "" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const objectOf = (raw) => (raw && typeof raw === "object" ? raw : {});

function normalizePart(defaults, limits, raw) {
  const given = objectOf(raw);
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => {
      const value = given[key];
      if (typeof fallback === "boolean")
        return [key, typeof value === "boolean" ? value : fallback];
      if (/color$/i.test(key)) return [key, normalizeColor(value, fallback)];
      if (typeof fallback === "number") return [key, fallback];
      if (value === undefined || value === null) return [key, fallback];
      return [key, String(value).trim().slice(0, limits[key])];
    }),
  );
}

function normalizePatientFields(raw) {
  const given = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const kept = given.filter((field) => {
    if (!LAB_PATIENT_FIELD_KEYS.includes(field?.key) || seen.has(field.key)) return false;
    seen.add(field.key);
    return true;
  });
  const missing = DEFAULT_LAB_REPORT_LAYOUT.patientFields.filter((field) => !seen.has(field.key));
  return [...kept, ...missing].map(({ key, show }) => ({
    key,
    show: key === LAB_REQUIRED_PATIENT_FIELD || show === true,
  }));
}

export function normalizeLabReportLayout(raw) {
  const given = objectOf(raw);
  const defaults = DEFAULT_LAB_REPORT_LAYOUT;
  const header = normalizePart(defaults.header, LAB_REPORT_LIMITS.header, given.header);
  const results = normalizePart(defaults.results, LAB_REPORT_LIMITS.results, given.results);
  const qr = normalizePart(defaults.qr, LAB_REPORT_LIMITS.qr, given.qr);
  const signatories = Array.isArray(given.signatories) ? given.signatories : [];
  return {
    header: {
      ...header,
      name: header.name || defaults.header.name,
      address: header.address || defaults.header.address,
      phone: header.phone || defaults.header.phone,
      showName: header.showName || !header.showLogo,
    },
    patientFields: normalizePatientFields(given.patientFields),
    results: {
      ...results,
      title: results.title || defaults.results.title,
      fontSize: clampNumber(
        given.results?.fontSize,
        LAB_REPORT_LIMITS.FONT_SIZE,
        defaults.results.fontSize,
      ),
    },
    showSignatures:
      typeof given.showSignatures === "boolean" ? given.showSignatures : defaults.showSignatures,
    signatories: Array.from({ length: SIGNATORY_COUNT }, (_, index) =>
      normalizePart(EMPTY_SIGNATORY, LAB_REPORT_LIMITS.signatory, signatories[index]),
    ),
    qr: {
      ...qr,
      position: LAB_QR_POSITIONS.includes(given.qr?.position)
        ? given.qr.position
        : defaults.qr.position,
      sizeMm: clampNumber(given.qr?.sizeMm, LAB_REPORT_LIMITS.QR_SIZE_MM, defaults.qr.sizeMm),
    },
    footer: normalizePart(defaults.footer, LAB_REPORT_LIMITS.footer, given.footer),
  };
}

export const labPrintSettings = (layout) => ({
  fontSize: layout.results.fontSize,
  letterhead: true,
  pageNumbers: layout.footer.showPageNumbers,
  finalBy: false,
  printedBy: false,
  sectionLines: false,
  qr: layout.qr.show,
  signature: layout.showSignatures,
  signedBy: layout.showSignatures,
  newPagePerTest: layout.results.newPagePerPanel,
});

export const layoutForPrint = (layout, settings) => ({
  ...layout,
  results: {
    ...layout.results,
    fontSize: settings.fontSize,
    newPagePerPanel: settings.newPagePerTest,
  },
  qr: { ...layout.qr, show: settings.qr },
  footer: { ...layout.footer, showPageNumbers: settings.pageNumbers },
  showSignatures: settings.signature || settings.signedBy,
});

export const LAB_PRINT_COPY_SOURCE = "scribe_lab_print";

export const LAB_PRINT_VALUES = ["all", "approved", "waiting"];

export const normalizeLabPrintSettings = (raw, defaults) => {
  const given = objectOf(raw);
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [
      key,
      key === "fontSize"
        ? clampNumber(given[key], LAB_REPORT_LIMITS.FONT_SIZE, fallback)
        : typeof given[key] === "boolean"
          ? given[key]
          : fallback,
    ]),
  );
};
