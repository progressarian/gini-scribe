import { buildRecord, headerFields, parseMessage, splitComponents } from "../astm/records.js";

export const MESSAGE_KIND = Object.freeze({
  QUERY: "query",
  RESULTS: "results",
  CALIBRATION: "calibration",
  ORDERS: "orders",
  OTHER: "other",
});

const KIND_BY_MEANING = {
  TSREQ: MESSAGE_KIND.QUERY,
  RSUPL: MESSAGE_KIND.RESULTS,
  PCUPL: MESSAGE_KIND.CALIBRATION,
  ICUPL: MESSAGE_KIND.CALIBRATION,
  ABUPL: MESSAGE_KIND.CALIBRATION,
  TSDWN: MESSAGE_KIND.ORDERS,
};

const SPECIMEN_DESCRIPTOR = { S1: "1", S2: "2", S3: "3", S4: "4", S5: "5" };
const NO_ALARM = "0";

export function astmTimestamp(value) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const [, y, mo, d, h = "00", mi = "00", s = "00"] = match;
  return `${y}-${mo}-${d}T${h}:${mi}:${s}`;
}

function measurement(raw) {
  const text = (raw ?? "").trim();
  if (!text) return { value: null, numeric: null, comparator: null };
  const comparator = text.startsWith("<") || text.startsWith(">") ? text[0] : null;
  const value = comparator ? text.slice(1).trim() : text;
  const numeric = Number(value);
  return { value, numeric: value !== "" && Number.isFinite(numeric) ? numeric : null, comparator };
}

function sampleLocation(components) {
  const [sequenceNo = "", rackId = "", position = "", , sampleType = "", containerType = ""] =
    components;
  return { sequenceNo, rackId, position, sampleType, containerType };
}

function headerInfo(message) {
  const header = message.header;
  const [meaning = "", mode = ""] = header ? header.components(11) : [];
  return {
    kind: KIND_BY_MEANING[meaning] ?? MESSAGE_KIND.OTHER,
    meaning,
    mode,
    sender: header ? header.components(5)[0] : "",
  };
}

export function createCobasDriver({ hostName = "host" } = {}) {
  const describe = (records) => headerInfo(parseMessage(records));

  function parseQuery(records) {
    const message = parseMessage(records);
    const info = headerInfo(message);
    if (info.kind !== MESSAGE_KIND.QUERY) return null;
    return message.queries.map((query) => {
      const [, , rawSampleId = "", ...rest] = query.components(3);
      const sampleId = rawSampleId.trim();
      return {
        sampleId,
        rawSampleId,
        generatedId: sampleId.startsWith("@"),
        ...sampleLocation(rest),
        status: query.value(13),
        cancel: query.value(13) === "A",
        instrumentName: info.sender,
      };
    });
  }

  function buildOrderReply(query, { tests = [], priority = "R", sampleType } = {}) {
    const type =
      sampleType || (query.sampleType && query.sampleType !== "S0" ? query.sampleType : "S1");
    const order = [];
    order[0] = "O";
    order[1] = "1";
    order[2] = query.rawSampleId;
    order[3] = [query.sequenceNo, query.rackId, query.position, "", type, query.containerType].join(
      "^",
    );
    order[4] = tests.map((test) => `^^^${test.code}^${test.dilution ?? ""}`).join("\\");
    order[5] = priority;
    order[11] = "A";
    order[15] = SPECIMEN_DESCRIPTOR[type] ?? "";
    order[25] = "O";
    return [
      buildRecord([
        ...headerFields(),
        "",
        "",
        `${hostName}^1`,
        "",
        "",
        "",
        "",
        query.instrumentName,
        "TSDWN^REPLY",
        "P",
        "1",
      ]),
      "P|1",
      buildRecord(Array.from(order, (field) => field ?? "")),
      "L|1|N",
    ];
  }

  function parseResults(records, { isQualitative = () => false } = {}) {
    const message = parseMessage(records);
    const info = headerInfo(message);
    if (info.kind !== MESSAGE_KIND.RESULTS) return null;
    return message.patients.flatMap((patient) =>
      patient.orders.map(({ record: order, results }) => {
        const location = sampleLocation(order.components(4));
        const rawSampleId = order.value(3);
        const actionCode = order.value(12);
        const qc = actionCode === "Q" || location.sampleType === "QC";
        return {
          sampleId: rawSampleId.trim(),
          rawSampleId,
          generatedId: rawSampleId.trim().startsWith("@"),
          ...location,
          priority: order.value(6),
          actionCode,
          qc,
          reportedAt: astmTimestamp(order.value(23)),
          instrumentName: info.sender,
          mode: info.mode,
          results: results.map(({ record, comments }) => {
            const [code = "", dilution = "", preDilution = ""] =
              record.components(3)[3]?.split("/") ?? [];
            const parts = splitComponents(record.field(4), record.delimiters);
            const qualitative = isQualitative(code.trim());
            const reading = measurement(qualitative ? parts[1] : parts[0]);
            const status = record.value(9);
            return {
              sequence: Number(record.value(2)),
              code: code.trim(),
              dilution,
              preDilution,
              raw: record.field(4),
              ...reading,
              qualitative: qualitative ? Number(parts[0].trim()) : null,
              messageCode: !qualitative && parts[1]?.trim() ? parts[1].trim() : null,
              unit: record.value(5),
              flag: record.value(7),
              status,
              rerun: status === "C",
              operator: record.value(11),
              startedAt: astmTimestamp(record.value(12)),
              completedAt: astmTimestamp(record.value(13)),
              module: record.value(14),
              alarms: comments
                .map((comment) => comment.components(4)[0].trim())
                .filter((alarm) => alarm && alarm !== NO_ALARM),
            };
          }),
        };
      }),
    );
  }

  return {
    name: "cobas",
    describe,
    parseQuery,
    buildOrderReply,
    parseResults,
    isQc: (sample) => Boolean(sample?.qc),
  };
}
