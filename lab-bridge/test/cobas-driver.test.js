import { test } from "node:test";
import assert from "node:assert/strict";
import { astmTimestamp } from "../src/drivers/cobas.js";
import { createDriver, listDrivers, registerDriver, MESSAGE_KIND } from "../src/drivers/index.js";
import { loadFixture } from "./support/fixtures.js";

const cobas = createDriver("cobas");
const qualitativeCodes = new Set(["400"]);
const isQualitative = (code) => qualitativeCodes.has(code);

test("the registry knows cobas and refuses unknown or incomplete drivers", () => {
  assert.deepEqual(listDrivers(), ["cobas", "sysmex", "biorad"]);
  assert.throws(() => createDriver("abbott"), /No driver named abbott/);
  registerDriver("half", () => ({ parseQuery() {} }));
  assert.throws(() => createDriver("half"), /missing describe, buildOrderReply/);
});

test("messages are classified from the header's meaning", () => {
  assert.equal(cobas.describe(loadFixture("c311/01-ts-request.txt")).kind, MESSAGE_KIND.QUERY);
  assert.equal(
    cobas.describe(loadFixture("e411/06-results-normal.txt")).kind,
    MESSAGE_KIND.RESULTS,
  );
  assert.equal(cobas.describe(loadFixture("c311/02-ts-reply.txt")).kind, MESSAGE_KIND.ORDERS);
  assert.equal(cobas.parseQuery(loadFixture("c311/04-results-normal.txt")), null);
  assert.equal(cobas.parseResults(loadFixture("c311/01-ts-request.txt")), null);
});

test("a c 311 query: padded sample id kept raw for the reply, trimmed for lookup", () => {
  const [query] = cobas.parseQuery(loadFixture("c311/01-ts-request.txt"));
  assert.deepEqual(query, {
    sampleId: "000002",
    rawSampleId: " 000002",
    generatedId: false,
    sequenceNo: "3",
    rackId: "50002",
    position: "002",
    sampleType: "S1",
    containerType: "SC",
    status: "O",
    cancel: false,
    instrumentName: "cobas c 311",
  });
});

test("the order reply matches the manual's reply byte for byte (c 311 and e 411)", () => {
  const [c311] = cobas.parseQuery(loadFixture("c311/01-ts-request.txt"));
  assert.deepEqual(
    cobas.buildOrderReply(c311, { tests: [{ code: "10" }] }),
    loadFixture("c311/02-ts-reply.txt"),
  );
  const [e411] = cobas.parseQuery(loadFixture("e411/01-ts-request.txt"));
  assert.deepEqual(
    cobas.buildOrderReply(e411, {
      tests: [{ code: "10" }, { code: "30", dilution: "2" }, { code: "40" }],
    }),
    loadFixture("e411/02-ts-reply.txt"),
  );
});

test("no order is an empty test field, as in the e 411 manual", () => {
  const [query] = cobas.parseQuery(loadFixture("e411/01-ts-request.txt"));
  assert.deepEqual(
    cobas.buildOrderReply(query, { tests: [] }),
    loadFixture("e411/03-ts-reply-no-order.txt"),
  );
});

test("a cancel (status A) and a barcode read error (@id) are recognised", () => {
  const [cancel] = cobas.parseQuery(loadFixture("e411/04-ts-cancel.txt"));
  assert.equal(cancel.cancel, true);
  const [, unreadable] = cobas.parseQuery(loadFixture("e411/05-ts-request-rack.txt"));
  assert.equal(unreadable.sampleId, "@3");
  assert.equal(unreadable.generatedId, true);
});

test("an S0 inquiry gets S1 unless the host names the tube type", () => {
  const [query] = cobas.parseQuery(loadFixture("e411/01-ts-request.txt"));
  const s0 = { ...query, sampleType: "S0" };
  assert.match(cobas.buildOrderReply(s0, { tests: [] })[2], /\^\^S1\^SC\|/);
  assert.match(
    cobas.buildOrderReply(s0, { tests: [], sampleType: "S2" })[2],
    /\^\^S2\^SC\|.*\|2\|/,
  );
});

