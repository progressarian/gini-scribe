import { test } from "node:test";
import assert from "node:assert/strict";
import { SimulatedAnalyzer } from "../src/sim/analyzer.js";
import { Cable } from "../src/sim/cable.js";
import { loadFixture } from "./support/fixtures.js";

const at = new Date("2005-12-20T10:44:18Z");
const simulator = (model) => new SimulatedAnalyzer(new Cable().b, { model });

test("the simulated c 311 writes results exactly as the manual shows them", () => {
  const records = simulator("c311").resultRecords(
    { sampleId: "000002", padTo: 7, sequenceNo: "3", rackId: "50002", position: "002" },
    [{ code: "10", value: "0.163", unit: "mlU/ml", flag: "L", alarm: "45" }],
    { at },
  );
  assert.deepEqual(records, loadFixture("c311/05-results-low.txt"));
});

test("the simulated e 411 writes results exactly as the manual shows them", () => {
  const records = simulator("e411").resultRecords(
    { sampleId: "000004", sequenceNo: "40", rackId: "0", position: "5" },
    [
      { code: "10", value: "1.25", unit: "ulU/ml" },
      { code: "30", dilution: "2", preDilution: "pre-diluted", value: "0.091", unit: "ng/dl" },
      { code: "40", value: "1.17", unit: "ng/ml" },
    ],
    { at: new Date("2005-12-20T09:55:04Z") },
  );
  assert.deepEqual(records, loadFixture("e411/06-results-normal.txt"));
});

test("the simulated queries match the manual's inquiry and cancel", () => {
  const sim = simulator("e411");
  const sample = { sampleId: "000004", sequenceNo: "40", rackId: "0", position: "5" };
  assert.deepEqual(sim.queryRecords(sample, "O"), loadFixture("e411/01-ts-request.txt"));
  assert.deepEqual(sim.queryRecords(sample, "A"), loadFixture("e411/04-ts-cancel.txt"));
});

test("an unknown simulator model is refused", () => {
  assert.throws(() => simulator("xn330"), /Unknown simulator model/);
});
