import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { AstmLink, LINK_STATE, ROLE } from "../src/astm/link.js";
import { Cable } from "../src/sim/cable.js";
import { frameRecords } from "../src/astm/frame.js";
import { loadFixture } from "./support/fixtures.js";
import { FAST, nextMessage, pair, sleep } from "./support/links.js";

const results = loadFixture("c311/04-results-normal.txt");
const reply = loadFixture("e411/02-ts-reply.txt");

test("the instrument sends a message: ENQ/ACK, one ACKed frame per record, EOT", async () => {
  const { cable, host, instrument } = pair();
  const received = nextMessage(host);
  assert.deepEqual(await instrument.send(results), { frames: results.length });
  assert.deepEqual(await received, results);
  assert.equal(cable.transcript("a"), "<ACK>".repeat(results.length + 1));
  assert.match(cable.transcript("b"), /^<ENQ><STX>1H\|.*<EOT>$/);
  assert.equal(host.state, LINK_STATE.IDLE);
  assert.equal(instrument.state, LINK_STATE.IDLE);
});

test("the host sends too, and queued messages go one after another", async () => {
  const { host, instrument } = pair();
  const got = [];
  instrument.on("message", (m) => got.push(m));
  await Promise.all([host.send(reply), host.send(loadFixture("e411/03-ts-reply-no-order.txt"))]);
  await sleep(10);
  assert.deepEqual(got, [reply, loadFixture("e411/03-ts-reply-no-order.txt")]);
});

test("a record over 240 bytes crosses the link in ETB frames and arrives whole", async () => {
  const { host, instrument } = pair();
  const long = ["H|\\^&", `C|1|L|${"Z".repeat(700)}|G`, "L|1|N"];
  const received = nextMessage(host);
  assert.deepEqual(await instrument.send(long), { frames: 5 });
  assert.deepEqual(await received, long);
});

test("a frame with a bad checksum is NAKed, sent again and delivered once", async () => {
  const { cable, host, instrument } = pair();
  let damaged = false;
  cable.tamper("b", (bytes) => {
    if (damaged || bytes[0] !== 0x02 || bytes[1] !== 0x33) return bytes;
    damaged = true;
    const copy = Buffer.from(bytes);
    copy[copy.length - 3] = copy[copy.length - 3] === 0x30 ? 0x31 : 0x30;
    return copy;
  });
  const rejected = once(host, "frame-rejected");
  const retried = once(instrument, "frame-retry");
  const got = [];
  host.on("message", (m) => got.push(m));
  await instrument.send(results);
  await sleep(10);
  assert.match((await rejected)[0].reason, /checksum/);
  assert.deepEqual((await retried)[0], { index: 2, tries: 1 });
  assert.deepEqual(got, [results]);
});

test("if our ACK arrives garbled the frame is sent again, ACKed, and not stored twice", async () => {
  const { cable, host, instrument } = pair();
  let dropped = false;
  cable.tamper("a", (bytes) => {
    if (dropped || host.received.length !== 2) return bytes;
    dropped = true;
    return Buffer.from("?");
  });
  const received = nextMessage(host);
  await instrument.send(results);
  assert.deepEqual(await received, results);
  assert.equal(dropped, true);
});

test("a busy receiver (NAK to ENQ) is retried 6 times, then given up on", async () => {
  const cable = new Cable();
  const instrument = new AstmLink(cable.b, { role: ROLE.INSTRUMENT, timers: FAST });
  let enqs = 0;
  cable.a.on("data", () => {
    enqs += 1;
    cable.a.write(Buffer.from([0x15]));
  });
  await assert.rejects(instrument.send(results), { code: "busy" });
  assert.equal(enqs, 7);
  assert.match(cable.transcript("b"), /<EOT>$/);
});

test("no answer at all: the sender waits, sends EOT and reports it", async () => {
  const cable = new Cable();
  const instrument = new AstmLink(cable.b, { role: ROLE.INSTRUMENT, timers: FAST });
  await assert.rejects(instrument.send(results), { code: "no-response" });
  assert.equal(cable.transcript("b"), "<ENQ><EOT>");
  assert.equal(instrument.state, LINK_STATE.IDLE);
});

test("a frame NAKed again after 6 retries ends the transfer with EOT", async () => {
  const cable = new Cable();
  const instrument = new AstmLink(cable.b, { role: ROLE.INSTRUMENT, timers: FAST });
  let replies = 0;
  cable.a.on("data", () => {
    replies += 1;
    cable.a.write(Buffer.from([replies === 1 ? 0x06 : 0x15]));
  });
  await assert.rejects(instrument.send(results), { code: "rejected" });
  assert.equal(replies, 8);
});

test("contention: both send ENQ, the host yields, the instrument's message goes first", async () => {
  const { host, instrument } = pair();
  const order = [];
  host.on("message", () => order.push("host got results"));
  instrument.on("message", () => order.push("instrument got reply"));
  const yielded = once(host, "contention");
  await Promise.all([host.send(reply), instrument.send(results)]);
  await sleep(10);
  assert.deepEqual((await yielded)[0], { yielded: true });
  assert.deepEqual(order, ["host got results", "instrument got reply"]);
});

test("a receiver left mid-message discards it after the timeout and goes idle", async () => {
  const cable = new Cable();
  const host = new AstmLink(cable.a, { role: ROLE.HOST, timers: FAST });
  const discarded = once(host, "discarded");
  const got = [];
  host.on("message", (m) => got.push(m));
  cable.b.write(Buffer.from([0x05]));
  await sleep(5);
  cable.b.write(frameRecords(["H|\\^&"])[0]);
  assert.match((await discarded)[0].reason, /timed out/);
  assert.deepEqual(got, []);
  assert.equal(host.state, LINK_STATE.IDLE);
});

test("unplugging mid-transfer fails the send and delivers nothing", async () => {
  const { cable, host, instrument } = pair({ cable: new Cable({ latencyMs: 2 }) });
  const got = [];
  host.on("message", (m) => got.push(m));
  instrument.on(
    "state",
    (state) => state === LINK_STATE.SENDING && setTimeout(() => cable.unplug(), 5),
  );
  await assert.rejects(instrument.send(results), { code: "closed" });
  await sleep(20);
  assert.deepEqual(got, []);
  assert.equal(host.state, LINK_STATE.CLOSED);
  await assert.rejects(host.send(reply), { code: "closed" });
});
