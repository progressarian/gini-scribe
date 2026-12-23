import "../loadEnv.js";
import path from "node:path";
import XLSX from "xlsx";
import pool from "../config/db.js";
import { carryUhidToBookings, isSameNamedPerson } from "../services/healthray/db.js";

const file = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const apply = process.argv.includes("--apply");
const BATCH = 100;
const PAUSE_MS = 500;
const UHID = /^P_\d+$/;

if (!file) {
  console.error(
    "Usage: node scripts/apply-healthray-uhid-to-gni.mjs <consultation-report.xlsx> [--apply]",
  );
  process.exit(1);
}

const phone10 = (value) =>
  String(value ?? "")
    .replace(/\D/g, "")
    .slice(-10);
const sexOf = (ageGender) => {
  const word = String(ageGender ?? "")
    .split("/")
    .pop()
    .trim()
    .toLowerCase();
  if (word === "male") return "Male";
  if (word === "female") return "Female";
  return null;
};

function reportRows() {
  const book = XLSX.readFile(path.resolve(file));
  const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], {
    header: 1,
    defval: "",
  });
  const head = rows.findIndex((row) => row.includes("UHID") && row.includes("MOBILE NO."));
  if (head < 0) throw new Error("The sheet has no UHID / MOBILE NO. header row");
  const column = (name) => rows[head].indexOf(name);
  const at = {
    uhid: column("UHID"),
    name: column("NAME"),
    sex: column("AGE/GENDER"),
    phone: column("MOBILE NO."),
  };
  const byPhone = new Map();
  for (const row of rows.slice(head + 1)) {
    const uhid = String(row[at.uhid]).trim().toUpperCase().replace(/^P_/, "P_");
    const phone = phone10(row[at.phone]);
    if (!UHID.test(uhid) || phone.length !== 10) continue;
    const people = byPhone.get(phone) ?? new Map();
    people.set(uhid, { uhid, name: String(row[at.name]).trim(), sex: sexOf(row[at.sex]) });
    byPhone.set(phone, people);
  }
  return byPhone;
}

const byPhone = reportRows();

const { rows: shells } = await pool.query(
  `SELECT id, name, phone, file_no, NULLIF(sex, 'Other') AS sex, health_id
     FROM patients
    WHERE file_no ~ '^GNI-[0-9]+$'
    ORDER BY id`,
);

const matched = [];
const ambiguous = [];
const nameDiffers = [];
let notInReport = 0;

for (const shell of shells) {
  const people = [...(byPhone.get(phone10(shell.phone))?.values() ?? [])];
  if (!people.length) {
    notInReport += 1;
    continue;
  }
  const same = people.filter((person) => isSameNamedPerson(shell, person.name, person.sex));
  if (same.length === 1) matched.push({ shell, uhid: same[0].uhid, reportName: same[0].name });
  else if (same.length > 1) ambiguous.push({ shell, uhids: same.map((person) => person.uhid) });
  else nameDiffers.push({ shell, people });
}

const { rows: holders } = await pool.query(
  `SELECT id, file_no, name FROM patients WHERE file_no = ANY($1::text[])`,
  [matched.map((m) => m.uhid)],
);
const holderOf = new Map(holders.map((row) => [row.file_no, row]));
const sharedUhid = new Set(
  matched.map((m) => m.uhid).filter((uhid, i, all) => all.indexOf(uhid) !== i),
);
const ready = matched.filter((m) => !holderOf.has(m.uhid) && !sharedUhid.has(m.uhid));
const duplicateCharts = matched.filter((m) => holderOf.has(m.uhid));
const sameUhidTwice = matched.filter((m) => !holderOf.has(m.uhid) && sharedUhid.has(m.uhid));

console.log(`${apply ? "APPLY" : "DRY RUN"}: ${shells.length} patient(s) with a GNI- file number`);
console.log(`  ${ready.length} match the report by mobile and name and will take its UHID`);
console.log(`  ${duplicateCharts.length} match, but another patient already holds that UHID`);
console.log(`  ${sameUhidTwice.length} match the same UHID as another GNI- patient`);
console.log(`  ${ambiguous.length} match more than one UHID in the report`);
console.log(`  ${nameDiffers.length} have the mobile in the report under a different name`);
console.log(`  ${notInReport} have no row in the report for their mobile`);

console.log("\nWill update:");
for (const m of ready) {
  console.log(`  patient ${m.shell.id}: ${m.shell.file_no} -> ${m.uhid}  ${m.shell.name}`);
}
console.log("\nSkipped, UHID already on another patient (duplicate chart, needs a merge):");
for (const m of duplicateCharts) {
  const holder = holderOf.get(m.uhid);
  console.log(
    `  patient ${m.shell.id} ${m.shell.file_no} ${m.shell.name}  <->  patient ${holder.id} ${m.uhid} ${holder.name}`,
  );
}
console.log("\nSkipped, two GNI- patients match one UHID:");
for (const m of sameUhidTwice) {
  console.log(`  patient ${m.shell.id} ${m.shell.file_no} ${m.shell.name} -> ${m.uhid}`);
}
console.log("\nSkipped, more than one UHID in the report:");
for (const a of ambiguous) {
  console.log(`  patient ${a.shell.id} ${a.shell.file_no} ${a.shell.name}: ${a.uhids.join(", ")}`);
}
console.log("\nSkipped, same mobile but a different name in the report:");
for (const d of nameDiffers) {
  const others = d.people.map((person) => `${person.uhid} ${person.name}`).join("; ");
  console.log(`  patient ${d.shell.id} ${d.shell.file_no} ${d.shell.name}: ${others}`);
}

if (apply) {
  let updated = 0;
  let bookings = 0;
  for (let i = 0; i < ready.length; i += BATCH) {
    const batch = ready.slice(i, i + BATCH);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `UPDATE patients p
            SET file_no = v.uhid, file_no_auto = FALSE, updated_at = NOW()
           FROM jsonb_to_recordset($1::jsonb) AS v(id int, uhid text, old_no text)
          WHERE p.id = v.id AND p.file_no = v.old_no
            AND NOT EXISTS (SELECT 1 FROM patients o WHERE o.file_no = v.uhid)
          RETURNING p.id, v.old_no`,
        [
          JSON.stringify(
            batch.map((m) => ({ id: m.shell.id, uhid: m.uhid, old_no: m.shell.file_no })),
          ),
        ],
      );
      for (const row of rows) {
        bookings += await carryUhidToBookings(row.id, client, row.old_no);
      }
      await client.query("COMMIT");
      updated += rows.length;
      console.log(`batch ${i / BATCH + 1}: ${rows.length} patient(s) updated`);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`stopped at batch starting ${i}:`, error.message);
      client.release();
      await pool.end();
      process.exit(1);
    }
    client.release();
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  console.log(`\nDone: ${updated} patient(s) updated, ${bookings} booking(s) moved to the UHID`);
} else {
  console.log("\nNothing was changed. Run again with --apply to write.");
}

await pool.end();
