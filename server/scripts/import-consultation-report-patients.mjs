import "../loadEnv.js";
import XLSX from "xlsx";
import pool from "../config/db.js";
import { matchIdentitylessByPhone, upsertPatient } from "../services/healthray/db.js";

const argv = process.argv.slice(2);
const FILE = argv.find((a) => !a.startsWith("--"));
const APPLY = argv.includes("--apply");
const BATCH = Number(argv.find((a) => a.startsWith("--batch="))?.split("=")[1] ?? 20);
const SKIP = new Set(
  (argv.find((a) => a.startsWith("--skip="))?.split("=")[1] ?? "")
    .toUpperCase()
    .split(",")
    .filter(Boolean),
);
const PAUSE_MS = 500;
const UHID = /^P_\d+$/;
const SEX = { MALE: "Male", FEMALE: "Female" };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const text = (value) => {
  const clean = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return clean && clean !== "--" ? clean : null;
};

function readPatients(file) {
  if (!file)
    throw new Error(
      "usage: node scripts/import-consultation-report-patients.mjs <report.xlsx> [--apply]",
    );
  const book = XLSX.readFile(file);
  const isHeader = (row) => row.includes("UHID") && row.includes("MOBILE NO.");
  const grid = book.SheetNames.map((name) =>
    XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: false }),
  ).find((rows) => rows.some(isHeader));
  if (!grid) throw new Error("No sheet has a header row with UHID and MOBILE NO. columns");
  const headerAt = grid.findIndex(isHeader);
  const column = Object.fromEntries(grid[headerAt].map((label, index) => [text(label), index]));
  const byUhid = new Map();
  for (const row of grid.slice(headerAt + 1)) {
    const fileNo = text(row[column.UHID])?.toUpperCase();
    if (!fileNo || !UHID.test(fileNo)) continue;
    const [, years, gender] =
      /^(\d+)\s*Year\(s\)\/(\w+)$/i.exec(text(row[column["AGE/GENDER"]]) ?? "") ?? [];
    const digits = String(row[column["MOBILE NO."]] ?? "").replace(/\D/g, "");
    byUhid.set(fileNo, {
      fileNo,
      name: text(row[column.NAME]),
      phone: digits.length >= 10 ? digits.slice(-10) : null,
      age: years ? Number(years) : null,
      sex: SEX[gender?.toUpperCase()] ?? null,
      address: text(row[column.ADDRESS]),
    });
  }
  return [...byUhid.values()].filter((patient) => patient.name);
}

async function missingFrom(patients) {
  const { rows } = await pool.query(
    `SELECT upper(file_no) AS file_no FROM patients WHERE upper(file_no) = ANY($1::text[])`,
    [patients.map((p) => p.fileNo)],
  );
  const present = new Set(rows.map((r) => r.file_no));
  return patients.filter((p) => !present.has(p.fileNo) && !SKIP.has(p.fileNo));
}

async function plan(patient) {
  const adoptId = await matchIdentitylessByPhone(patient.phone, patient.name, patient.sex);
  if (!adoptId) return { patient, action: "create" };
  const { rows } = await pool.query(`SELECT id, file_no, name FROM patients WHERE id = $1`, [
    adoptId,
  ]);
  return { patient, action: "link", existing: rows[0] };
}

const describe = ({ patient, action, existing }) =>
  `${patient.fileNo} ${patient.name} (${patient.age ?? "?"}/${patient.sex ?? "?"}, ${patient.phone ?? "no phone"}) → ${
    action === "link"
      ? `link to existing patient ${existing.id} ${existing.file_no ?? ""} "${existing.name}"`
      : "create"
  }`;

try {
  const patients = readPatients(FILE);
  const missing = await missingFrom(patients);
  console.log(
    `${APPLY ? "APPLY" : "DRY RUN (no writes)"} · ${patients.length} patients in report · ${patients.length - missing.length} already in Scribe · ${missing.length} missing`,
  );
  let created = 0;
  let linked = 0;
  for (let start = 0; start < missing.length; start += BATCH) {
    const batch = await missingFrom(missing.slice(start, start + BATCH));
    for (const patient of batch) {
      const step = await plan(patient);
      if (APPLY) await upsertPatient(patient);
      if (step.action === "link") linked++;
      else created++;
      console.log(describe(step));
    }
    console.log(
      `batch ${start / BATCH + 1}: ${Math.min(start + BATCH, missing.length)}/${missing.length} · ${created} ${APPLY ? "created" : "to create"}, ${linked} ${APPLY ? "linked" : "to link"}`,
    );
    if (APPLY) await sleep(PAUSE_MS);
  }
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
