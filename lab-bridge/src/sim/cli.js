#!/usr/bin/env node
import { createServer, connect } from "node:net";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { AstmLink, ROLE } from "../astm/link.js";
import { createDriver } from "../drivers/index.js";
import { HostSession } from "../host/session.js";
import { SimulatedAnalyzer, SIM_MODELS } from "./analyzer.js";

const USAGE = `Usage:
  gini-lab-sim analyzer --model e411|c311 (--listen PORT | --connect HOST:PORT) [--reply-timeout-ms 10000]
  gini-lab-sim host (--listen PORT | --connect HOST:PORT) [--orders orders.json]

Analyzer commands:
  query <sampleId>                         ask the host which tests to run
  result <sampleId> <code>=<value>[:unit]  send results (several code=value allowed)
  rerun <sampleId> <code>=<value>[:unit]   send a rerun result (status C)
  qc <controlName> <code>=<value>[:unit]   send a QC result
  quit

orders.json: { "G22737-S": [{ "code": "10" }, { "code": "30", "dilution": "2" }] }`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: "string", default: "e411" },
    listen: { type: "string" },
    connect: { type: "string" },
    orders: { type: "string" },
    "reply-timeout-ms": { type: "string", default: "10000" },
    help: { type: "boolean", default: false },
  },
});

const mode = positionals[0];
if (values.help || !["analyzer", "host"].includes(mode) || (!values.listen && !values.connect)) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}
if (mode === "analyzer" && !SIM_MODELS[values.model]) {
  console.error(`Unknown model ${values.model}. Use one of: ${Object.keys(SIM_MODELS).join(", ")}`);
  process.exit(1);
}

const log = (...parts) => console.log(new Date().toISOString().slice(11, 23), ...parts);

function openLine(onSocket) {
  if (values.connect) {
    const [host, port] = values.connect.split(":");
    const socket = connect({ host, port: Number(port) }, () => {
      log(`connected to ${values.connect}`);
      onSocket(socket);
    });
    socket.on("error", (error) => {
      console.error(`Connection failed: ${error.message}`);
      process.exit(1);
    });
    return;
  }
  const server = createServer((socket) => {
    log(`peer connected from ${socket.remoteAddress}`);
    onSocket(socket);
  });
  server.listen(Number(values.listen), () => log(`listening on ${values.listen}`));
}

function watch(link) {
  link.on("state", (state) => log(`link ${state}`));
  link.on("frame-rejected", ({ reason }) => log(`frame rejected: ${reason}`));
  link.on("send-failed", ({ message }) => log(`send failed: ${message}`));
  link.on("discarded", ({ reason }) => log(`discarded incoming message: ${reason}`));
  link.on("close", () => log("line closed"));
}

const readings = (pairs) =>
  pairs.map((pair) => {
    const [code, rest = ""] = pair.split("=");
    const [value, unit = ""] = rest.split(":");
    return { code, value, unit };
  });

function runAnalyzer(socket) {
  const analyzer = new SimulatedAnalyzer(socket, {
    model: values.model,
    replyTimeoutMs: Number(values["reply-timeout-ms"]),
  });
  watch(analyzer.link);
  analyzer.on("late-reply", ({ sampleId }) => log(`ignored a late reply for ${sampleId}`));
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  prompt.setPrompt(`${values.model}> `);
  prompt.prompt();
  prompt.on("line", async (line) => {
    const [command, id, ...rest] = line.trim().split(/\s+/);
    try {
      if (command === "query" && id) {
        const reply = await analyzer.query({ sampleId: id });
        log(`${id}: ${reply.status}`, reply.tests.map((t) => t.code).join(", "));
      } else if (["result", "rerun", "qc"].includes(command) && id && rest.length) {
        await analyzer.sendResults({ sampleId: id }, readings(rest), {
          rerun: command === "rerun",
          qc: command === "qc",
        });
        log(`sent ${rest.length} result(s) for ${id}`);
      } else if (command === "quit") {
        process.exit(0);
      } else if (command) {
        console.log(USAGE);
      }
    } catch (error) {
      log(`failed: ${error.message}`);
    }
    prompt.prompt();
  });
}

function runHost(socket) {
  const orders = values.orders ? JSON.parse(readFileSync(values.orders, "utf8")) : {};
  const link = new AstmLink(socket, { role: ROLE.HOST });
  watch(link);
  const session = new HostSession({
    link,
    driver: createDriver("cobas"),
    lookupOrder: async (query) =>
      orders[query.sampleId] ? { tests: orders[query.sampleId] } : null,
  });
  session.on("answered", ({ query, tests, elapsedMs }) =>
    log(
      `answered ${query.sampleId}: ${tests.map((t) => t.code).join(", ") || "no order"} in ${elapsedMs} ms`,
    ),
  );
  session.on("cancelled", (query) => log(`analyzer cancelled its query for ${query.sampleId}`));
  session.on("results", (samples) => {
    for (const sample of samples) {
      const lines = sample.results.map(
        (r) =>
          `${r.code}=${r.comparator ?? ""}${r.value ?? "-"} ${r.unit} ${r.flag}${r.rerun ? " rerun" : ""}${r.alarms.length ? ` alarms ${r.alarms.join(",")}` : ""}`,
      );
      log(`${sample.qc ? "QC" : "results"} ${sample.sampleId}:`, lines.join("; "));
    }
  });
  session.on("error", (error) => log(`error: ${error.message}`));
}

openLine(mode === "analyzer" ? runAnalyzer : runHost);
