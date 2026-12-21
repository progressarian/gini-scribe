import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Activity } from "../src/bridge/activity.js";
import { Bridge } from "../src/bridge/bridge.js";
import { checkLocalConfig } from "../src/bridge/localConfig.js";
import { ScribeClient } from "../src/bridge/scribeClient.js";
import { createDriver } from "../src/drivers/index.js";
import { SimulatedAnalyzer } from "../src/sim/analyzer.js";
import { Cable } from "../src/sim/cable.js";
import { loadFixture } from "./support/fixtures.js";
import { FAST, sleep } from "./support/links.js";
import { KEY, fakeScribe, serialAnalyzer, until } from "./support/scribe.js";

const PATIENT = { ...FAST, noResponseMs: 2000, receiveTimeoutMs: 2000 };

const c311 = (overrides = {}) =>
  serialAnalyzer({
    name: "c311",
    mode: "host_query",
    model: {
      code: "cobas-c311",
      driver: "cobas",
      maxBarcodeLength: 13,
      queryTimeoutS: 10,
      noOrderReply: "no_order",
    },
    ...overrides,
  });

const order = (id, accession, codes, overrides = {}) => ({
  id,
  analyzerId: 1,
  accession,
  specimen: "serum",
  tests: codes.map((code) => ({ code })),
  ...overrides,
});

