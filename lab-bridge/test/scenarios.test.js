import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { AstmLink, ROLE } from "../src/astm/link.js";
import { createDriver } from "../src/drivers/index.js";
import { HostSession } from "../src/host/session.js";
import { SimulatedAnalyzer } from "../src/sim/analyzer.js";
import { Cable } from "../src/sim/cable.js";
import { FAST, sleep } from "./support/links.js";

const ORDERS = {
  G22737: { tests: [{ code: "10" }, { code: "30", dilution: "2" }] },
  L00001: { tests: [{ code: "20" }] },
};

function rig({
  model = "e411",
  lookupDelayMs = 0,
  replyTimeoutMs = 300,
  replyBudgetMs = 1000,
  cable = new Cable(),
} = {}) {
  const host = new AstmLink(cable.a, { role: ROLE.HOST, timers: FAST });
  const received = [];
  const lookups = [];
  const session = new HostSession({
    link: host,
    driver: createDriver("cobas"),
    replyBudgetMs,
    lookupOrder: async (query) => {
      lookups.push(query.sampleId);
      if (lookupDelayMs) await sleep(lookupDelayMs);
      return ORDERS[query.sampleId] ?? null;
    },
    onResults: async (samples) => received.push(...samples),
  });
  const analyzer = new SimulatedAnalyzer(cable.b, { model, timers: FAST, replyTimeoutMs });
  return { cable, host, session, analyzer, received, lookups };
}

const tube = (sampleId, extra = {}) => ({
  sampleId,
  sequenceNo: "40",
  rackId: "0",
  position: "5",
  ...extra,
});

test("scenario 1: query -> order -> results", async () => {
  const { analyzer, session, received } = rig();
  const answered = once(session, "answered");
  const reply = await analyzer.query(tube("G22737", { padTo: 22 }));
  assert.equal(reply.status, "ordered");
  assert.deepEqual(reply.tests, [
    { code: "10", dilution: "" },
    { code: "30", dilution: "2" },
  ]);
  assert.equal((await answered)[0].query.rawSampleId, "G22737".padStart(22));
  await analyzer.sendResults(tube("G22737", { padTo: 22 }), [
    { code: "10", value: "2.61", unit: "uIU/mL" },
    { code: "30", dilution: "2", value: "1.32", unit: "ng/dL" },
  ]);
  await sleep(20);
  assert.equal(received.length, 1);
  assert.equal(received[0].sampleId, "G22737");
  assert.deepEqual(
    received[0].results.map((r) => [r.code, r.value, r.unit, r.rerun]),
    [
      ["10", "2.61", "uIU/mL", false],
      ["30", "1.32", "ng/dL", false],
    ],
  );
});

test("scenario 2: an unknown tube gets 'no order', and a misread barcode is never looked up", async () => {
  const { analyzer, lookups } = rig();
  const reply = await analyzer.query(tube("G99999"));
  assert.equal(reply.status, "no-order");
  assert.deepEqual(reply.tests, []);
  assert.equal((await analyzer.query(tube("@40"))).status, "no-order");
  assert.deepEqual(lookups, ["G99999"]);
});

test("scenario 3: Scribe answers too late, the analyzer cancels, and no reply is sent after the cancel", async () => {
  const { analyzer, session } = rig({ lookupDelayMs: 250, replyTimeoutMs: 100 });
  const cancelled = once(session, "cancelled");
  const dropped = once(session, "reply-dropped");
  assert.deepEqual(await analyzer.query(tube("G22737")), { status: "cancelled", tests: [] });
  assert.equal((await cancelled)[0].sampleId, "G22737");
  assert.equal((await dropped)[0].query.sampleId, "G22737");
  await sleep(50);
  assert.deepEqual(analyzer.lateReplies, []);
});

