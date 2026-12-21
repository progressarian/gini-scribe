import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bridge } from "../src/bridge/bridge.js";
import { checkLocalConfig } from "../src/bridge/localConfig.js";
import { OrderCache } from "../src/bridge/orderCache.js";
import { holdsResults, payloadsFor, unreadablePayload } from "../src/bridge/payload.js";
import { ScribeError } from "../src/bridge/scribeClient.js";
import { KEY } from "./support/scribe.js";

const quietLog = () => {
  const lines = [];
  const add = (message) => lines.push(message);
  return { lines, info: add, warn: add, error: add };
};

const tempDir = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gini-noloss-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const result = (code, value) => ({ code, value, numeric: Number(value), alarms: [] });

test("a sample with more than 200 values is split, none dropped", () => {
  const sample = {
    sampleId: "G1-S",
    qc: false,
    results: Array.from({ length: 450 }, (_, i) => result(`C${i}`, String(i))),
  };
  const { payloads, unusable } = payloadsFor(7, sample, { listenOnly: false });
  assert.equal(unusable, 0);
  assert.deepEqual(
    payloads.map((p) => p.sample.results.length),
    [200, 200, 50],
  );
  assert.equal(new Set(payloads.map((p) => p.idempotencyKey)).size, 3);
  assert.equal(payloads.flatMap((p) => p.sample.results).length, 450);
});

test("a value with an unreadable code becomes a visible warning, not a silent drop", () => {
  const sample = {
    sampleId: "G2-S",
    qc: false,
    results: [result("767", "98"), result("BAD CODE", "4.1")],
  };
  const { payloads, unusable, warnings } = payloadsFor(7, sample, { listenOnly: false });
  assert.equal(unusable, 1);
  assert.equal(payloads.length, 1);
  assert.deepEqual(
    payloads[0].sample.results.map((r) => r.code),
    ["767"],
  );
  assert.match(warnings[0], /4\.1 came with an unreadable test code "BAD CODE"/);
  assert.deepEqual(payloads[0].sample.warnings, warnings);
});

test("only messages holding result lines are kept as unreadable", () => {
  assert.equal(holdsResults(["H|\\^&", "P|1", "O|1|G1-S", "R|1|^^^767|98|mg/dL"]), true);
  assert.equal(holdsResults(["H|\\^&", "Q|1|^G1-S", "L|1"]), false);
  assert.equal(holdsResults(undefined), false);
  const first = unreadablePayload(7, ["H|", "R|1|^^^767|98"], "frame 3 arrived, 2 expected", {
    listenOnly: false,
  });
  const again = unreadablePayload(7, ["H|", "R|1|^^^767|98"], "another reason", {
    listenOnly: false,
  });
  assert.equal(first.idempotencyKey, again.idempotencyKey);
  assert.match(first.idempotencyKey, /^gu-[0-9a-f]{64}$/);
  assert.deepEqual(first.unreadable.lines, ["H|", "R|1|^^^767|98"]);
});

test("the order copy is kept, pruned and answers per analyzer model", async (t) => {
  const dir = tempDir(t);
  const now = Date.parse("2026-12-17T10:00:00Z");
  const client = {
    calls: [],
    async ordersSince(since) {
      this.calls.push(since);
      return {
        orders: [
          {
            accession: "G5-S",
            cancelled: false,
            updatedAt: "2026-12-17T09:00:00Z",
            byModel: { "cobas-c311": [{ code: "767" }] },
          },
          {
            accession: "P_7-S",
            cancelled: true,
            updatedAt: "2026-12-17T09:30:00Z",
            byModel: { "cobas-c311": [{ code: "767" }] },
          },
          {
            accession: "OLD-S",
            cancelled: false,
            updatedAt: "2026-12-01T09:00:00Z",
            byModel: { "cobas-c311": [{ code: "418" }] },
          },
        ],
        until: "2026-12-17T09:30:00Z",
      };
    },
  };
  const path = join(dir, "orders-cache.json");
  const cache = new OrderCache({ path, client, log: quietLog(), now: () => now });
  assert.equal(await cache.refresh(), true);
  assert.deepEqual(cache.lookup("G5-S", "cobas-c311"), {
    tests: [{ code: "767" }],
    reply: "order",
  });
  assert.deepEqual(cache.lookup("G5-S", "cobas-e411"), { tests: [], reply: "no_order" });
  assert.deepEqual(cache.lookup("P_7-S", "cobas-c311"), { tests: [], reply: "skip" });
  assert.equal(cache.lookup("OLD-S", "cobas-c311"), null);
  assert.equal(cache.lookup("NONE", "cobas-c311"), null);

  const reopened = new OrderCache({ path, client, log: quietLog(), now: () => now });
  assert.equal(reopened.size, 2);
  await reopened.refresh();
  assert.deepEqual(client.calls, [null, "2026-12-17T09:30:00Z"]);
});

