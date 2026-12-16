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
    hint: "The analyzer reads the barcode and asks Scribe what to run",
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

export const RESULT_STATUS = Object.freeze({
  PENDING: "pending",
  SUPERSEDED: "superseded",
  VERIFIED: "verified",
  REJECTED: "rejected",
  UNMATCHED: "unmatched",
  OBSERVED: "observed",
});

export const COMPARISON = Object.freeze({
  MATCH: "match",
  DIFFERENT: "different",
  WAITING: "waiting",
  NOT_MATCHED: "not_matched",
});

export const BRIDGE_KEY_HEADER = "x-bridge-key";
export const HOST_CODE_PATTERN = /^[A-Za-z0-9._#%&()?/+*-]{1,30}$/;
export const HOST_CODE_HINT = "Host code is 1–30 letters, digits or . _ - # % & ( ) ? / + *";
export const NO_ORDER_REPLIES = Object.freeze(["no_order", "skip"]);
export const MASKED_VALUE = /^[-+*]{2,}$/;
export const BLOCKING_INSTRUMENT_FLAGS = Object.freeze(["A"]);
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9:._-]{8,128}$/;
