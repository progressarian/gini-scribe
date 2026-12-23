import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";
import { AstmLink, FRAMING, ROLE } from "../src/astm/link.js";
import { frameRecords } from "../src/astm/frame.js";
import { PlainReader } from "../src/astm/plain.js";
import { AnalyzerLine } from "../src/bridge/analyzerLine.js";
import { createDriver } from "../src/drivers/index.js";
import { HostSession } from "../src/host/session.js";
import { Cable } from "../src/sim/cable.js";
import { SimulatedSysmex } from "../src/sim/sysmex.js";
import { loadFixture } from "./support/fixtures.js";
import { FAST, sleep } from "./support/links.js";

const TIMERS = { ...FAST, plainEndMs: 40 };
const RESULT = [
  "H|\\^&|||XN-330^00-01^11001^^^^12345678||||||||E1394-97",
  "P|1",
  "O|1||2^1^            1234567890^B|^^^^WBC\\^^^^HGB||20261223120000|||||N||||||||||||||F",
  "R|1|^^^^WBC^1|7.10|10*3/uL||N||F||||20261223120000",
  "R|2|^^^^HGB^1|13.2|g/dL||N||F||||20261223120000",
  "L|1|N",
];
const until = async (check) => {
  const deadline = Date.now() + 3000;
  while (!check() && Date.now() < deadline) await sleep(5);
};
const plainText = (records, end = "\r") => records.map((record) => `${record}${end}`).join("");

const ENQ = Buffer.from([0x05]);
const EOT = Buffer.from([0x04]);

function host(framing = FRAMING.AUTO) {
  const cable = new Cable();
  const link = new AstmLink(cable.a, { role: ROLE.HOST, timers: TIMERS, framing });
  const seen = { messages: [], discarded: [], noise: 0, framing: [] };
  link.on("message", (records) => seen.messages.push(records));
  link.on("discarded", (dropped) => seen.discarded.push(dropped));
  link.on("noise", ({ bytes }) => (seen.noise += bytes));
  link.on("framing", (name) => seen.framing.push(name));
  return { cable, link, seen, say: (text) => cable.b.write(Buffer.from(text, "latin1")) };
}

const recordingLog = () => {
  const lines = [];
  const add = (level) => (message) => lines.push(`${level} ${message}`);
  return { lines, info: add("INFO"), warn: add("WARN"), error: add("ERROR") };
};

function machine({ driver = "sysmex", line, ...options }) {
  const samples = [];
  const unreadable = [];
  const log = recordingLog();
  const analyzerLine = new AnalyzerLine({
    analyzer: {
      id: 1,
      name: "Machine",
      mode: "results_only",
      line,
      model: { driver, queryTimeoutS: 10 },
    },
    lookupOrder: async () => null,
    onSamples: (received) => samples.push(...received),
    onUnreadable: (records, reason) => unreadable.push({ records, reason }),
    log,
    finishWaitMs: 50,
    protocol: { timers: TIMERS },
    ...options,
  });
  return { analyzerLine, samples, unreadable, log };
}

test("plain records are read as one message and nothing is sent back", async () => {
  const { cable, seen, say } = host();
  say(plainText(RESULT));
  await until(() => seen.messages.length === 1);
  assert.deepEqual(seen.messages, [RESULT]);
  assert.deepEqual(seen.framing, [FRAMING.PLAIN]);
  assert.equal(seen.noise, 0);
  assert.equal(cable.transcript("a"), "");
});

test("plain records may arrive one byte at a time and end with CR LF", async () => {
  const { seen, say } = host();
  for (const char of plainText(RESULT, "\r\n")) say(char);
  await until(() => seen.messages.length === 1);
  assert.deepEqual(seen.messages, [RESULT]);
  assert.equal(seen.noise, 0);
  assert.deepEqual(seen.discarded, []);
});

test("two plain messages in one packet are both delivered", async () => {
  const { seen, say } = host();
  say(plainText(RESULT) + plainText(RESULT));
  await until(() => seen.messages.length === 2);
  assert.deepEqual(seen.messages, [RESULT, RESULT]);
});

test("a last record without its CR still completes the message", async () => {
  const { seen, say } = host();
  say(plainText(RESULT).slice(0, -1));
  await until(() => seen.messages.length === 1);
  assert.deepEqual(seen.messages, [RESULT]);
  assert.deepEqual(seen.discarded, []);
});

test("a message cut off half way is reported without its unfinished value", async () => {
  const { seen, say } = host();
  say(`${plainText(RESULT.slice(0, 4))}R|2|^^^^HGB^1|1`);
  await until(() => seen.discarded.length);
  assert.deepEqual(seen.messages, []);
  assert.equal(seen.discarded.length, 1);
  assert.deepEqual(seen.discarded[0].records, RESULT.slice(0, 4));
});

test("a line closed during a plain message reports what was received", async () => {
  const { cable, link, seen, say } = host();
  say(plainText(RESULT.slice(0, 5)));
  await until(() => link.plainReader.records.length === 5);
  cable.unplug();
  await until(() => seen.discarded.length);
  assert.match(seen.discarded[0].reason, /line closed/);
  assert.equal(seen.discarded[0].records.length, 5);
});

test("results without a header or terminator are kept, never mixed with the next sample", async () => {
  const { seen, say } = host();
  say(plainText(RESULT.slice(2)));
  say(plainText(RESULT.slice(0, 5)));
  say(plainText(RESULT));
  await until(() => seen.messages.length === 1);
  assert.deepEqual(seen.messages, [RESULT]);
  assert.deepEqual(
    seen.discarded.map(({ reason }) => reason),
    ["the message had no header record", "the message had no terminator record"],
  );
});

