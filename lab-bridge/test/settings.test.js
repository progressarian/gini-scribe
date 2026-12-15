import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_TIMERS, MAX_RETRIES } from "../src/astm/constants.js";
import { AnalyzerLine } from "../src/bridge/analyzerLine.js";
import { readLineOverrides, withLine } from "../src/bridge/lineOverrides.js";
import { createLog } from "../src/bridge/log.js";
import {
  DEFAULTS,
  SETTINGS,
  bridgeOptions,
  logOptions,
  readSettings,
} from "../src/bridge/settings.js";
import { serialCommand } from "../src/bridge/transport.js";
import { serialAnalyzer } from "./support/scribe.js";

test("every setting has a label and a default inside its own limits", () => {
  const items = SETTINGS.flatMap((group) => group.items);
  assert.equal(new Set(items.map((s) => s.key)).size, items.length);
  for (const item of items) assert.ok(item.label);
  assert.deepEqual(readSettings(), DEFAULTS);
  assert.deepEqual(readSettings({}), DEFAULTS);
});

test("the defaults keep the ASTM standard times", () => {
  const { protocol } = bridgeOptions(DEFAULTS).lineOptions;
  assert.equal(protocol.maxRetries, MAX_RETRIES);
  for (const [name, value] of Object.entries(protocol.timers)) {
    assert.equal(value, DEFAULT_TIMERS[name], name);
  }
});

test("a setting outside its limits, unknown or crossed over is refused by name", () => {
  assert.throws(() => readSettings({ pollSeconds: 1 }), /Check Scribe.*from 10 to 120/);
  assert.throws(() => readSettings({ pollSeconds: "60" }), /whole number/);
  assert.throws(() => readSettings({ pollSeconds: 20.5 }), /whole number/);
  assert.throws(() => readSettings({ dtr: 1 }), /on or off/);
  assert.throws(() => readSettings({ listenOnly: false }), /no setting named listenOnly/);
  assert.throws(() => readSettings({ toString: 1 }), /no setting named toString/);
  assert.throws(() => readSettings([]), /list of names/);
  assert.throws(
    () => readSettings({ reconnectMinSeconds: 60, reconnectMaxSeconds: 5 }),
    /cannot be more than/,
  );
});

test("changed settings reach the parts that use them", () => {
  const options = bridgeOptions(readSettings({ pollSeconds: 15, deadDays: 7, dtr: false }));
  assert.equal(options.pollMs, 15000);
  assert.equal(options.outboxOptions.deadDays, 7);
  assert.equal(options.lineOptions.serial.dtr, false);
  const line = new AnalyzerLine({ analyzer: serialAnalyzer(), ...options.lineOptions });
  assert.equal(line.tapIdleMs, 120000);
  assert.equal(line.protocol.maxRetries, 6);
});

test("no setting can switch the control lines on in Read only", () => {
  const { line } = serialAnalyzer();
  const serial = { openTimeoutMs: 1, dtr: true, rts: true };
  const listen = serialCommand(line, { listenOnly: true, serial, platform: "win32" }).args;
  assert.ok(listen.includes("-ListenOnly") && !listen.includes("-Dtr") && !listen.includes("-Rts"));
  const live = serialCommand(line, { listenOnly: false, serial, platform: "win32" }).args;
  assert.ok(!live.includes("-ListenOnly") && live.includes("-Dtr") && live.includes("-Rts"));
});

test("a connection can only be changed to something a serial port accepts", () => {
  const good = { 4: { port: "COM9", baud: 4800, dataBits: 7, parity: "even", stopBits: 2 } };
  const changed = withLine(serialAnalyzer({ id: 4 }), readLineOverrides(good));
  assert.deepEqual(
    [changed.line.port, changed.line.baud, changed.line.transport],
    ["COM9", 4800, "serial"],
  );
  for (const line of [
    { baud: 12345 },
    { port: "COM9 & calc" },
    { transport: "tcp" },
    { parity: "x" },
  ]) {
    assert.throws(() => readLineOverrides({ 4: line }), /Analyzer 4/);
  }
});

test("the log keeps as many old files as chosen", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gini-log-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { keep } = logOptions(readSettings({ logFiles: 2 }));
  const log = createLog({ dir, echo: false, maxBytes: 10, keep });
  for (let i = 0; i < 6; i += 1) log.info("a long enough line");
  assert.deepEqual(readdirSync(dir).sort(), ["bridge.log", "bridge.log.1", "bridge.log.2"]);
});
