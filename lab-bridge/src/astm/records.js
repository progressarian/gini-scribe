export const DEFAULT_DELIMITERS = Object.freeze({
  field: "|",
  repeat: "\\",
  component: "^",
  escape: "&",
});

export function parseDelimiters(headerText) {
  if (!headerText?.startsWith("H") || headerText.length < 5) return DEFAULT_DELIMITERS;
  const [field, repeat, component, escape] = headerText.slice(1, 5);
  return Object.freeze({ field, repeat, component, escape });
}

const ESCAPE_NAMES = { F: "field", S: "component", R: "repeat", E: "escape" };

export function unescapeValue(value, delimiters = DEFAULT_DELIMITERS) {
  const e = delimiters.escape;
  if (!value || !value.includes(e)) return value ?? "";
  let out = "";
  let at = 0;
  while (at < value.length) {
    const start = value.indexOf(e, at);
    if (start === -1) {
      out += value.slice(at);
      break;
    }
    out += value.slice(at, start);
    const end = value.indexOf(e, start + 1);
    if (end === -1) {
      out += value.slice(start);
      break;
    }
    const name = ESCAPE_NAMES[value.slice(start + 1, end)];
    if (name) out += delimiters[name];
    at = end + 1;
  }
  return out;
}

export function escapeValue(value, delimiters = DEFAULT_DELIMITERS) {
  const text = String(value ?? "");
  let out = "";
  for (const char of text) {
    if (char === delimiters.escape) out += `${delimiters.escape}E${delimiters.escape}`;
    else if (char === delimiters.field) out += `${delimiters.escape}F${delimiters.escape}`;
    else if (char === delimiters.component) out += `${delimiters.escape}S${delimiters.escape}`;
    else if (char === delimiters.repeat) out += `${delimiters.escape}R${delimiters.escape}`;
    else out += char;
  }
  return out;
}

export function parseRecord(text, delimiters = DEFAULT_DELIMITERS) {
  const fields = text.split(delimiters.field);
  return {
    type: fields[0].charAt(0),
    fields,
    delimiters,
    field(n) {
      return fields[n - 1] ?? "";
    },
    value(n) {
      return unescapeValue(fields[n - 1] ?? "", delimiters);
    },
    components(n) {
      return (fields[n - 1] ?? "")
        .split(delimiters.component)
        .map((part) => unescapeValue(part, delimiters));
    },
    repeats(n) {
      const raw = fields[n - 1] ?? "";
      return raw === "" ? [] : raw.split(delimiters.repeat);
    },
  };
}

export const splitComponents = (raw, delimiters = DEFAULT_DELIMITERS) =>
  raw.split(delimiters.component).map((part) => unescapeValue(part, delimiters));

export function buildRecord(fields, delimiters = DEFAULT_DELIMITERS) {
  const out = [...fields];
  while (out.length > 1 && out[out.length - 1] === undefined) out.pop();
  return out.map((field) => field ?? "").join(delimiters.field);
}

export const headerFields = (delimiters = DEFAULT_DELIMITERS) => [
  "H",
  `${delimiters.repeat}${delimiters.component}${delimiters.escape}`,
];

export function splitMessages(records) {
  const messages = [];
  let current = null;
  for (const text of records) {
    if (text.startsWith("H")) {
      current = [text];
      messages.push(current);
    } else if (current) {
      current.push(text);
      if (text.startsWith("L")) current = null;
    }
  }
  return messages;
}

export function parseMessage(records) {
  const delimiters = parseDelimiters(records[0]);
  const parsed = records.map((text) => parseRecord(text, delimiters));
  const message = {
    delimiters,
    header: null,
    terminator: null,
    patients: [],
    queries: [],
    manufacturer: [],
    records: parsed,
  };
  let patient = null;
  let order = null;
  let result = null;
  for (const record of parsed) {
    switch (record.type) {
      case "H":
        message.header = record;
        break;
      case "P":
        patient = { record, orders: [] };
        message.patients.push(patient);
        order = null;
        result = null;
        break;
      case "O":
        if (!patient) {
          patient = { record: null, orders: [] };
          message.patients.push(patient);
        }
        order = { record, comments: [], results: [] };
        patient.orders.push(order);
        result = null;
        break;
      case "R":
        if (!order) throw new Error("Result record without an order record");
        result = { record, comments: [] };
        order.results.push(result);
        break;
      case "C":
        if (result) result.comments.push(record);
        else if (order) order.comments.push(record);
        break;
      case "Q":
        message.queries.push(record);
        break;
      case "M":
        message.manufacturer.push(record);
        break;
      case "L":
        message.terminator = record;
        break;
      default:
        break;
    }
  }
  return message;
}
