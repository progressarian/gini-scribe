import { HOST_CODE_PATTERN } from "../../../../shared/labBridge.js";

export const MAX_CSV_ROWS = 2000;

const COLUMNS = Object.freeze({
  host_code: "hostCode",
  machine_code: "machineCode",
  test_name: "testName",
  unit: "unit",
  value_factor: "valueFactor",
  qualitative: "qualitative",
  loinc: "loinc",
});

const REQUIRED = ["host_code", "test_name"];
const YES = new Set(["yes", "y", "true", "1"]);
const NO = new Set(["", "no", "n", "false", "0"]);

function splitCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const headerKey = (text) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

export function parseCodesCsv(text) {
  const lines = splitCsv(String(text || "").replace(/^﻿/, ""));
  const [header = [], ...body] = lines;
  const keys = header.map(headerKey);
  const missing = REQUIRED.filter((key) => !keys.includes(key));
  if (missing.length) {
    return {
      problems: [`The first row must name the columns; missing: ${missing.join(", ")}`],
      rows: [],
    };
  }
  const problems = [];
  const rows = [];
  body.forEach((cells, index) => {
    const line = index + 2;
    if (cells.every((value) => value.trim() === "")) return;
    const raw = {};
    keys.forEach((key, col) => {
      if (COLUMNS[key]) raw[COLUMNS[key]] = (cells[col] ?? "").trim();
    });
    const factor = raw.valueFactor ? Number(raw.valueFactor) : 1;
    const qualitative = (raw.qualitative || "").toLowerCase();
    if (!HOST_CODE_PATTERN.test(raw.hostCode || "")) {
      problems.push(`Line ${line}: host code "${raw.hostCode}" must be 1–20 letters or digits`);
    } else if (!raw.testName) {
      problems.push(`Line ${line}: test name is empty`);
    } else if (!Number.isFinite(factor) || factor <= 0) {
      problems.push(`Line ${line}: value factor "${raw.valueFactor}" must be a number above 0`);
    } else if (!YES.has(qualitative) && !NO.has(qualitative)) {
      problems.push(`Line ${line}: qualitative must be yes or no`);
    } else {
      rows.push({
        hostCode: raw.hostCode,
        machineCode: raw.machineCode || null,
        testName: raw.testName,
        unit: raw.unit || null,
        valueFactor: factor,
        qualitative: YES.has(qualitative),
        loinc: raw.loinc || null,
      });
    }
  });
  if (rows.length + problems.length > MAX_CSV_ROWS) {
    return { problems: [`The file has more than ${MAX_CSV_ROWS} rows; split it`], rows: [] };
  }
  if (!rows.length && !problems.length) problems.push("The file has no code rows");
  return { problems, rows };
}