test("an endless message is dropped instead of filling the memory", () => {
  const reader = new PlainReader({ maxChars: 60 });
  const events = [...Buffer.from(plainText(RESULT))].flatMap((byte) => reader.push(byte));
  assert.equal(events[0].reason, "the message was too long");
});

test("the same line follows a machine switched between the two formats", async () => {
  const { cable, seen, say } = host();
  say(plainText(RESULT));
  await until(() => seen.messages.length === 1);
  cable.b.write(ENQ);
  for (const frame of frameRecords(RESULT)) cable.b.write(frame);
  cable.b.write(EOT);
  await until(() => seen.messages.length === 2);
  say(plainText(RESULT));
  await until(() => seen.messages.length === 3);
  assert.deepEqual(seen.messages, [RESULT, RESULT, RESULT]);
  assert.deepEqual(seen.framing, [FRAMING.PLAIN, FRAMING.FRAMED, FRAMING.PLAIN]);
});

test("a machine that sends plain records gets its order as plain records", async () => {
  const cable = new Cable();
  const link = new AstmLink(cable.a, { timers: TIMERS, framing: FRAMING.AUTO });
  const samples = [];
  new HostSession({
    link,
    driver: createDriver("sysmex"),
    lookupOrder: async () => ({ tests: [{ code: "WBC" }, { code: "HGB" }] }),
    onResults: async (received) => samples.push(...received),
  });
  const analyzer = new SimulatedSysmex(cable.b, {
    timers: TIMERS,
    replyTimeoutMs: 3000,
    framing: FRAMING.PLAIN,
  });
  const reply = await analyzer.query({ sampleId: "L00070" });
  assert.equal(reply.status, "ordered");
  assert.deepEqual(reply.tests, [{ code: "WBC" }, { code: "HGB" }]);
  assert.doesNotMatch(cable.transcript(), /<ENQ>|<ACK>|<STX>|<EOT>/);
  await analyzer.sendResults({ sampleId: "L00070" }, [{ code: "WBC", value: "7.1" }]);
  await until(() => samples.length);
  assert.equal(samples[0].sampleId, "L00070");
  assert.equal(samples[0].results[0].value, "7.1");
  analyzer.close();
});

for (const framing of [FRAMING.PLAIN, FRAMING.FRAMED]) {
  test(`the network machine delivers ${framing} results over a real socket`, async (t) => {
    const { analyzerLine, samples, log } = machine({
      line: { transport: "tcp-server", port: "0" },
    });
    await analyzerLine.start();
    const socket = connect(analyzerLine.transport.server.address().port, "127.0.0.1");
    t.after(async () => {
      socket.destroy();
      await analyzerLine.stop();
    });
    const analyzer = new SimulatedSysmex(socket, { timers: TIMERS, framing });
    await analyzer.sendResults({ sampleId: "G1-W" }, [{ code: "WBC", value: "7.1" }]);
    await until(() => samples.length);
    assert.equal(samples[0].sampleId, "G1-W");
    assert.equal(analyzerLine.status().contact, "talking");
    assert.ok(log.lines.some((entry) => entry.includes("the machine sends")));
    analyzer.close();
  });
}

const SERIAL_MACHINES = [
  ["cobas", "c311/04-results-normal.txt"],
  ["cobas", "e411/06-results-normal.txt"],
  ["biorad", "d10/01-results-a1c.txt"],
];

for (const [driver, fixture] of SERIAL_MACHINES) {
  test(`${fixture} on a COM port is read framed and refused without its checksums`, async () => {
    const cable = new Cable();
    const { analyzerLine, samples, log } = machine({
      driver,
      line: { transport: "serial", port: "COM4" },
      open: async () => ({ stream: cable.a, close: () => cable.a.destroy() }),
    });
    await analyzerLine.start();
    const records = loadFixture(fixture);
    cable.b.write(Buffer.from(plainText(records), "latin1"));
    await until(() => log.lines.some((entry) => entry.includes("unreadable bytes")));
    assert.equal(samples.length, 0);
    assert.ok(log.lines.some((entry) => /unreadable bytes.*speed and parity/.test(entry)));
    const instrument = new AstmLink(cable.b, { role: ROLE.INSTRUMENT, timers: TIMERS });
    await instrument.send(records);
    await until(() => samples.length);
    assert.ok(samples[0].results.length > 0);
    instrument.close();
    await analyzerLine.stop();
  });
}

test("bytes in no known format are logged once with advice and never as patient text", async () => {
  const cable = new Cable();
  const { analyzerLine, log } = machine({
    line: { transport: "tcp-client", port: "5000" },
    open: async () => ({ stream: cable.a, close: () => cable.a.destroy() }),
  });
  await analyzerLine.start();
  cable.b.write(Buffer.from("MSH|SOMEONE^NAME\r"));
  cable.b.write(Buffer.from("PID|SOMEONE^NAME\r"));
  await until(() => analyzerLine.noiseBytes === 17);
  const warnings = log.lines.filter((entry) => entry.includes("unreadable bytes"));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /17 unreadable bytes.*host format.*ASTM/);
  assert.doesNotMatch(log.lines.join("\n"), /SOMEONE/);
  await analyzerLine.stop();
});
