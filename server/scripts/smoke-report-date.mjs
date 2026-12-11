import assert from "node:assert/strict";
import {
  dayFirstISO,
  swapDayAndMonth,
  correctReportDate,
  withDayFirstDates,
} from "../../shared/reportDate.js";
import { parseLabDate } from "../utils/labDate.js";
import { LAB_PROMPT, RX_EXTRACT_PROMPT, IMAGING_PROMPT } from "../services/extraction.js";

const cases = [
  ["day first", dayFirstISO("10/12/2026"), "2026-12-10"],
  ["single digits and time", dayFirstISO("5/12/2026 04:10 PM"), "2026-12-05"],
  ["dashes", dayFirstISO("01-12-2026"), "2026-12-01"],
  ["dots", dayFirstISO("31.07.2026"), "2026-07-31"],
  ["two digit year", dayFirstISO("10/12/26"), "2026-12-10"],
  ["month 25 rejected", dayFirstISO("10/25/2026"), null],
  ["31 Feb rejected", dayFirstISO("31/02/2026"), null],
  ["ISO is not day first", dayFirstISO("2026-12-10"), null],
  ["swap", swapDayAndMonth("2026-10-12"), "2026-12-10"],
  ["swap impossible", swapDayAndMonth("2026-12-25"), null],
  ["printed wins", correctReportDate("2026-10-12", "10/12/2026 11:49 AM", null), "2026-12-10"],
  ["raw day first value", correctReportDate("10/12/2026", null, null), "2026-12-10"],
  ["swap of document date", correctReportDate("2026-10-12", null, "2026-12-10"), "2026-12-10"],
  ["older outside report kept", correctReportDate("2026-02-10", null, "2026-12-11"), "2026-02-10"],
  ["correct date kept", correctReportDate("2026-12-10", "10/12/2026", "2026-12-10"), "2026-12-10"],
  ["text month kept", correctReportDate("2026-12-10", "10 Dec 2026", "2026-12-11"), "2026-12-10"],
  ["missing date", correctReportDate(null, null, "2026-12-10"), null],
  ["lab date with time", parseLabDate("10/01/2026 10:40 AM", null), "2026-01-10"],
  ["lab date plain", parseLabDate("10/01/2026", null), "2026-01-10"],
  ["lab date fallback", parseLabDate("today", "2026-01-10"), "2026-01-10"],
];
for (const [name, actual, expected] of cases) assert.equal(actual, expected, name);

assert.deepEqual(
  withDayFirstDates({ report_date: "2026-10-12", collection_date: "2026-10-12" }, "2026-12-10"),
  { report_date: "2026-12-10", collection_date: "2026-12-10" },
);
assert.deepEqual(withDayFirstDates({ panels: [] }, "2026-12-10"), { panels: [] });
assert.equal(withDayFirstDates(null, "2026-12-10"), null);
for (const prompt of [LAB_PROMPT, RX_EXTRACT_PROMPT, IMAGING_PROMPT]) {
  assert.match(prompt, /DATES ARE ALWAYS DAY FIRST/);
}
console.log(`report dates: ${cases.length + 6} checks passed`);
