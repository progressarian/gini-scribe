export const ANALYZER_MODE = Object.freeze({
  OFF: "off",
  LISTEN: "listen",
  RESULTS_ONLY: "results_only",
  HOST_QUERY: "host_query",
});

export const ANALYZER_MODE_OPTIONS = Object.freeze([
  { value: ANALYZER_MODE.OFF, label: "Off", hint: "The bridge leaves the line closed" },
  {
    value: ANALYZER_MODE.LISTEN,
    label: "Listen only (testing)",
    hint: "Hears a copy on a tap cable and never replies. Values are view only",
  },
  {
    value: ANALYZER_MODE.RESULTS_ONLY,
    label: "Results only",
    hint: "Scribe is the only program on this line. Results come in; orders are typed on the analyzer",
  },
  {
    value: ANALYZER_MODE.HOST_QUERY,
    label: "Host query",
    hint: "Printing a label sends the order to a cobas analyzer. Any analyzer can also read the barcode and ask Scribe what to run",
  },
]);

export const TRANSPORT = Object.freeze({
  SERIAL: "serial",
  TCP_SERVER: "tcp-server",
  TCP_CLIENT: "tcp-client",
});

export const TRANSPORT_OPTIONS = Object.freeze([
  { value: TRANSPORT.SERIAL, label: "Serial (COM port)" },
  { value: TRANSPORT.TCP_SERVER, label: "Network — bridge listens" },
  { value: TRANSPORT.TCP_CLIENT, label: "Network — bridge connects" },
]);

export const BAUD_RATES = Object.freeze([1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200]);
export const PARITIES = Object.freeze(["none", "even", "odd"]);

export const LINK_STATES = Object.freeze([
  "connected",
  "listening",
  "disconnected",
  "error",
  "off",
]);

export const MACHINE_CONTACT = Object.freeze({
  NONE: "none",
  TALKING: "talking",
  SILENT: "silent",
});

export const RESULT_STATUS = Object.freeze({
  PENDING: "pending",
  SUPERSEDED: "superseded",
  VERIFIED: "verified",
  REJECTED: "rejected",
  UNMATCHED: "unmatched",
  OBSERVED: "observed",
});

export const HEARD_STATUS = Object.freeze({
  MATCHED: "matched",
  NOT_MATCHED: "not_matched",
});

export const BRIDGE_KEY_HEADER = "x-bridge-key";
export const HOST_CODE_PATTERN = /^[A-Za-z0-9._#%&()?/+*-]{1,30}$/;
export const HOST_CODE_HINT = "Host code is 1–30 letters, digits or . _ - # % & ( ) ? / + *";
export const NO_ORDER_REPLIES = Object.freeze(["no_order", "skip"]);
export const MASKED_VALUE = /^[-+*]{2,}$/;
export const BLOCKING_INSTRUMENT_FLAGS = Object.freeze(["A"]);
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9:._-]{8,128}$/;

export const MACHINE_SOURCE = Object.freeze({
  CASE: "case",
  ADMIN: "admin",
  CODES: "codes",
});

export const MATCH_METHOD = Object.freeze({
  LABEL: "label",
  CASE_NO: "case_no",
  FILE_NO: "file_no",
  MANUAL: "manual",
});

export const MATCH_METHOD_LABELS = Object.freeze({
  [MATCH_METHOD.CASE_NO]: "Matched by case number",
  [MATCH_METHOD.FILE_NO]: "Matched by file number",
  [MATCH_METHOD.MANUAL]: "Linked by hand",
});

export const ORDER_SEND_DRIVERS = Object.freeze(["cobas"]);

const CALCULATED_CODES = {
  "cobas-c311": {
    961: ["661", "779"],
    962: [],
    963: ["781"],
    964: [],
    965: [],
    966: [],
    967: [],
    968: [],
  },
};

export const isCalculatedCode = (modelCode, hostCode) =>
  Boolean(CALCULATED_CODES[modelCode]?.[hostCode]);

