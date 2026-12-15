import fs from "node:fs";
import "../loadEnv.js";
import pool from "../config/db.js";

const apply = process.argv.includes("--apply");
const valueOf = (flag) => process.argv.find((a) => a.startsWith(`${flag}=`))?.split("=")[1];
const confirmed = new Set((valueOf("--confirm") || "").split(",").filter(Boolean));
const reviewFile = valueOf("--review");
const BATCH = 100;
const PAUSE_MS = 500;
const MAX_EDITS = 2;
const MAX_AGE_GAP = 5;

const SOURCES = [
  {
    table: "appointments",
    idType: "int",
    select: `SELECT a.id::text AS id, a.patient_id, a.patient_name AS copy, p.name AS master,
                    a.age AS copy_age, p.age AS master_age, a.sex AS copy_sex, p.sex AS master_sex,
                    a.file_no AS copy_file, p.file_no AS master_file
               FROM appointments a JOIN patients p ON p.id = a.patient_id`,
  },
  {
    table: "flow_visits",
    idType: "uuid",
    select: `SELECT f.id::text AS id, f.patient_db_id AS patient_id, f.patient_name AS copy,
                    p.name AS master, NULL::int AS copy_age, p.age AS master_age,
                    NULL::text AS copy_sex, p.sex AS master_sex,
                    f.patient_id AS copy_file, p.file_no AS master_file
               FROM flow_visits f JOIN patients p ON p.id = f.patient_db_id`,
  },
];

const words = (name) =>
  (name || "")
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|miss|dr|master|baby|smt|shri|km|kumari)\b\.?/g, "")
    .replace(/[^a-z ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

const editDistance = (a, b) => {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
};

const sexOf = (value) => (/^[mf]/i.test(value || "") ? value[0].toLowerCase() : null);
const isPlainName = (name) => /^[A-Za-z.\s'-]+$/.test(name) && !/[\r\n]/.test(name.trim());

function classify(row) {
  const copy = words(row.copy);
  const master = words(row.master);
  if (copy.join("") === master.join("")) return "same";
  if (row.id && confirmed.has(row.id)) return "fix";
  if (!copy.length || !master.length) return "review: name missing";
  if (master.every((w) => copy.includes(w))) return "review: booking has extra words or a note";
  if (!isPlainName(row.copy) || !isPlainName(row.master)) return "review: note in the name";
  if (!row.master_file || row.copy_file !== row.master_file) return "review: different UHID";
  const sexes = [sexOf(row.copy_sex), sexOf(row.master_sex)];
  if (sexes[0] && sexes[1] && sexes[0] !== sexes[1]) return "review: different sex";
  if (
    row.copy_age != null &&
    row.master_age != null &&
    Math.abs(row.copy_age - row.master_age) > MAX_AGE_GAP
  )
    return "review: different age";
  if (new Set(master).size !== master.length) return "review: repeated word in patient record";
  if (copy[0] === master[0] && copy.every((w) => master.includes(w))) return "fix";
  if (editDistance(copy.join(" "), master.join(" ")) <= MAX_EDITS) return "fix";
  return "review: different name";
}

async function repairBatch(source, rows) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: done } = await client.query(
      `UPDATE ${source.table} t SET patient_name = r.master
         FROM jsonb_to_recordset($1::jsonb) AS r(id text, copy text, master text)
        WHERE t.id = r.id::${source.idType} AND t.patient_name = r.copy
       RETURNING r.id, r.copy, r.master`,
      [JSON.stringify(rows.map(({ id, copy, master }) => ({ id, copy, master: master.trim() })))],
    );
    if (source.table === "appointments" && done.length) {
      await client.query(
        `INSERT INTO appointment_change_log
           (appointment_id, field, field_label, old_value, new_value, changed_by)
         SELECT r.id::int, 'patient_name', 'Patient Name', r.copy, r.master, 'Patient name repair'
           FROM jsonb_to_recordset($1::jsonb) AS r(id text, copy text, master text)`,
        [JSON.stringify(done)],
      );
    }
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    return done.length;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const review = [];
try {
  for (const source of SOURCES) {
    const { rows } = await pool.query(
      `${source.select} WHERE LOWER(${source.table === "appointments" ? "a" : "f"}.patient_name) <> LOWER(p.name)`,
    );
    const groups = {};
    for (const row of rows) (groups[classify(row)] ??= []).push(row);
    const fixes = groups.fix || [];
    console.log(`\n${apply ? "APPLY" : "DRY RUN"} ${source.table}`);
    for (const [reason, list] of Object.entries(groups)) {
      if (reason === "same") continue;
      const patients = new Set(list.map((r) => r.patient_id)).size;
      console.log(`  ${reason}: ${list.length} row(s), ${patients} patient(s)`);
      if (reason !== "fix")
        review.push(...list.map((r) => ({ table: source.table, reason, ...r })));
    }
    if (process.argv.includes("--list"))
      for (const r of fixes)
        console.log(`    ${r.id} p${r.patient_id} [${r.copy}] -> [${r.master}]`);
    let changed = 0;
    for (let i = 0; i < fixes.length; i += BATCH) {
      changed += await repairBatch(source, fixes.slice(i, i + BATCH));
      console.log(
        `  ${Math.min(i + BATCH, fixes.length)}/${fixes.length} processed, ${changed} ${apply ? "changed" : "would change"}`,
      );
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
  if (reviewFile) {
    const columns = Object.keys(review[0] || {});
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [columns, ...review.map((r) => columns.map((c) => r[c]))];
    fs.writeFileSync(reviewFile, lines.map((l) => l.map(cell).join(",")).join("\n"), {
      mode: 0o600,
    });
    console.log(`\n${review.length} row(s) for review written to ${reviewFile}`);
  }
} catch (error) {
  console.error("stopped:", error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
