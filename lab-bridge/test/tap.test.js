import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { ACK, ENQ, EOT, NAK } from "../src/astm/constants.js";
import { frameRecords } from "../src/astm/frame.js";
import { AstmLink, ROLE } from "../src/astm/link.js";
import { AstmTap } from "../src/astm/tap.js";
import { createDriver } from "../src/drivers/index.js";
import { HostSession } from "../src/host/session.js";
import { SimulatedAnalyzer } from "../src/sim/analyzer.js";
import { Cable } from "../src/sim/cable.js";
import { FAST, sleep } from "./support/links.js";

const RECORDS = ["H|\\^&", "P|1", "O|1", "R|1|^^^10|2.61", "L|1|N"];

function listen(options) {
  const source = new PassThrough();
  const tap = new AstmTap(source, options);
  const seen = { messages: [], discarded: [], noise: 0 };
  tap.on("message", (m) => seen.messages.push(m));
  tap.on("discarded", (d) => seen.discarded.push(d.reason));
  tap.on("noise", (n) => (seen.noise += n.bytes));
  const feed = (...parts) => {
    for (const part of parts) tap.handleBytes(Buffer.from(part));
  };
  return { source, tap, seen, feed };
}

test("a transfer is read from the analyzer's side alone", () => {
  const { seen, feed } = listen();
  feed([ENQ], ...frameRecords(RECORDS), [EOT]);
  assert.deepEqual(seen.messages, [RECORDS]);
  assert.deepEqual(seen.discarded, []);
});

test("bytes split anywhere give the same message", () => {
  const { seen, feed } = listen();
  const all = Buffer.concat([Buffer.from([ENQ]), ...frameRecords(RECORDS), Buffer.from([EOT])]);
  for (const byte of all) feed([byte]);
  assert.deepEqual(seen.messages, [RECORDS]);
});

test("a frame resent after the real host refused it is counted once", () => {
  const { seen, feed } = listen();
  const frames = frameRecords(RECORDS);
  feed([ENQ], frames[0], frames[1], frames[1], frames[2], frames[3], frames[3], frames[4], [EOT]);
  assert.deepEqual(seen.messages, [RECORDS]);
});

test("a damaged frame followed by its resend is recovered", () => {
  const { seen, feed } = listen();
  const frames = frameRecords(RECORDS);
  const damaged = Buffer.from(frames[3]);
  damaged[4] ^= 1;
  feed([ENQ], ...frames.slice(0, 3), damaged, frames[3], frames[4], [EOT]);
  assert.deepEqual(seen.messages, [RECORDS]);
});

test("a missed frame drops the whole message and reports it", () => {
  const { seen, feed } = listen();
  const frames = frameRecords(RECORDS);
  feed([ENQ], ...frames.slice(0, 3), frames[4], [EOT]);
  assert.deepEqual(seen.messages, []);
  assert.deepEqual(seen.discarded, ["frame 5 arrived, 4 expected"]);
});

test("starting in the middle of a transfer loses only that transfer", () => {
  const { seen, feed } = listen();
  const frames = frameRecords(RECORDS);
  feed(...frames.slice(2), [EOT], [ENQ], ...frames, [EOT]);
  assert.deepEqual(seen.messages, [RECORDS]);
  assert.equal(seen.discarded.length, 1);
});

test("a pulled cable and a stalled transfer are reported, an unanswered ENQ is not", async () => {
  const first = listen();
  first.feed([ENQ], frameRecords(RECORDS)[0]);
  first.source.destroy();
  await sleep(10);
  assert.deepEqual(first.seen.discarded, ["the line closed during a transfer"]);

  const second = listen({ idleTimeoutMs: 20 });
  second.feed([ENQ], frameRecords(RECORDS)[0]);
  await sleep(50);
  assert.deepEqual(second.seen.discarded, ["the transfer stopped halfway"]);

  const third = listen();
  third.feed([ENQ], [ENQ], [EOT]);
  assert.deepEqual(third.seen.discarded, []);
});

test("the analyzer's own replies are ignored and a wrong line speed shows as noise", () => {
  const { seen, feed } = listen();
  feed([ACK], [NAK], [ACK]);
  assert.equal(seen.noise, 0);
  feed([0x80, 0xfe, 0x41]);
  assert.equal(seen.noise, 3);
});

async function conversation({ tapped }) {
  const cable = new Cable();
  const host = new AstmLink(cable.a, { role: ROLE.HOST, timers: FAST });
  const hostGot = [];
  new HostSession({
    link: host,
    driver: createDriver("cobas"),
    lookupOrder: async () => ({ tests: [{ code: "10" }] }),
    onResults: async (samples) => hostGot.push(...samples),
  });
  const analyzer = new SimulatedAnalyzer(cable.b, { timers: FAST, replyTimeoutMs: 1000 });
  const tapGot = [];
  let written = 0;
  if (tapped) {
    const copy = new PassThrough();
    copy.write = () => {
      written += 1;
      return true;
    };
    cable.b.write = (
      (write) =>
      (chunk, ...rest) => {
        const sent = write.call(cable.b, chunk, ...rest);
        copy.emit("data", Buffer.from(chunk));
        return sent;
      }
    )(cable.b.write);
    const tap = new AstmTap(copy);
    const driver = createDriver("cobas");
    tap.on("message", (m) => tapGot.push(...(driver.parseResults(m) ?? [])));
  }
  let corrupt = true;
  cable.tamper("b", (bytes) => {
    if (!corrupt || bytes.length < 30) return bytes;
    corrupt = false;
    const copy = Buffer.from(bytes);
    copy[5] ^= 1;
    return copy;
  });
  await analyzer.query({ sampleId: "G22737-S" });
  const at = new Date("2026-12-15T10:00:00Z");
  await analyzer.sendResults({ sampleId: "G22737-S" }, [{ code: "10", value: "2.61" }], { at });
  await sleep(30);
  const transcript = cable.log.map((e) => `${e.from}:${e.bytes.toString("hex")}`);
  analyzer.close();
  host.close();
  return { transcript, hostGot, tapGot, written };
}

test("the real host's conversation is byte-for-byte the same with the tap listening", async () => {
  const without = await conversation({ tapped: false });
  const withTap = await conversation({ tapped: true });
  assert.ok(without.transcript.length > 10);
  assert.deepEqual(withTap.transcript, without.transcript);
  assert.equal(withTap.written, 0);
  assert.deepEqual(withTap.tapGot, withTap.hostGot);
  assert.equal(withTap.tapGot.length, 1);
});

test("the tap has no way to send", () => {
  const { tap } = listen();
  assert.equal(tap.send, undefined);
  assert.equal(tap.write, undefined);
});
