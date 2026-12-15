export const LINE_CHOICES = Object.freeze({
  baud: Object.freeze([1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200]),
  dataBits: Object.freeze([7, 8]),
  parity: Object.freeze(["none", "even", "odd"]),
  stopBits: Object.freeze([1, 2]),
});

const FIELDS = new Set(["port", "host", ...Object.keys(LINE_CHOICES)]);

const portProblem = (port) =>
  typeof port === "string" && /^[\w./-]{1,64}$/.test(port) ? null : "the port is not valid";

function checkOne(id, line) {
  if (!/^\d+$/.test(id) || !line || typeof line !== "object") {
    throw new Error("lines must list an analyzer number and its connection");
  }
  for (const [field, value] of Object.entries(line)) {
    if (!FIELDS.has(field)) throw new Error(`Analyzer ${id}: there is no line setting ${field}`);
    if (field === "port" && portProblem(value)) {
      throw new Error(`Analyzer ${id}: ${portProblem(value)}`);
    }
    if (field === "host" && !/^[A-Za-z0-9.:-]{1,253}$/.test(String(value))) {
      throw new Error(`Analyzer ${id}: the address is not valid`);
    }
    if (LINE_CHOICES[field] && !LINE_CHOICES[field].includes(value)) {
      throw new Error(`Analyzer ${id}: ${field} must be one of ${LINE_CHOICES[field].join(", ")}`);
    }
  }
}

export function readLineOverrides(raw = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("lines must list an analyzer number and its connection");
  }
  for (const [id, line] of Object.entries(raw)) checkOne(id, line);
  return raw;
}

export const withLine = (analyzer, overrides = {}) => {
  const changed = overrides[analyzer.id];
  return changed ? { ...analyzer, line: { ...analyzer.line, ...changed } } : analyzer;
};