test("c 311 results: value, unit, flag, dilution, operator, module and 'no alarm' dropped", () => {
  const [sample] = cobas.parseResults(loadFixture("c311/04-results-normal.txt"));
  assert.equal(sample.sampleId, "000004");
  assert.equal(sample.qc, false);
  assert.equal(sample.reportedAt, "2005-12-20T09:55:04");
  assert.deepEqual(
    sample.results.map((r) => [
      r.code,
      r.dilution,
      r.value,
      r.numeric,
      r.unit,
      r.flag,
      r.status,
      r.rerun,
      r.operator,
      r.module,
      r.alarms,
    ]),
    [
      ["10", "", "1.25", 1.25, "ulU/ml", "N", "F", false, "admin", "P1", []],
      ["30", "2", "0.091", 0.091, "ug/dL", "N", "F", false, "admin", "P1", []],
      ["40", "inc", "1.17", 1.17, "ng/mL", "N", "F", false, "admin", "P1", []],
    ],
  );
});

test("a low result carries its flag and data alarm", () => {
  const [{ results }] = cobas.parseResults(loadFixture("c311/05-results-low.txt"));
  assert.deepEqual([results[0].value, results[0].flag, results[0].alarms], ["0.163", "L", ["45"]]);
});

test("qualitative results need the caller to say which codes are qualitative", () => {
  const [{ results }] = cobas.parseResults(loadFixture("c311/06-results-qualitative.txt"), {
    isQualitative,
  });
  assert.deepEqual(
    [results[0].qualitative, results[0].value, results[0].numeric],
    [-1, "0.303", 0.303],
  );
  const [{ results: raw }] = cobas.parseResults(loadFixture("c311/06-results-qualitative.txt"));
  assert.deepEqual([raw[0].qualitative, raw[0].value, raw[0].messageCode], [null, "-1", "0.303"]);
});

test("a control sample is QC, with its control name as the sample id", () => {
  const [sample] = cobas.parseResults(loadFixture("c311/07-results-qc.txt"));
  assert.equal(cobas.isQc(sample), true);
  assert.equal(sample.sampleId, "17222200");
  assert.equal(sample.sampleType, "QC");
  assert.equal(sample.actionCode, "Q");
});

test("e 411 results: 'value^' format, pre-dilution and module E1", () => {
  const [{ results }] = cobas.parseResults(loadFixture("e411/06-results-normal.txt"));
  assert.deepEqual(
    results.map((r) => [r.code, r.dilution, r.preDilution, r.value, r.messageCode, r.module]),
    [
      ["10", "", "not", "1.25", null, "E1"],
      ["30", "2", "pre-diluted", "0.091", null, "E1"],
      ["40", "", "not", "1.17", null, "E1"],
    ],
  );
});

test("reruns, out-of-range comparators and empty results are told apart", () => {
  const base = loadFixture("e411/07-results-low.txt");
  const variant = (value, status) =>
    cobas.parseResults(
      base.map((r) =>
        r.startsWith("R|") ? `R|1|^^^10//not|${value}|ulU/ml||L||${status}||admin|||E1` : r,
      ),
    )[0].results[0];
  assert.deepEqual([variant("0.170", "C").rerun, variant("0.170", "C").status], [true, "C"]);
  assert.deepEqual(
    [
      variant("<0.005^", "F").comparator,
      variant("<0.005^", "F").value,
      variant("<0.005^", "F").numeric,
    ],
    ["<", "0.005", 0.005],
  );
  assert.equal(variant(">100.0", "F").comparator, ">");
  assert.deepEqual([variant("       ", "F").value, variant("       ", "F").numeric], [null, null]);
});

test("pipetting time comes from the record table example", () => {
  const records = loadFixture("c311/09-record-tables.txt").filter(
    (r) => !r.startsWith("Q") && !r.startsWith("M"),
  );
  const samples = cobas.parseResults(records);
  const result = samples.flatMap((s) => s.results)[0];
  assert.deepEqual(
    [result.code, result.value, result.unit, result.operator, result.startedAt, result.alarms],
    ["2", "8.60", "nmol/L", "BMSERV", "2005-09-12T16:53:12", ["16"]],
  );
});

test("a blank or impossible analyzer time is no time at all", () => {
  for (const raw of ["00000000000000", "00000000", "00000101000000", "20260230101010", "", null]) {
    assert.equal(astmTimestamp(raw), null);
  }
  assert.equal(astmTimestamp("20261222181551"), "2026-12-22T18:15:51");
  assert.equal(astmTimestamp("20261222"), "2026-12-22T00:00:00");
});
