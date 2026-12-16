import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Bridge, permitted, refusal } from "../src/bridge/bridge.js";
import { checkLocalConfig } from "../src/bridge/localConfig.js";
import { createLog } from "../src/bridge/log.js";
import { Outbox } from "../src/bridge/outbox.js";
import { payloadFor } from "../src/bridge/payload.js";
import { ScribeClient } from "../src/bridge/scribeClient.js";
import { openTransport, serialCommand } from "../src/bridge/transport.js";
import { createDriver } from "../src/drivers/index.js";
import { loadFixture } from "./support/fixtures.js";
import { transferOf } from "./support/transfer.js";
import { KEY, fakeScribe, serialAnalyzer, until } from "./support/scribe.js";

const RESULTS = loadFixture("e411/06-results-normal.txt");
const TRANSFER = transferOf("e411/06-results-normal.txt");

function quietLog() {
  const lines = [];
  const add = (message) => lines.push(message);
  return { lines, info: add, warn: add, error: add };
}

async function rig(
  t,
  { analyzers = [serialAnalyzer()], allowedPorts = ["COM7", "COM8"], mode, lines } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "gini-bridge-"));
  const scribe = await fakeScribe({ configVersion: 1, analyzers });
  const opened = [];
  const closed = [];
  const log = quietLog();
  const make = (url = scribe.url) => {
    const local = checkLocalConfig(
      { scribeUrl: url, bridgeKey: KEY, allowedPorts, dataDir: dir, mode, lines },
      join(dir, "config.json"),
    );
    return new Bridge({
      local,
      client: new ScribeClient({ ...local, timeoutMs: 500 }),
      log,
      version: "test",
      pollMs: 40,
      outboxOptions: { minDelayMs: 20, maxDelayMs: 60 },
      lineOptions: {
        minRetryMs: 20,
        open: async (line, options) => {
          const stream = new PassThrough();
          opened.push({ port: line.port, ...options, stream });
          return {
            stream,
            close: () => {
              closed.push(line.port);
              stream.destroy();
            },
          };
        },
      },
    });
  };
  const bridges = [];
  t.after(async () => {
    for (const bridge of bridges) await bridge.stop();
    scribe.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const start = async (url) => {
    const bridge = make(url);
    bridges.push(bridge);
    await bridge.start();
    return bridge;
  };
  return { scribe, opened, closed, log, start, dir };
}

test("a heard result reaches Scribe once, marked as listen only", async (t) => {
  const { scribe, opened, log, start } = await rig(t);
  await start();
  assert.equal(opened[0].listenOnly, true);
  opened[0].stream.write(TRANSFER);
  await until(() => scribe.state.results.size === 1);
  opened[0].stream.write(TRANSFER);
  await until(() => scribe.state.posts === 2);
  assert.equal(scribe.state.results.size, 1);
  const [sent] = scribe.state.results.values();
  assert.equal(sent.listenOnly, true);
  assert.equal(sent.analyzerId, 1);
  await until(() => scribe.state.beats.at(-1).analyzers[0]?.linkState === "connected");
  const text = log.lines.join("\n");
  assert.ok(!text.includes(sent.sample.sampleId), "tube barcodes stay out of the log");
});

test("a port outside allowedPorts is never opened, whatever Settings says", async (t) => {
  const other = serialAnalyzer();
  other.line = { ...other.line, port: "COM3" };
  const { opened, scribe, log, start } = await rig(t, { analyzers: [other] });
  await start();
  await until(() => scribe.state.beats.length > 1);
  assert.equal(opened.length, 0);
  assert.equal(scribe.state.beats.at(-1).analyzers[0].linkState, "error");
  assert.equal(log.lines.filter((l) => l.includes("COM3 is not ticked")).length, 1);
});

test("refusal covers unknown modes, missing drivers and a network tap", () => {
  const ports = new Set(["COM7"]);
  assert.equal(refusal(serialAnalyzer(), ports), null);
  assert.match(refusal(serialAnalyzer({ mode: "new" }), ports), /does not know the mode/);
  const noDriver = serialAnalyzer();
  noDriver.model = { ...noDriver.model, driver: "abbott" };
  assert.match(refusal(noDriver, ports), /no driver named abbott/);
  const tcp = serialAnalyzer();
  tcp.line = { ...tcp.line, transport: "tcp-server", port: "5000" };
  assert.match(refusal(tcp, new Set(["5000"])), /Listen only works on a serial tap/);
});

test("changing one analyzer in Settings leaves the others running", async (t) => {
  const second = serialAnalyzer({ id: 2, name: "c311" });
  second.line = { ...second.line, port: "COM8" };
  const { scribe, opened, closed, start } = await rig(t, { analyzers: [serialAnalyzer(), second] });
  await start();
  assert.deepEqual(
    opened.map((o) => o.port),
    ["COM7", "COM8"],
  );
  scribe.state.config = {
    configVersion: 2,
    analyzers: [serialAnalyzer(), { ...second, mode: "off" }],
  };
  await until(() => closed.length);
  assert.deepEqual(closed, ["COM8"]);
  assert.equal(opened.length, 2);
});

test("a settings change waits for the message in progress", async (t) => {
  const { scribe, opened, closed, start } = await rig(t);
  await start();
  const all = TRANSFER;
  opened[0].stream.write(all.subarray(0, 60));
  scribe.state.config = { configVersion: 2, analyzers: [serialAnalyzer({ mode: "off" })] };
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(closed.length, 0);
  opened[0].stream.write(all.subarray(60));
  await until(() => closed.length === 1 && scribe.state.results.size === 1);
});

test("with Scribe down, results wait on disk and are sent once after a restart", async (t) => {
  const { scribe, opened, start } = await rig(t);
  const first = await start();
  scribe.state.fail = () => ({ status: 503, body: { error: "down" } });
  opened[0].stream.write(TRANSFER);
  await until(() => scribe.state.posts > 1);
  await first.stop();
  assert.deepEqual(first.outbox.counts(), { pending: 1, dead: 0 });

  const offline = await start("http://127.0.0.1:9");
  assert.equal(offline.lines.size, 1, "starts from the last known settings");
  await offline.stop();

  scribe.state.fail = null;
  const second = await start();
  await until(() => scribe.state.results.size === 1);
  await until(() => second.outbox.counts().pending === 0);
});

test("a lost line is reopened", async (t) => {
  const { opened, start } = await rig(t);
  await start();
  opened[0].stream.destroy();
  await until(() => opened.length === 2);
});

test("only a refusal from Scribe itself is final, and it does not block other results", async (t) => {
  const scribe = await fakeScribe({ configVersion: 1, analyzers: [] });
  const dir = mkdtempSync(join(tmpdir(), "gini-outbox-"));
  const client = new ScribeClient({ scribeUrl: scribe.url, bridgeKey: KEY });
  const log = quietLog();
  const outbox = new Outbox({ dir, send: (p) => client.results(p), log, minDelayMs: 10 });
  t.after(async () => {
    await outbox.stop();
    scribe.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const answers = {
    "refused-1": { status: 400, body: { error: "bad code" } },
    "platform-1": { status: 404, body: { message: "Application not found" } },
    "broken-1": { status: 500, body: { error: "oops" } },
  };
  scribe.state.fail = (body) => answers[body.idempotencyKey];
  for (const key of [...Object.keys(answers), "good-1234"]) outbox.add({ idempotencyKey: key });
  await until(() => scribe.state.results.has("good-1234"));
  await until(() => outbox.counts().dead === 1);
  assert.equal(outbox.counts().pending, 2);
  scribe.state.fail = null;
  await until(() => outbox.counts().pending === 0);
  assert.equal(outbox.counts().dead, 1);
});

test("the same value heard in testing and sent live are two different results", () => {
  const [sample] = createDriver("cobas").parseResults(RESULTS);
  const heard = payloadFor(1, sample, { listenOnly: true }).payload;
  const live = payloadFor(1, sample, { listenOnly: false }).payload;
  assert.notEqual(heard.idempotencyKey, live.idempotencyKey);
  assert.equal(
    payloadFor(1, sample, { listenOnly: true }).payload.idempotencyKey,
    heard.idempotencyKey,
  );
});

test("an unread barcode and an unusable code are handled without losing the other values", () => {
  const sample = {
    sampleId: "",
    generatedId: true,
    results: [
      { code: "10", value: "1", numeric: 1 },
      { code: "bad code", value: "2", numeric: 2 },
    ],
  };
  const { payload, unusable } = payloadFor(1, sample, { listenOnly: true });
  assert.equal(unusable, 1);
  assert.equal(payload.sample.sampleId, "UNREAD");
  assert.equal(payload.sample.barcodeError, true);
  assert.equal(payload.sample.results.length, 1);
});

test("config.json is checked before anything starts", () => {
  const good = { scribeUrl: "https://scribe.example/", bridgeKey: KEY, allowedPorts: ["com7 "] };
  const local = checkLocalConfig(good, "/x/config.json");
  assert.equal(local.scribeUrl, "https://scribe.example");
  assert.deepEqual([...local.allowedPorts], ["COM7"]);
  const bad = (change) => () => checkLocalConfig({ ...good, ...change }, "/x/config.json");
  assert.throws(bad({ scribeUrl: "http://scribe.example" }), /https/);
  assert.throws(bad({ bridgeKey: "nope" }), /bridgeKey/);
  assert.throws(bad({ allowedPorts: undefined }), /allowedPorts/);
  assert.equal(local.pcMode, "read_only");
  assert.throws(bad({ mode: "Full" }), /read_only/);
});

test("on Windows a tap is opened with the listen-only switch, a live line without it", () => {
  const { line } = serialAnalyzer();
  const tap = serialCommand(line, { listenOnly: true, platform: "win32" });
  assert.equal(tap.command, "powershell.exe");
  assert.ok(tap.args.includes("-ListenOnly"));
  const live = serialCommand(line, { listenOnly: false, platform: "win32" });
  assert.ok(!live.args.includes("-ListenOnly"));
});

test("a network line cannot be opened as a tap", async () => {
  await assert.rejects(
    openTransport({ transport: "tcp-server", port: "0" }, { listenOnly: true }),
    /serial tap/,
  );
});

test("the log rotates", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gini-log-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = createLog({ dir, echo: false, maxBytes: 100 });
  for (let i = 0; i < 12; i += 1) log.info(`line ${i} ${"x".repeat(30)}`);
  assert.match(readFileSync(join(dir, "bridge.log"), "utf8"), /line 11/);
  assert.ok(readFileSync(join(dir, "bridge.log.1"), "utf8").length > 0);
});

test("read only is the default and turns every Scribe mode into listening", async (t) => {
  for (const wanted of ["results_only", "host_query"]) {
    const analyzers = [serialAnalyzer({ mode: wanted })];
    const { scribe, opened, start, dir } = await rig(t, { analyzers });
    await start();
    assert.equal(opened[0].listenOnly, true);
    opened[0].stream.write(TRANSFER);
    await until(() => scribe.state.results.size === 1);
    assert.equal([...scribe.state.results.values()][0].listenOnly, true);
    const status = JSON.parse(readFileSync(join(dir, "status.json"), "utf8"));
    assert.equal(status.mode, "read_only");
    assert.deepEqual(
      [status.analyzers[0].scribeMode, status.analyzers[0].mode],
      [wanted, "listen"],
    );
  }
});

test("full mode follows Scribe, so an analyzer still set to listen keeps listening", async (t) => {
  const second = serialAnalyzer({ id: 2, name: "c311", mode: "results_only" });
  second.line = { ...second.line, port: "COM8" };
  const { opened, start } = await rig(t, { analyzers: [serialAnalyzer(), second], mode: "full" });
  await start();
  assert.deepEqual(
    opened.map((o) => [o.port, o.listenOnly]),
    [
      ["COM7", true],
      ["COM8", false],
    ],
  );
});

test("read only never opens a network line and leaves Off and unknown modes alone", () => {
  const tcp = serialAnalyzer({ mode: "results_only" });
  tcp.line = { ...tcp.line, transport: "tcp-server", port: "5000" };
  assert.match(refusal(permitted(tcp, "read_only"), new Set(["5000"])), /Listen only works/);
  assert.equal(permitted(serialAnalyzer({ mode: "off" }), "read_only").mode, "off");
  assert.equal(permitted(serialAnalyzer({ mode: "new" }), "read_only").mode, "new");
});

test("the status file says when the bridge stopped", async (t) => {
  const { start, dir } = await rig(t);
  const bridge = await start();
  assert.equal(JSON.parse(readFileSync(join(dir, "status.json"), "utf8")).running, true);
  await bridge.stop();
  assert.equal(JSON.parse(readFileSync(join(dir, "status.json"), "utf8")).running, false);
});

test("a connection changed on the PC replaces Scribe's, but only on a ticked port", async (t) => {
  const lines = { 1: { port: "COM8", baud: 19200, parity: "even" } };
  const { opened, start } = await rig(t, { lines });
  await start();
  assert.deepEqual([opened[0].port, opened[0].listenOnly], ["COM8", true]);

  const blocked = await rig(t, { lines: { 1: { port: "COM3" } } });
  await blocked.start();
  assert.equal(blocked.opened.length, 0);
  assert.equal(blocked.log.lines.filter((l) => l.includes("COM3 is not ticked")).length, 1);
});

test("two analyzers cannot be put on one port", async (t) => {
  const second = serialAnalyzer({ id: 2, name: "c311" });
  second.line = { ...second.line, port: "COM8" };
  const { opened, log, start } = await rig(t, {
    analyzers: [serialAnalyzer(), second],
    lines: { 2: { port: "com7" } },
  });
  await start();
  assert.equal(opened.length, 1);
  assert.ok(log.lines.some((l) => l.includes("c311") && l.includes("already used by e411")));
});