export const orderCodesOf = (modelCode, hostCode) =>
  CALCULATED_CODES[modelCode]?.[hostCode] ?? [hostCode];

export const SPECIMEN = Object.freeze({ SERUM: "serum", URINE: "urine", UNKNOWN: "unknown" });

const SPECIMEN_BY_SUFFIX = {
  U: SPECIMEN.URINE,
  W: SPECIMEN.UNKNOWN,
  OTHER: SPECIMEN.UNKNOWN,
};

export const specimenOf = (suffix) => SPECIMEN_BY_SUFFIX[suffix] ?? SPECIMEN.SERUM;

export const ORDER_SEND_STATUS = Object.freeze({
  WAITING: "waiting",
  SENT: "sent",
  FAILED: "failed",
  EXPIRED: "expired",
  CANCELLED: "cancelled",
});

export const ORDER_SEND_PROBLEM = Object.freeze({
  NO_ANSWER: "no_answer",
  BUSY: "busy",
  REFUSED: "refused",
  PORT_CLOSED: "port_closed",
  OTHER: "other",
});

const FILE_NO_IN_BARCODE = /P_(\d{1,12})(?:[-_ ]([A-Za-z]{1,4}))?/i;

export function parseForeignBarcode(barcode) {
  const match = FILE_NO_IN_BARCODE.exec(String(barcode ?? ""));
  if (!match) return null;
  return { fileNo: `P_${match[1]}`, suffix: match[2] ? match[2].toUpperCase() : null };
}

const UNIT_SPELLINGS = [
  [/µ|μ/g, "u"],
  [/\s+/g, ""],
  [/\^/g, ""],
  [/\*/g, "x"],
  [/litre|liter/g, "l"],
];

export function normalizeUnit(unit) {
  let text = String(unit ?? "")
    .trim()
    .toLowerCase();
  for (const [pattern, replacement] of UNIT_SPELLINGS) text = text.replace(pattern, replacement);
  return text;
}

const CELLS_PER_UL = {
  "/ul": 1,
  "/mm3": 1,
  "/cumm": 1,
  "10x3/ul": 1e3,
  "x103/ul": 1e3,
  "103/ul": 1e3,
  "thou/mm3": 1e3,
  "10x6/ul": 1e6,
  "x106/ul": 1e6,
  "106/ul": 1e6,
  "mill/mm3": 1e6,
};

export function unitsDiffer(fromAnalyzer, expected, valueFactor = 1) {
  const sent = normalizeUnit(fromAnalyzer);
  const wanted = normalizeUnit(expected);
  if (!sent || !wanted || sent === wanted) return false;
  const sentScale = CELLS_PER_UL[sent];
  const wantedScale = CELLS_PER_UL[wanted];
  if (sentScale && wantedScale) return sentScale / wantedScale !== Number(valueFactor ?? 1);
  return true;
}

export const OVERRIDE_REASON_MAX = 300;

const TYPED_NUMBER = /^([<>])?\s*(-?\d+(?:\.\d+)?)$/;
export const TYPED_VALUE_MAX = 40;
export const EDITED_IN_PLACE_REASON = "Edited in place, no reason asked";

export function readTypedValue(text) {
  const typed = String(text ?? "").trim();
  const match = TYPED_NUMBER.exec(typed);
  return match
    ? { value: match[2], numeric: Number(match[2]), comparator: match[1] ?? null }
    : { value: typed || null, numeric: null, comparator: null };
}

export function typedValueProblem(text, { textAllowed = false } = {}) {
  const typed = String(text ?? "").trim();
  if (!typed) return "Enter the value, or leave this test out";
  if (typed.length > TYPED_VALUE_MAX) return `Use at most ${TYPED_VALUE_MAX} characters`;
  if (textAllowed || TYPED_NUMBER.test(typed)) return null;
  return "Enter a number, such as 4.5 or <0.1";
}
