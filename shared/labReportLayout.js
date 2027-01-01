import { RX_COLOR_PATTERN } from "./rxLetterhead.js";

export const LAB_REPORT_COLOR_PATTERN = RX_COLOR_PATTERN;
export const DEFAULT_LAB_BAND_COLOR = "#FFFFFF";
export const DEFAULT_LAB_ACCENT_COLOR = "#000000";

export const DEFAULT_LAB_RESULT_COLOR = "#000000";

export const LAB_FONT_FAMILIES = ["roboto", "helvetica"];
export const LAB_PATIENT_BORDERS = ["lines", "above", "below", "box", "none"];
export const LAB_SIGNATURE_PLACEMENTS = ["everyPage", "lastPage"];

export const LAB_QR_POSITIONS = ["footer", "header"];

const QR_SIZE_MM = { min: 10, max: 40 };
const FONT_SIZE = { min: 8, max: 12 };
const GAP = { min: 0, max: 40 };
const MARGIN_INCHES = { min: 0, max: 3 };

export const LAB_REPORT_LIMITS = {
  margins: {
    left: { min: 0, max: 1.5 },
    right: { min: 0, max: 1.5 },
    top: MARGIN_INCHES,
    bottom: MARGIN_INCHES,
  },
  header: {
    name: 120,
    tagline: 120,
    address: 300,
    phone: 120,
    email: 120,
    website: 120,
    registration: 160,
    logoHeight: { min: 15, max: 60 },
    logoWidth: { min: 30, max: 120 },
  },
  patientBlock: {
    border: LAB_PATIENT_BORDERS,
    marginTop: { min: 0, max: 1 },
    marginBottom: { min: 0, max: 1 },
  },
  results: {
    title: 60,
    testLabel: 30,
    resultLabel: 30,
    unitLabel: 30,
    rangeLabel: 30,
    watermark: 40,
    fontFamily: LAB_FONT_FAMILIES,
    fontSize: FONT_SIZE,
    nameTop: GAP,
    nameBottom: GAP,
    rowTop: GAP,
    rowBottom: GAP,
    rowLeft: GAP,
  },
  signatory: { name: 80, qualification: 120, registration: 80 },
  qr: { caption: 120, position: LAB_QR_POSITIONS, sizeMm: QR_SIZE_MM },
  footer: { note: 300, appLine: 120, storeLine: 120, endText: 60 },
  FONT_SIZE,
  QR_SIZE_MM,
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
  { key: "caseNo", label: "Case number", print: "Case No:", hidden: true },
  { key: "bloodGroup", label: "Blood group", print: "Blood Group:", hidden: true },
  { key: "phone", label: "Mobile number", print: "Mobile:", hidden: true },
  { key: "address", label: "Address", print: "Address:", hidden: true },
  { key: "saved", label: "Result saved time", print: "Result Saved On:", hidden: true },
  { key: "printed", label: "Printed time", print: "Printed On:", hidden: true },
];

export const LAB_PATIENT_FIELD_KEYS = LAB_PATIENT_FIELDS.map((field) => field.key);
export const LAB_REQUIRED_PATIENT_FIELD = "name";

export const labPatientField = (key) => LAB_PATIENT_FIELDS.find((field) => field.key === key);

const EMPTY_SIGNATORY = { name: "", qualification: "", registration: "" };

const DEFAULT_MARGINS = { left: 0.25, right: 0.25, top: 0.25, bottom: 0.25 };

export const DEFAULT_LAB_REPORT_LAYOUT = {
  margins: {
    withLetterhead: DEFAULT_MARGINS,
    withoutLetterhead: DEFAULT_MARGINS,
    keepHeaderSpace: true,
  },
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
    logoHeight: 30,
    logoWidth: 70,
    color: DEFAULT_LAB_BAND_COLOR,
  },
  patientBlock: {
    border: "lines",
    marginTop: 0,
    marginBottom: 0,
    showOnEveryPage: true,
    showBarcode: true,
    showTime: true,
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
    centerName: true,
    lineBelowReport: true,
    showSubcategories: true,
    lineBelowSubcategory: true,
    boldAbnormalName: false,
    watermark: "",
    fontFamily: "roboto",
    fontSize: 10,
    nameTop: 0,
    nameBottom: 1,
    rowTop: 0,
    rowBottom: 0,
    rowLeft: 6,
    highColor: DEFAULT_LAB_RESULT_COLOR,
    lowColor: DEFAULT_LAB_RESULT_COLOR,
    accentColor: DEFAULT_LAB_ACCENT_COLOR,
  },
  showSignatures: true,
  signaturePlacement: "everyPage",
  signatories: Array.from({ length: SIGNATORY_COUNT }, () => ({ ...EMPTY_SIGNATORY })),
  qr: {
    show: true,
    position: "footer",
    sizeMm: 20,
    caption: "Scan to see this report in the My Gini app",
  },
  footer: {
    note: "",
    appLine: "",
    storeLine: "",
    endText: "~ End Of Report ~",
    showPageNumbers: true,
    showLine: true,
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

const oneOf = (choices, value, fallback) => (choices.includes(value) ? value : fallback);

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
      if (typeof fallback === "number") return [key, clampNumber(value, limits[key], fallback)];
      if (Array.isArray(limits[key])) return [key, oneOf(limits[key], value, fallback)];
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
  const margins = objectOf(given.margins);
  const marginsOf = (key) =>
    normalizePart(defaults.margins[key], LAB_REPORT_LIMITS.margins, margins[key]);
  return {
    margins: {
      withLetterhead: marginsOf("withLetterhead"),
      withoutLetterhead: marginsOf("withoutLetterhead"),
      keepHeaderSpace:
        typeof margins.keepHeaderSpace === "boolean"
          ? margins.keepHeaderSpace
          : defaults.margins.keepHeaderSpace,
    },
    header: {
      ...header,
      name: header.name || defaults.header.name,
      address: header.address || defaults.header.address,
      phone: header.phone || defaults.header.phone,
      showName: header.showName || !header.showLogo,
    },
    patientBlock: normalizePart(
      defaults.patientBlock,
      LAB_REPORT_LIMITS.patientBlock,
      given.patientBlock,
    ),
    patientFields: normalizePatientFields(given.patientFields),
    results: { ...results, title: results.title || defaults.results.title },
    showSignatures:
      typeof given.showSignatures === "boolean" ? given.showSignatures : defaults.showSignatures,
    signaturePlacement: oneOf(
      LAB_SIGNATURE_PLACEMENTS,
      given.signaturePlacement,
      defaults.signaturePlacement,
    ),
    signatories: Array.from({ length: SIGNATORY_COUNT }, (_, index) =>
      normalizePart(EMPTY_SIGNATORY, LAB_REPORT_LIMITS.signatory, signatories[index]),
    ),
    qr,
    footer: normalizePart(defaults.footer, LAB_REPORT_LIMITS.footer, given.footer),
  };
}

export const LAYOUT_PRINT_KEYS = ["subcategories", "subcategoryLines"];

export const labPrintSettings = (layout) => ({
  fontSize: layout.results.fontSize,
  letterhead: true,
  pageNumbers: layout.footer.showPageNumbers,
  finalBy: false,
  printedBy: false,
  sectionLines: layout.results.lineBelowReport,
  subcategories: layout.results.showSubcategories,
  subcategoryLines: layout.results.lineBelowSubcategory,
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
    lineBelowReport: settings.sectionLines,
    showSubcategories: settings.subcategories,
    lineBelowSubcategory: settings.subcategoryLines,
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
