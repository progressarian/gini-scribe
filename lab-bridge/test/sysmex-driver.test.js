import { test } from "node:test";
import assert from "node:assert/strict";
import { createDriver, listDrivers, MESSAGE_KIND, ORDER_REPLY } from "../src/drivers/index.js";

const driver = createDriver("sysmex", { now: () => new Date("2026-12-09T10:00:00Z") });
const HEADER = "H|\\^&|||XN-550^00-01^11001^^^^12345678||||||||E1394-97";
const PATIENT = "P|1|||100|^Jim^Brown||20010820|M|||||^Dr.1||||||||||||^^^WEST";
const ORDER = "O|1|2^1^            1234567890^B||^^^^WBC\\^^^^RBC\\^^^^HGB|||||||N||||||||||||||Q";

test("sysmex is a registered driver", () => {
  assert.ok(listDrivers().includes("sysmex"));
});

test("manual-mode inquiry from the spec example (5.1.1)", () => {
  const records = [HEADER, "Q|1|^^            1234567890^B||||20011001153000", "L|1|N"];
  assert.equal(driver.describe(records).kind, MESSAGE_KIND.QUERY);
  const [query] = driver.parseQuery(records);
  assert.equal(query.sampleId, "1234567890");
  assert.equal(query.rawSampleId.length, 22);
  assert.equal(query.attribute, "B");
  assert.equal(query.generatedId, false);
  assert.equal(query.instrumentName, "XN-550");
});

test("sampler-mode inquiry keeps adaptor and position; barcode errors are flagged", () => {
  const [sampler] = driver.parseQuery([
    HEADER,
    "Q|1|2^1^            1234567890^B||||20011001153000||||||N",
    "L|1|N",
  ]);
  assert.deepEqual([sampler.adaptor, sampler.position, sampler.status], ["2", "1", "N"]);
  const [error] = driver.parseQuery([HEADER, "Q|1|2^3^     ERR000000000012^A", "L|1|N"]);
  assert.equal(error.generatedId, true);
});

test("order reply echoes the padded sample id and lists the parameters (5.2.1)", () => {
  const [query] = driver.parseQuery([HEADER, "Q|1|2^1^            1234567890^B", "L|1|N"]);
  const reply = driver.buildOrderReply(query, { tests: [{ code: "WBC" }, { code: "NEUT#" }] });
  assert.deepEqual(reply, [
    "H|\\^&|||||||||||E1394-97",
    "P|1",
    "O|1|2^1^            1234567890^B||^^^^WBC\\^^^^NEUT#||20261209100000|||||N||||||||||||||Q",
    "L|1|N",
  ]);
});

test("no order answers Y (run the default panel); a cancelled tube answers X (do not aspirate)", () => {
  const [query] = driver.parseQuery([HEADER, "Q|1|2^1^            1234567890^B", "L|1|N"]);
  const none = driver.buildOrderReply(query, { tests: [] })[2];
  assert.equal(none.split("|")[25], "Y");
  assert.equal(none.split("|")[4], "");
  const skip = driver.buildOrderReply(query, { tests: [], reply: ORDER_REPLY.SKIP })[2];
  assert.equal(skip.split("|")[25], "X");
});

test("results (5.3.1): values, masked values, flags, sample warnings; images dropped", () => {
  const records = [
    HEADER,
    PATIENT,
    "C|1||Patient Comments",
    "O|1||2^1^            1234567890^B|^^^^WBC\\^^^^RBC|||||||N||||||||||||||F",
    "C|1||Sample Comments",
    "R|1|^^^^WBC^1^^^W|7.81|10*3/uL||N||||||20010806120000",
    "R|2|^^^^RBC^1|----|10*6/uL||A||||||20010806120000",
    "R|3|^^^^HGB^1|20.5|g/dL||W||||||20010806120000",
    "R|4|^^^^NEUT#^1|4.20|10*3/uL||HH||||||20010806120000",
    "R|5|^^^^PLT_Abn_Distribution||||A||||||20010806120000",
    "R|6|^^^^Left_Shift?|0||||||||||20010806120000",
    "R|7|^^^^ Blasts/Abn_Lympho?|100|||A||||||20010806120000",
    "R|8|^^^^ACTION_MESSAGE_Delta||||A",
    "R|9|^^^^SCAT_DIFF|PNG&R&20010806&R&2001_08_06_12_00_1234567890_DIFF.PNG|||N||||||20010806120000",
    "R|10|^^^^DIST_RBC|1^2^3|||N||||||20010806120000",
    "C|1||1^WBC HIGH\\23^Need to PLT-F analysis",
    "L|1|N",
  ];
  assert.equal(driver.describe(records).kind, MESSAGE_KIND.RESULTS);
  const [sample] = driver.parseResults(records);
  assert.equal(sample.sampleId, "1234567890");
  assert.equal(sample.qc, false);
  assert.equal(sample.rerun, false);
  assert.equal(sample.reportedAt, "2001-08-06T12:00:00");
  assert.deepEqual(
    sample.results.map((r) => [r.code, r.value, r.numeric, r.unit, r.flag, r.masked]),
    [
      ["WBC", "7.81", 7.81, "10*3/uL", "N", false],
      ["RBC", "----", null, "10*6/uL", "A", true],
      ["HGB", "20.5", 20.5, "g/dL", "W", false],
      ["NEUT#", "4.20", 4.2, "10*3/uL", "HH", false],
    ],
  );
  assert.deepEqual(sample.warnings, [
    "PLT Abn Distribution",
    "Blasts/Abn Lympho?",
    "ACTION MESSAGE Delta",
    "Rerun rule: WBC HIGH",
    "Rerun rule: Need to PLT-F analysis",
  ]);
});

test("reruns, repeats and QC are recognised from the order record", () => {
  const body = (action, report) => [
    HEADER,
    "P|1",
    `O|1||^^          QC-000000000123^B|^^^^WBC|||||||${action}||||||||||||||${report}`,
    "R|1|^^^^WBC^1|7.80|10*3/uL||N||||||20011116101000",
    "L|1|N",
  ];
  assert.equal(driver.parseResults(body("A", "F"))[0].rerun, true);
  assert.equal(driver.parseResults(body("N", "I"))[0].rerun, true);
  const qc = driver.parseResults(body("Q", "F"))[0];
  assert.equal(qc.qc, true);
  assert.equal(qc.sampleId, "QC-000000000123");
  assert.equal(qc.results[0].rerun, false);
});

test("the spec's order record from the IPU is not mistaken for results", () => {
  assert.equal(driver.describe([HEADER, PATIENT, ORDER, "L|1|N"]).kind, MESSAGE_KIND.ORDERS);
  assert.equal(driver.parseResults([HEADER, PATIENT, ORDER, "L|1|N"]), null);
});
