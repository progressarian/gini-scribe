#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Bridge, planLines } from "./bridge.js";
import { loadLocalConfig, normalPort } from "./localConfig.js";
import { LINE_CHOICES } from "./lineOverrides.js";
import { createLog } from "./log.js";
import { listPorts } from "./ports.js";
import { ScribeClient } from "./scribeClient.js";
import { SETTINGS, bridgeOptions, logOptions } from "./settings.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

const USAGE = `Gini Lab Bridge ${version}

  ports   list this PC's COM ports (opens none of them)
  check   test the settings and the connection to Scribe (opens no port)
  run     start the bridge
  settings  list every setting with its default and limits

  --config <path>   settings file (default: config.json beside the program)`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: "string" },
    json: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});
const configPath = resolve(values.config ?? `${ROOT}config.json`);

const scribeClient = (local) =>
  new ScribeClient({ ...local, timeoutMs: local.settings.scribeTimeoutSeconds * 1000 });

async function ports() {
  const found = await listPorts();
  if (values.json) {
    console.log(JSON.stringify(found));
    return;
  }
  if (!found.length) console.log("No COM ports found");
  for (const { port, name } of found) console.log(`${port}  ${name}`);
}

async function inspect() {
  const local = loadLocalConfig(configPath);
  const config = await scribeClient(local).config();
  const present = new Set((await listPorts()).map(({ port }) => normalPort(port)));
  const analyzers = planLines(config.analyzers, local).map(({ configured, analyzer, reason }) => {
    const { line } = analyzer;
    const missing = line.transport === "serial" && !present.has(normalPort(line.port));
    return {
      id: analyzer.id,
      name: analyzer.name,
      port: line.port,
      mode: analyzer.mode,
      problem: reason ?? (missing ? `${line.port} is not on this PC` : null),
      scribeLine: configured.line,
    };
  });
  return { mode: local.pcMode, allowedPorts: [...local.allowedPorts], analyzers };
}

async function check() {
  const result = await inspect();
  if (values.json) {
    console.log(JSON.stringify(result));
    return;
  }
  console.log(`Mode on this PC: ${result.mode}`);
  console.log(`Allowed ports: ${result.allowedPorts.join(", ") || "none"}`);
  console.log(`Scribe and key: OK, ${result.analyzers.length} analyzer(s) on this bridge`);
  for (const { name, port, mode, problem } of result.analyzers) {
    console.log(
      `${problem ? "PROBLEM" : "OK"}  ${name} on ${port} (${mode})${problem ? `: ${problem}` : ""}`,
    );
  }
  if (result.analyzers.some(({ problem }) => problem)) process.exitCode = 1;
}

async function runBridge() {
  const local = loadLocalConfig(configPath);
  const log = createLog({ dir: local.logDir, ...logOptions(local.settings) });
  const bridge = new Bridge({
    ...bridgeOptions(local.settings),
    local,
    client: scribeClient(local),
    log,
    version,
  });
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    log.info("Stopping");
    await bridge.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  log.info(`Gini Lab Bridge ${version} started in ${local.pcMode} mode`);
  await bridge.start();
}

async function settings() {
  console.log(JSON.stringify({ groups: SETTINGS, lineChoices: LINE_CHOICES }));
}

const command = { ports, check, settings, run: runBridge }[positionals[0]];
if (values.help || !command) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}
command().catch((error) => {
  console.error(`Failed: ${error.message}`);
  process.exit(1);
});