async function rig(t, { analyzer = c311(), mode = "full", answers = true, lineOptions } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "gini-print-"));
  const scribe = await fakeScribe({ configVersion: 1, analyzers: [analyzer] });
  const cable = new Cable();
  const timers = answers ? PATIENT : FAST;
  const machine = answers ? new SimulatedAnalyzer(cable.b, { model: "c311", timers }) : null;
  const lines = [];
  const add = (message) => lines.push(message);
  const local = checkLocalConfig(
    { scribeUrl: scribe.url, bridgeKey: KEY, allowedPorts: ["COM7"], dataDir: dir, mode },
    join(dir, "config.json"),
  );
  const bridge = new Bridge({
    local,
    client: new ScribeClient({ ...local, timeoutMs: 1000 }),
    log: { info: add, warn: add, error: add },
    version: "test",
    pollMs: 40,
    printOrderOptions: { waitSeconds: 1, idleMs: 20, minRetryMs: 20, maxRetryMs: 60 },
    lineOptions: {
      protocol: { timers },
      finishWaitMs: 500,
      open: async () => ({ stream: cable.a, close: () => {} }),
      ...lineOptions,
    },
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await bridge.stop();
  };
  t.after(async () => {
    await stop();
    scribe.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await bridge.start();
  return { scribe, machine, bridge, dir, log: lines, stop };
}

test("an order download follows the manual's batch message", () => {
  const cobas = createDriver("cobas");
  const [header, patient, orderLine, , end] = loadFixture("c311/08-ts-batch.txt");
  const sent = cobas.buildOrderDownload({
    modelCode: "cobas-c311",
    sampleId: "000051",
    specimen: "serum",
    tests: [{ code: "10" }, { code: "30", dilution: "3" }, { code: "40" }],
  });
  assert.equal(sent[0], header);
  assert.equal(sent[1], patient);
  assert.equal(sent[2].replaceAll("\\", "/").replace(/\|\s+000051/, "| 000051"), orderLine);
  assert.equal(sent[3], end);
  assert.equal(sent[2].split("|")[2].length, 13);
});

test("a urine tube, an e 411 and an unpadded number are written correctly", () => {
  const cobas = createDriver("cobas");
  const fields = (overrides) =>
    cobas
      .buildOrderDownload({
        modelCode: "cobas-c311",
        sampleId: "L00081-U",
        specimen: "urine",
        tests: [{ code: "691" }],
        ...overrides,
      })[2]
      .split("|");
  assert.equal(fields()[3], "^^^^S2^SC");
  assert.equal(fields()[15], "2");
  assert.equal(fields({ padSampleId: false })[2], "L00081-U");
  assert.equal(fields({ modelCode: "cobas-e411", specimen: "serum" })[2], "L00081-U");
  assert.throws(() => fields({ specimen: "unknown" }), /sample type unknown/);
  assert.throws(() => fields({ modelCode: "sysmex-xn330" }), /cannot be sent to the model/);
  assert.throws(() => fields({ tests: [] }), /at least one test/);
});

test("a printed order reaches the machine without it asking, and only once", async (t) => {
  const { scribe, machine, log } = await rig(t);
  await until(() => scribe.state.beats.at(-1)?.takesOrders?.includes(1));
  scribe.state.printed = [order(7, "L00081-F", ["717"]), order(8, "L00081-S", ["454", "690"])];
  await until(() => scribe.state.sends.length === 2);
  assert.deepEqual(
    machine.batchOrders.map((o) => [o.sampleId, o.tests.map((x) => x.code)]),
    [
      ["L00081-F", ["717"]],
      ["L00081-S", ["454", "690"]],
    ],
  );
  assert.deepEqual(scribe.state.sends[1], {
    id: 8,
    sent: true,
    codes: ["454", "690"],
  });
  await sleep(200);
  assert.equal(machine.batchOrders.length, 2);
  assert.ok(!log.join("\n").includes("L00081"), "tube barcodes stay out of the log");
});

test("the machine can still ask for a tube while orders are being sent", async (t) => {
  const { scribe, machine } = await rig(t);
  scribe.state.printed = Array.from({ length: 5 }, (_, n) => order(n + 1, `L0009${n}-S`, ["690"]));
  const reply = await machine.query({ sampleId: "L00081-S" });
  assert.deepEqual(
    reply.tests.map((x) => x.code),
    ["10"],
  );
  await until(() => machine.batchOrders.length === 5);
});

const saved = (dir, name) => JSON.parse(readFileSync(join(dir, name), "utf8"));

test("the app can show each order, who asked for it, and when its results came", async (t) => {
  const { scribe, machine, dir, bridge, log } = await rig(t);
  assert.equal(saved(dir, "status.json").analyzers[0].contact, "none");
  scribe.state.printed = [
    order(7, "L00081-S", ["454", "690"], { names: ["HDL Cholesterol", "Creatinine"] }),
  ];
  await until(() => scribe.state.sends.length === 1);
  const [sent] = saved(dir, "activity.json").entries;
  assert.deepEqual(
    [sent.machine, sent.tube, sent.askedBy, sent.codes, sent.names, sent.status, sent.tries],
    ["c311", "L00081-S", "label", ["454", "690"], ["HDL Cholesterol", "Creatinine"], "sent", 1],
  );
  const status = saved(dir, "status.json").analyzers[0];
  assert.equal(status.contact, "talking");
  assert.ok(status.heardAt);
  await until(() => scribe.state.beats.at(-1).analyzers[0].contact === "talking");

  await machine.sendResults({ sampleId: "L00081-S" }, [{ code: "690", value: "1.1" }]);
  await until(() => saved(dir, "activity.json").entries[0].status === "results");
  assert.deepEqual(saved(dir, "activity.json").entries[0].done, ["690"]);

  await machine.query({ sampleId: "L00082-S" });
  await until(() => saved(dir, "activity.json").entries.length === 2);
  const [asked] = saved(dir, "activity.json").entries;
  assert.deepEqual([asked.tube, asked.askedBy, asked.status], ["L00082-S", "machine", "sent"]);
  assert.ok(bridge.lines.get(1).lastOrderAt);
  assert.ok(!log.join("\n").includes("L0008"), "tube barcodes stay out of the log");
});

test("an open port with a silent machine is never shown as connected", async (t) => {
  const { scribe, bridge, dir } = await rig(t, { answers: false });
  scribe.state.printed = [order(3, "L00081-F", ["717"])];
  await until(() => scribe.state.sends.length === 1);
  scribe.state.printed = [order(3, "L00081-F", ["717"])];
  await until(() => scribe.state.sends.length === 2);
  assert.equal(bridge.activity.entries[0].tries, 2);
  const status = saved(dir, "status.json").analyzers[0];
  assert.deepEqual(
    [status.linkState, status.contact, status.heardAt],
    ["connected", "silent", null],
  );
  const { entries } = saved(dir, "activity.json");
  assert.equal(entries.length, 1, "a retry updates the same line");
  assert.equal(entries[0].tube, "L00081-F");
  await until(() => scribe.state.beats.at(-1).analyzers[0].contact === "silent");
});

test("the list of sent tests survives a restart, stays short and drops old lines", () => {
  const dir = mkdtempSync(join(tmpdir(), "gini-activity-"));
  const path = join(dir, "activity.json");
  const log = { warn: assert.fail };
  let now = Date.parse("2026-12-21T10:00:00Z");
  const open = () => new Activity({ path, log, keep: 3, keepDays: 7, now: () => now });
  const analyzer = { id: 1, name: "c311" };
  const first = open();
  for (let id = 1; id <= 4; id += 1) first.sending(analyzer, order(id, `L${id}-S`, ["690"])).sent();
  first.sending(analyzer, order(5, "L5-S", ["690"]));
  const second = open();
  assert.deepEqual(
    second.entries.map((entry) => [entry.tube, entry.status, entry.problem]),
    [
      ["L5-S", "not_sent", "stopped"],
      ["L4-S", "sent", null],
      ["L3-S", "sent", null],
    ],
  );
  now += 8 * 86400000;
  second.received(analyzer, "P_1", ["717"]);
  assert.deepEqual(
    second.entries.map((entry) => [entry.tube, entry.askedBy, entry.status]),
    [["P_1", "none", "results"]],
  );
  rmSync(dir, { recursive: true, force: true });
});

test("a silent machine is reported with the reason and the order is not marked sent", async (t) => {
  const { scribe } = await rig(t, { answers: false });
  scribe.state.printed = [order(3, "L00081-F", ["717"]), order(4, "L00082-F", ["717"])];
  await until(() => scribe.state.sends.length === 1);
  assert.deepEqual(scribe.state.sends[0], {
    id: 3,
    sent: false,
    codes: ["717"],
    problem: "no_answer",
  });
});

test("if Scribe drops out after a send, the order is not sent twice", async (t) => {
  const { scribe, machine } = await rig(t);
  let failures = 3;
  scribe.state.failSend = () => failures-- > 0;
  scribe.state.printed = [order(5, "L00081-F", ["717"])];
  await until(() => scribe.state.sends.length === 1);
  assert.equal(machine.batchOrders.length, 1);
});

for (const [name, options] of [
  ["Read only on this PC", { mode: "read_only" }],
  ["Results only in Scribe", { analyzer: c311({ mode: "results_only" }) }],
]) {
  test(`${name} never sends an order`, async (t) => {
    const { scribe, machine } = await rig(t, options);
    scribe.state.printed = [order(6, "L00081-F", ["717"])];
    await until(() => scribe.state.beats.length > 3);
    assert.deepEqual(scribe.state.beats.at(-1).takesOrders, []);
    assert.equal(machine.batchOrders.length, 0);
    assert.equal(scribe.state.sends.length, 0);
  });
}

test("stopping does not wait for the open request to Scribe", async (t) => {
  const { stop } = await rig(t);
  await sleep(100);
  const started = Date.now();
  await stop();
  assert.ok(Date.now() - started < 700);
});
