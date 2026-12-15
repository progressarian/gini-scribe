import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { SimulatedAnalyzer } from "../src/sim/analyzer.js";
import { transferOf } from "./support/transfer.js";
import { KEY, fakeScribe, serialAnalyzer, until } from "./support/scribe.js";

const CLI = fileURLToPath(new URL("../src/bridge/cli.js", import.meta.url));
const hasSocat = process.platform === "linux" && !spawnSync("socat", ["-V"]).error;

function virtualPort(t, dir, name) {
  const path = join(dir, name);
  const child = spawn("socat", ["-", `PTY,raw,echo=0,link=${path}`]);
  t.after(() => child.kill());
  const heard = [];
  child.stdout.on("data", (chunk) => heard.push(chunk));
  return { path, child, heard };
}

function run(t, dir, scribe, analyzer) {
  const config = join(dir, "config.json");
  writeFileSync(
    config,
    JSON.stringify({
      scribeUrl: scribe.url,
      bridgeKey: KEY,
      allowedPorts: [analyzer.line.port],
      mode: analyzer.mode === "listen" ? "read_only" : "full",
    }),
  );
  const child = spawn(process.execPath, [CLI, "run", "--config", config]);
  t.after(() => child.kill("SIGKILL"));
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  return { child, config, output: () => out };
}

async function bench(t, mode) {
  const dir = mkdtempSync(join(tmpdir(), "gini-serial-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const port = virtualPort(t, dir, "port");
  await until(() => existsSync(port.path));
  const analyzer = serialAnalyzer({ mode });
  analyzer.line = { ...analyzer.line, port: port.path };
  const scribe = await fakeScribe({ configVersion: 1, analyzers: [analyzer] });
  t.after(() => scribe.close());
  const program = run(t, dir, scribe, analyzer);
  await until(() => program.output().includes("is open"));
  const stream = new Duplex({
    read() {},
    write(chunk, _encoding, done) {
      port.child.stdin.write(chunk, done);
    },
  });
  port.child.stdout.on("data", (chunk) => stream.push(chunk));
  return { port, scribe, program, stream };
}

test(
  "the real program hears a serial tap and sends nothing back",
  { skip: !hasSocat },
  async (t) => {
    const { port, scribe, program } = await bench(t, "listen");
    port.child.stdin.write(transferOf("e411/06-results-normal.txt"));
    await until(() => scribe.state.results.size === 1);
    assert.equal([...scribe.state.results.values()][0].listenOnly, true);
    assert.equal(Buffer.concat(port.heard).length, 0);
    program.child.kill("SIGTERM");
    await until(() => program.child.exitCode === 0);
  },
);

test("the real program answers the analyzer once it is live", { skip: !hasSocat }, async (t) => {
  const { scribe, stream } = await bench(t, "host_query");
  const analyzer = new SimulatedAnalyzer(stream, { replyTimeoutMs: 5000 });
  const reply = await analyzer.query({ sampleId: "G22737-S" });
  assert.deepEqual(
    reply.tests.map((x) => x.code),
    ["10"],
  );
  await analyzer.sendResults({ sampleId: "G22737-S" }, [{ code: "10", value: "2.61" }]);
  await until(() => scribe.state.results.size === 1);
  assert.equal([...scribe.state.results.values()][0].listenOnly, false);
  analyzer.close();
});

test("check reports a wrong key without opening a port", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gini-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scribe = await fakeScribe({ configVersion: 1, analyzers: [] });
  t.after(() => scribe.close());
  const config = join(dir, "config.json");
  const bridgeKey = KEY.replace("a1a1", "b2b2");
  writeFileSync(config, JSON.stringify({ scribeUrl: scribe.url, bridgeKey, allowedPorts: [] }));
  const child = spawn(process.execPath, [CLI, "check", "--config", config]);
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  await until(() => child.exitCode !== null);
  assert.equal(child.exitCode, 1);
  assert.match(errors, /bad key/);
});
