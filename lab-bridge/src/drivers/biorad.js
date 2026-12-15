import { parseMessage } from "../astm/records.js";
import { MESSAGE_KIND, astmTimestamp } from "./cobas.js";

const AREA = "area";
const WINDOW = /window$/i;
const UNNAMED = /^(unknown|unnamed hemoglobin|p\d+)$/i;

const readable = (name) => name.replace(/\s+/g, " ").trim();

function measurement(raw) {
  const value = (raw ?? "").trim();
  if (!value) return { value: null, numeric: null, comparator: null };
  const numeric = Number(value);
  return { value, numeric: Number.isFinite(numeric) ? numeric : null, comparator: null };
}

function kindOf(message) {
  if (message.queries.length) return MESSAGE_KIND.QUERY;
  const orders = message.patients.flatMap((patient) => patient.orders);
  return orders.some((order) => order.results.length) ? MESSAGE_KIND.RESULTS : MESSAGE_KIND.OTHER;
}

const instrumentAssigned = (sampleId) => /^.+-\d+-\d+-\d{1,2}-\d{1,2}-\d{4}$/.test(sampleId);

export function createBioradDriver() {
  const describe = (records) => {
    const message = parseMessage(records);
    return { kind: kindOf(message), sender: message.header?.components(5)[0] ?? "" };
  };

  function parseResults(records) {
    const message = parseMessage(records);
    if (kindOf(message) !== MESSAGE_KIND.RESULTS) return null;
    const instrumentName = message.header?.components(5)[0] ?? "";
    return message.patients.flatMap((patient) =>
      patient.orders.map(({ record: order, results }) => {
        const rawSampleId = order.value(3);
        const sampleId = rawSampleId.trim();
        const warnings = [];
        const values = [];
        let reportedAt = null;
        for (const { record } of results) {
          const parts = record.components(3);
          const name = readable(parts[3] ?? "");
          if (!name || (parts[4] ?? "").trim().toLowerCase() !== AREA) continue;
          const completedAt = astmTimestamp(record.value(13));
          reportedAt = completedAt ?? reportedAt;
          if (WINDOW.test(name) || UNNAMED.test(name)) {
            warnings.push(`${name} peak: ${record.value(4).trim()}`);
            continue;
          }
          values.push({
            sequence: Number(record.value(2)),
            code: name,
            dilution: "",
            ...measurement(record.value(4)),
            qualitative: null,
            unit: "",
            flag: "",
            status: "F",
            rerun: false,
            startedAt: null,
            completedAt,
            alarms: [],
          });
        }
        return {
          sampleId,
          rawSampleId,
          generatedId: !sampleId || instrumentAssigned(sampleId),
          qc: false,
          reportedAt,
          instrumentName,
          warnings: [...new Set(warnings)],
          results: values,
        };
      }),
    );
  }

  return {
    name: "biorad",
    describe,
    parseQuery: () => null,
    buildOrderReply: () => {
      throw new Error("The D-10 does not ask for orders");
    },
    parseResults,
    isQc: (sample) => Boolean(sample?.qc),
  };
}
