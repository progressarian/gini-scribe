import { randomUUID } from "node:crypto";
import { API_URL } from "../setup/testEnv.mjs";
import { readState } from "./labState.mjs";

const USAGE = `Usage: node e2e/manual/analyzer.mjs <command>
  tubes                           list the seeded tubes
  online                          tell Scribe the lab PC and analyzer are connected
  scan <tube>                     the analyzer asks which tests to run
  result <tube> <code>=<value>    send results, e.g. 820=2.5 21=1.1
  rerun <tube> <code>=<value>     send a second run
  qc <control> <code>=<value>     send a QC run
  alarm <tube> <code>=<value>     send results with an analyzer alarm
  notime <tube> <code>=<value>    send results whose run time is all zeros
  unreadable                      send a message Scribe cannot read
Codes: 820 is TSH, 21 is FT4`;

const localTime = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 19);

const { bridgeKey, analyzerId, tubes } = readState();

async function call(path, data) {
  const response = await fetch(`${API_URL}/api/lab-bridge${path}`, {
    method: data ? "POST" : "GET",
    headers: { "x-bridge-key": bridgeKey, "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
  const body = await response.json();
  console.log(response.status, JSON.stringify(body, null, 2));
  if (!response.ok) process.exitCode = 1;
}

function parseResult(text, rerun) {
  const [code, value] = text.split("=");
  if (!code || !value) throw new Error(`Write results as code=value, not "${text}"`);
  const comparator = /^[<>]/.test(value) ? value[0] : null;
  const numeric = Number(value.replace(/^[<>]/, ""));
  const at = localTime();
  return {
    code,
    value,
    numeric: Number.isFinite(numeric) ? numeric : null,
    comparator,
    qualitative: null,
    unit: null,
    flag: null,
    rerun,
    alarms: [],
    startedAt: at,
    completedAt: at,
  };
}

const NO_TIME = "0000-00-00T00:00:00";

const sendResults = (sampleId, values, { qc = false, rerun = false, extra = {} } = {}) =>
  call("/results", {
    idempotencyKey: `manual-${randomUUID()}`,
    analyzerId,
    sample: {
      sampleId,
      qc,
      reportedAt: localTime(),
      results: values.map((value) => ({ ...parseResult(value, rerun), ...extra })),
    },
  });

const COMMANDS = {
  tubes: async () => console.table(tubes),
  online: () =>
    call("/heartbeat", {
      version: "manual",
      drivers: ["cobas"],
      configVersion: 1,
      outbox: { pending: 0, dead: 0 },
      analyzers: [
        { id: analyzerId, linkState: "connected", lastMessageAt: new Date().toISOString() },
      ],
    }),
  scan: (tube) => call(`/orders/${encodeURIComponent(tube)}?analyzer=${analyzerId}`),
  result: (tube, ...values) => sendResults(tube, values),
  rerun: (tube, ...values) => sendResults(tube, values, { rerun: true }),
  qc: (control, ...values) => sendResults(control, values, { qc: true }),
  alarm: (tube, ...values) => sendResults(tube, values, { extra: { alarms: ["Samp.S"] } }),
  notime: (tube, ...values) =>
    sendResults(tube, values, { extra: { startedAt: NO_TIME, completedAt: null } }),
  unreadable: () =>
    call("/results", {
      idempotencyKey: `manual-${randomUUID()}`,
      analyzerId,
      unreadable: { reason: "The message was cut off", lines: ["H|\\^&|||e411", "R|1|^^^820"] },
    }),
};

const [command, target, ...values] = process.argv.slice(2);
const needsValues = ["result", "rerun", "qc", "alarm", "notime"].includes(command);
if (!COMMANDS[command] || (command === "scan" && !target) || (needsValues && !values.length)) {
  console.log(USAGE);
  process.exitCode = 1;
} else {
  await COMMANDS[command](target, ...values);
}