test("when Scribe cannot be reached, the order is answered from the saved copy", async (t) => {
  const dir = tempDir(t);
  const local = checkLocalConfig(
    { scribeUrl: "https://scribe.example", bridgeKey: KEY, allowedPorts: [], dataDir: dir },
    join(dir, "config.json"),
  );
  const log = quietLog();
  let reachable = false;
  const client = {
    async order() {
      if (reachable) return { tests: [{ code: "418" }], reply: "order" };
      throw new ScribeError("Scribe could not be reached (ECONNREFUSED)");
    },
    async ordersSince() {
      return {
        orders: [
          {
            accession: "G9-S",
            cancelled: false,
            updatedAt: new Date().toISOString(),
            byModel: { "cobas-c311": [{ code: "767" }] },
          },
        ],
        until: new Date().toISOString(),
      };
    },
  };
  const bridge = new Bridge({ local, client, log, version: "test" });
  const analyzer = { id: 3, name: "c 311", model: { code: "cobas-c311" } };
  await assert.rejects(() => bridge.lookupOrder(analyzer, { sampleId: "G9-S" }));
  await bridge.orderCache.refresh();
  assert.deepEqual(await bridge.lookupOrder(analyzer, { sampleId: "G9-S" }), {
    tests: [{ code: "767" }],
    reply: "order",
  });
  assert.ok(log.lines.some((line) => /answered G9-S from the saved order copy/.test(line)));
  await assert.rejects(() => bridge.lookupOrder(analyzer, { sampleId: "UNKNOWN" }));
  reachable = true;
  assert.deepEqual(await bridge.lookupOrder(analyzer, { sampleId: "G9-S" }), {
    tests: [{ code: "418" }],
    names: [],
    reply: "order",
  });
});

test("a message the bridge cannot read is put in the outbox for Scribe", async (t) => {
  const dir = tempDir(t);
  const local = checkLocalConfig(
    { scribeUrl: "https://scribe.example", bridgeKey: KEY, allowedPorts: [], dataDir: dir },
    join(dir, "config.json"),
  );
  const client = { results: async () => ({}), order: async () => ({}) };
  const bridge = new Bridge({ local, client, log: quietLog(), version: "test" });
  const analyzer = { id: 3, name: "c 311", mode: "results_only", model: { code: "cobas-c311" } };
  bridge.keepUnreadable(analyzer, ["H|\\^&", "Q|1|^G1"], "no results inside");
  assert.equal(bridge.outbox.counts().pending, 0);
  bridge.keepUnreadable(analyzer, ["H|\\^&", "O|1|G1-S", "R|1|^^^767|98"], "frame 3 missing");
  bridge.keepUnreadable(analyzer, ["H|\\^&", "O|1|G1-S", "R|1|^^^767|98"], "frame 3 missing");
  assert.equal(bridge.outbox.counts().pending, 1);
  bridge.keep(
    analyzer,
    [{ sampleId: "G1-S", results: [result("BAD CODE", "1")] }],
    ["H|", "R|1|^^^BAD CODE|1"],
  );
  assert.equal(bridge.outbox.counts().pending, 2);
  await bridge.outbox.stop();
});
