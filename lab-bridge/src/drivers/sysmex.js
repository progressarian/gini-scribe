import { buildRecord, headerFields, parseMessage } from "../astm/records.js";
import { MESSAGE_KIND, astmTimestamp } from "./cobas.js";

export const ORDER_REPLY = Object.freeze({ ORDER: "order", NO_ORDER: "no_order", SKIP: "skip" });

const REPORT_TYPE = {
  [ORDER_REPLY.ORDER]: "Q",
  [ORDER_REPLY.NO_ORDER]: "Y",
  [ORDER_REPLY.SKIP]: "X",
};
const SAMPLE_ID_WIDTH = 22;
const IMAGE_PREFIXES = ["SCAT_", "DIST_"];
const MASKED = /^[-+*]{2,}$/;

const IP_ABNORMAL = new Set([
  "WBC_Abn_Scattergram",
  "Neutropenia",
  "Neutrophilia",
  "Lymphopenia",
  "Lymphocytosis",
  "Leukocytopenia",
  "Leukocytosis",
  "Monocytosis",
  "Eosinophilia",
  "Basophilia",
  "IG_Present",
  "RBC_Abn_Distribution",
  "Dimorphic_Population",
  "Anisocytosis",
  "Microcytosis",
  "Macrocytosis",
  "Hypochromia",
  "Anemia",
  "Erythrocytosis",
  "RET_Abn_Scattergram",
  "Reticulocytosis",
  "PLT_Abn_Scattergram",
  "PLT_Abn_Distribution",
  "Thrombocytopenia",
  "Thrombocytosis",
]);

const isImage = (name) => IMAGE_PREFIXES.some((prefix) => name.startsWith(prefix));

const isSampleMessage = (name) =>
  IP_ABNORMAL.has(name) ||
  name.endsWith("?") ||
  name.startsWith("ACTION_MESSAGE_") ||
  name.startsWith("Positive_") ||
  name.startsWith("Error_");

const readable = (name) => name.replace(/_/g, " ");

function measurement(raw) {
  const text = (raw ?? "").trim();
  if (!text) return { value: null, numeric: null, comparator: null, masked: false };
  if (MASKED.test(text)) return { value: text, numeric: null, comparator: null, masked: true };
  const comparator = text.startsWith("<") || text.startsWith(">") ? text[0] : null;
  const value = comparator ? text.slice(1).trim() : text;
  const numeric = Number(value);
  return {
    value,
    numeric: value !== "" && Number.isFinite(numeric) ? numeric : null,
    comparator,
    masked: false,
  };
}

function specimen([adaptor = "", position = "", rawSampleId = "", attribute = ""]) {
  const sampleId = rawSampleId.trim();
  return {
    sampleId,
    rawSampleId,
    adaptor,
    position,
    attribute,
    generatedId: !sampleId || attribute === "A" || sampleId.startsWith("ERR"),
  };
}

function kindOf(message) {
  if (message.queries.length) return MESSAGE_KIND.QUERY;
  const orders = message.patients.flatMap((patient) => patient.orders);
  if (orders.some((order) => order.results.length)) return MESSAGE_KIND.RESULTS;
  return orders.length ? MESSAGE_KIND.ORDERS : MESSAGE_KIND.OTHER;
}

const stamp = (date) => date.toISOString().replace(/[-:T]/g, "").slice(0, 14);

export function createSysmexDriver({ now = () => new Date() } = {}) {
  const describe = (records) => {
    const message = parseMessage(records);
    return { kind: kindOf(message), sender: message.header?.components(5)[0] ?? "" };
  };

  function parseQuery(records) {
    const message = parseMessage(records);
    if (kindOf(message) !== MESSAGE_KIND.QUERY) return null;
    const sender = message.header?.components(5)[0] ?? "";
    return message.queries.map((query) => ({
      ...specimen(query.components(3)),
      status: query.value(13),
      rerun: query.value(13) === "C",
      cancel: false,
      instrumentName: sender,
    }));
  }

  function buildOrderReply(query, { tests = [], reply } = {}) {
    const answer = tests.length
      ? ORDER_REPLY.ORDER
      : reply === ORDER_REPLY.SKIP
        ? reply
        : ORDER_REPLY.NO_ORDER;
    const order = [];
    order[0] = "O";
    order[1] = "1";
    order[2] = [
      query.adaptor ?? "",
      query.position ?? "",
      (query.rawSampleId || query.sampleId || "").padStart(SAMPLE_ID_WIDTH, " "),
      query.attribute || "B",
    ].join("^");
    order[4] =
      answer === ORDER_REPLY.ORDER ? tests.map((test) => `^^^^${test.code}`).join("\\") : "";
    order[6] = stamp(now());
    order[11] = answer === ORDER_REPLY.ORDER ? "N" : "";
    order[25] = REPORT_TYPE[answer];
    return [
      buildRecord([...headerFields(), "", "", "", "", "", "", "", "", "", "", "E1394-97"]),
      "P|1",
      buildRecord(Array.from(order, (field) => field ?? "")),
      "L|1|N",
    ];
  }

  function parseResults(records) {
    const message = parseMessage(records);
    if (kindOf(message) !== MESSAGE_KIND.RESULTS) return null;
    const sender = message.header?.components(5)[0] ?? "";
    return message.patients.flatMap((patient) =>
      patient.orders.map(({ record: order, results }) => {
        const where = specimen(order.components(4));
        const actionCode = order.value(12);
        const reportType = order.value(26);
        const qc = actionCode === "Q";
        const rerun = actionCode === "A" || reportType === "I";
        const warnings = [];
        const values = [];
        let reportedAt = null;
        for (const { record, comments } of results) {
          const parts = record.components(3);
          const name = (parts[4] ?? "").trim();
          const flag = record.value(7).trim();
          const completedAt = astmTimestamp(record.value(13));
          reportedAt = completedAt ?? reportedAt;
          for (const comment of comments) {
            for (const rule of comment.repeats(4)) {
              const label = rule.split(comment.delimiters.component).slice(1).join(" ").trim();
              if (label) warnings.push(`Rerun rule: ${label}`);
            }
          }
          if (!name || isImage(name)) continue;
          if (isSampleMessage(name)) {
            if (flag === "A") warnings.push(readable(name));
            continue;
          }
          const reading = measurement(record.value(4));
          values.push({
            sequence: Number(record.value(2)),
            code: name,
            dilution: parts[5] ?? "",
            ...reading,
            qualitative: null,
            unit: record.value(5).trim(),
            flag,
            status: record.value(9),
            rerun,
            startedAt: null,
            completedAt,
            alarms: [],
          });
        }
        return {
          ...where,
          sequenceNo: "",
          rackId: where.adaptor,
          priority: "",
          actionCode,
          reportType,
          qc,
          rerun,
          reportedAt,
          instrumentName: sender,
          warnings: [...new Set(warnings)],
          results: values,
        };
      }),
    );
  }

  return {
    name: "sysmex",
    describe,
    parseQuery,
    buildOrderReply,
    parseResults,
    isQc: (sample) => Boolean(sample?.qc),
  };
}
