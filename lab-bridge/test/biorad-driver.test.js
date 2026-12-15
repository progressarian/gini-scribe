import { test } from "node:test";
import assert from "node:assert/strict";
import { createDriver, MESSAGE_KIND } from "../src/drivers/index.js";
import { loadFixture } from "./support/fixtures.js";

const driver = createDriver("biorad");
const A1C = loadFixture("d10/01-results-a1c.txt");

test("the manual's A1c message gives peak areas and skips retention times", () => {
  assert.equal(driver.describe(A1C).kind, MESSAGE_KIND.RESULTS);
  const [sample] = driver.parseResults(A1C);
  assert.equal(sample.sampleId, "123456");
  assert.equal(sample.generatedId, false);
  assert.equal(sample.reportedAt, "2003-12-09T13:20:23");
  assert.deepEqual(
    sample.results.map((r) => [r.code, r.numeric]),
    [
      ["A1b", 3.5],
      ["F", 0.9],
      ["A1c", 4.6],
      ["A0", 88.8],
      ["TOTAL", 3335057],
    ],
  );
  assert.deepEqual(sample.warnings, ["Unknown peak: 0.9"]);
});

test("a variant window is a warning, not a result", () => {
  const records = A1C.map((r) => r.replace("^^^Unknown^AREA", "^^^D,S-Window^Area"));
  const [sample] = driver.parseResults(records);
  assert.deepEqual(sample.warnings, ["D,S-Window peak: 0.9"]);
  assert.ok(!sample.results.some((r) => r.code.includes("Window")));
});

test("a sample ID made up by the analyzer is marked as an unread barcode", () => {
  const records = A1C.map((r) => r.replace("O|1|123456|", "O|1|RackA1-1-20-9-25-2019|"));
  assert.equal(driver.parseResults(records)[0].generatedId, true);
});

test("a floor-order barcode is not mistaken for an analyzer-made ID", () => {
  const records = A1C.map((r) => r.replace("O|1|123456|", "O|1|G22737-W|"));
  assert.equal(driver.parseResults(records)[0].generatedId, false);
});