test("scenario 3b: a lookup slower than the reply budget is answered 'no order' in time", async () => {
  const { analyzer, session } = rig({ lookupDelayMs: 400, replyBudgetMs: 60, replyTimeoutMs: 300 });
  const answered = once(session, "answered");
  assert.equal((await analyzer.query(tube("G22737"))).status, "no-order");
  assert.equal((await answered)[0].timedOut, true);
});

test("scenario 4: a QC result is recognised as QC, not as a patient", async () => {
  const { analyzer, received } = rig({ model: "c311" });
  await analyzer.sendResults(
    tube("PCCC1 LOT 123", { rackId: "30085", position: "085" }),
    [{ code: "10", value: "1.26", unit: "ulU/mL", flag: "L", alarm: "45" }],
    { qc: true },
  );
  await sleep(20);
  assert.equal(received[0].qc, true);
  assert.equal(received[0].sampleId, "PCCC1 LOT 123");
  assert.deepEqual(received[0].results[0].alarms, ["45"]);
});

test("scenario 5: a rerun arrives as status C after the first result", async () => {
  const { analyzer, received } = rig();
  await analyzer.sendResults(tube("L00001"), [
    { code: "20", value: ">100.0", unit: "mg/dL", flag: "HH" },
  ]);
  await analyzer.sendResults(
    tube("L00001"),
    [{ code: "20", value: "142.3", unit: "mg/dL", flag: "H" }],
    { rerun: true },
  );
  await sleep(20);
  assert.deepEqual(
    received.map((s) => [s.results[0].value, s.results[0].comparator, s.results[0].rerun]),
    [
      ["100.0", ">", false],
      ["142.3", null, true],
    ],
  );
});

test("scenario 6: contention — the analyzer's query wins, Scribe's pending message follows", async () => {
  const { analyzer, host, received } = rig();
  const contention = once(host, "contention");
  const pushed = host.send([
    "H|\\^&|||host^1|||||cobas-e411|TSDWN^BATCH|P|1",
    "P|1",
    "O|1|L00001|^^^^S1^SC|^^^20^|R||||||A||||1||||||||||O",
    "L|1|N",
  ]);
  const results = analyzer.sendResults(tube("G22737"), [
    { code: "10", value: "3.10", unit: "uIU/mL" },
  ]);
  await Promise.all([pushed, results]);
  await sleep(30);
  assert.deepEqual((await contention)[0], { yielded: true });
  assert.equal(received.length, 1);
  assert.deepEqual(
    analyzer.batchOrders.map((o) => [o.sampleId, o.tests]),
    [["L00001", [{ code: "20", dilution: "" }]]],
  );
});

test("scenario 7: a bad checksum on the way in is NAKed, resent, and stored once", async () => {
  const { cable, analyzer, host, received } = rig();
  let hit = false;
  cable.tamper("b", (bytes) => {
    if (hit || bytes[0] !== 0x02 || !bytes.includes(0x52)) return bytes;
    hit = true;
    const copy = Buffer.from(bytes);
    copy[copy.length - 4] ^= 0x01;
    return copy;
  });
  const rejected = once(host, "frame-rejected");
  await analyzer.sendResults(tube("G22737"), [{ code: "10", value: "2.00", unit: "uIU/mL" }]);
  await sleep(20);
  assert.match((await rejected)[0].reason, /checksum/);
  assert.equal(received.length, 1);
});

test("scenario 8: the cable is pulled mid-message — nothing half-received is stored", async () => {
  const { cable, analyzer, host, received } = rig({ cable: new Cable({ latencyMs: 2 }) });
  analyzer.link.on("state", (s) => s === "sending" && setTimeout(() => cable.unplug(), 6));
  const results = Array.from({ length: 12 }, (_, i) => ({
    code: String(100 + i),
    value: "1.0",
    unit: "U/L",
  }));
  await assert.rejects(analyzer.sendResults(tube("G22737"), results), { code: "closed" });
  await sleep(20);
  assert.deepEqual(received, []);
  assert.equal(host.state, "closed");
});
