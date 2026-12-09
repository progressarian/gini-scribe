import { test } from "node:test";
import assert from "node:assert/strict";
import { AstmLink, ROLE } from "../src/astm/link.js";
import { createDriver, ORDER_REPLY } from "../src/drivers/index.js";
import { HostSession } from "../src/host/session.js";
import { SimulatedSysmex } from "../src/sim/sysmex.js";
import { Cable } from "../src/sim/cable.js";
import { FAST } from "./support/links.js";

const CBC = [
  "WBC",
  "RBC",
  "HGB",
  "HCT",
  "MCV",
  "MCH",
  "MCHC",
  "PLT",
  "NEUT%",
  "LYMPH%",
  "MONO%",
  "EO%",
  "BASO%",
  "NEUT#",
  "LYMPH#",
  "MONO#",
  "EO#",
  "BASO#",
  "RDW-SD",
  "RDW-CV",
  "PDW",
  "MPV",
  "P-LCR",
  "PCT",
].map((code) => ({ code }));

const ORDERS = {
  L00070: { tests: CBC },
  L00071: { tests: [], reply: ORDER_REPLY.SKIP },
};

function rig() {
  const cable = new Cable();
  const host = new AstmLink(cable.a, { role: ROLE.HOST, timers: FAST });
  const received = [];
  const lookups = [];
  const session = new HostSession({
    link: host,
    driver: createDriver("sysmex"),
    lookupOrder: async (query) => {
      lookups.push(query.sampleId);
      return ORDERS[query.sampleId] ?? null;
    },
    onResults: async (samples) => received.push(...samples),
  });
  const analyzer = new SimulatedSysmex(cable.b, { timers: FAST, replyTimeoutMs: 2000 });
  return { cable, session, analyzer, received, lookups };
}

const wait = async (check) => {
  for (let i = 0; i < 100 && !check(); i += 1) await new Promise((r) => setTimeout(r, 10));
};

test("a CBC order longer than one serial frame reaches the analyzer intact", async () => {
  const { analyzer, cable } = rig();
  const reply = await analyzer.query({ sampleId: "L00070", adaptor: "2", position: "1" });
  assert.equal(reply.status, "ordered");
  assert.deepEqual(reply.tests, CBC);
  assert.ok(cable.transcript().includes("<ETB>"), "order was split across frames");
  analyzer.close();
});

test("an unknown tube gets Y (run default), a cancelled tube gets X (do not aspirate)", async () => {
  const { analyzer, lookups } = rig();
  assert.equal((await analyzer.query({ sampleId: "L09999" })).status, "no-order");
  assert.equal((await analyzer.query({ sampleId: "L00071" })).status, "skip");
  assert.deepEqual(lookups, ["L09999", "L00071"]);
  analyzer.close();
});

test("a barcode read error is answered without asking Scribe", async () => {
  const { analyzer, lookups } = rig();
  const reply = await analyzer.query({ sampleId: "ERR000000000012", attribute: "A" });
  assert.equal(reply.status, "no-order");
  assert.deepEqual(lookups, []);
  analyzer.close();
});

test("results arrive as values plus sample warnings, without the images", async () => {
  const { analyzer, received } = rig();
  await analyzer.sendResults(
    { sampleId: "L00070", adaptor: "2", position: "1" },
    [
      { code: "WBC", value: "7.81", unit: "10*3/uL", flag: "N" },
      { code: "RBC", value: "----", unit: "10*6/uL", flag: "A" },
      { code: "NEUT#", value: "4.20", unit: "10*3/uL", flag: "W" },
    ],
    { warnings: ["Blasts/Abn_Lympho?", "PLT_Clumps?"] },
  );
  await wait(() => received.length);
  const [sample] = received;
  assert.equal(sample.sampleId, "L00070");
  assert.deepEqual(
    sample.results.map((r) => r.code),
    ["WBC", "RBC", "NEUT#"],
  );
  assert.equal(sample.results[1].masked, true);
  assert.deepEqual(sample.warnings, ["Blasts/Abn Lympho?", "PLT Clumps?"]);
  analyzer.close();
});
