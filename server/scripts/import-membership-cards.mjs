import "../loadEnv.js";
import fs from "node:fs";
import pool from "../config/db.js";
import { writeAuditMany } from "../services/billing/audit.js";

const argv = process.argv.slice(2);
const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const FILE = argv.find((a) => !a.startsWith("--"));
const APPLY = argv.includes("--apply");
const PLAN_CODE = flag("plan") ?? "ANNUAL1";
const BATCH = Number(flag("batch") ?? 100);
const ACTOR = flag("actor") ? Number(flag("actor")) : null;
const PAUSE_MS = 250;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isoDate(text) {
  if (!text) return null;
  const match = /^(\d{1,2})\/([A-Za-z]{3})\/(\d{4})$/.exec(String(text).trim());
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0;
  if (!month) throw new Error(`Unreadable start date "${text}" — use D/Mon/YYYY`);
  return `${match[3]}-${String(month).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function readList(file) {
  if (!file)
    throw new Error("usage: node scripts/import-membership-cards.mjs <list.json> [--apply]");
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  const seen = new Set();
  return list.map((entry) => {
    const fileNo = String(entry.file_no ?? "").trim();
    if (!fileNo) throw new Error(`Entry without file_no: ${JSON.stringify(entry)}`);
    if (seen.has(fileNo)) throw new Error(`${fileNo} is listed twice`);
    seen.add(fileNo);
    return { fileNo, name: entry.patient_name, startedOn: isoDate(entry.membership_start_date) };
  });
}

async function loadPlan() {
  const { rows } = await pool.query(
    `SELECT id, code, consult_count, dietitian_count FROM membership_plans
      WHERE lower(code) = lower($1) AND is_active`,
    [PLAN_CODE],
  );
  if (!rows.length) throw new Error(`No active membership plan with code ${PLAN_CODE}`);
  return rows[0];
}

async function resolvePatients(list) {
  const { rows } = await pool.query(
    `SELECT id, file_no, name FROM patients WHERE file_no = ANY($1::text[])`,
    [list.map((e) => e.fileNo)],
  );
  const byFile = new Map();
  for (const row of rows) byFile.set(row.file_no, [...(byFile.get(row.file_no) ?? []), row]);
  const problems = [];
  const resolved = [];
  for (const entry of list) {
    const found = byFile.get(entry.fileNo) ?? [];
    if (found.length !== 1) {
      problems.push(`${entry.fileNo} (${entry.name}): ${found.length} patients with this file no`);
      continue;
    }
    resolved.push({ ...entry, patientId: found[0].id });
  }
  return { resolved, problems };
}

async function alreadyImported(plan, patientIds) {
  const { rows } = await pool.query(
    `SELECT holder_patient_id FROM membership_cards
      WHERE source = 'import' AND plan_id = $1 AND status <> 'cancelled'
        AND holder_patient_id = ANY($2::int[])`,
    [plan.id, patientIds],
  );
  return new Set(rows.map((r) => r.holder_patient_id));
}

const INSERT = `
  INSERT INTO membership_cards (card_no, plan_id, holder_patient_id, price, consult_total,
                                dietitian_total, consult_left, dietitian_left, source,
                                started_on, import_ref, created_by, updated_by)
  SELECT 'MEM-' || lpad(nextval('membership_card_seq')::text, 6, '0'), $2, x.patient_id, 0,
         $3, $4, $3, $4, 'import', x.started_on, x.file_no, $5, $5
    FROM jsonb_to_recordset($1::jsonb) AS x(patient_id int, started_on date, file_no text)
  ON CONFLICT DO NOTHING
  RETURNING id, card_no, holder_patient_id, started_on::text AS started_on, import_ref`;

async function writeBatch(client, plan, batch) {
  const { rows } = await client.query(INSERT, [
    JSON.stringify(
      batch.map((e) => ({ patient_id: e.patientId, started_on: e.startedOn, file_no: e.fileNo })),
    ),
    plan.id,
    plan.consult_count,
    plan.dietitian_count,
    ACTOR,
  ]);
  await writeAuditMany(
    client,
    rows.map((card) => ({
      entity: "membership_cards",
      entityId: card.id,
      action: "import",
      after: {
        plan_id: plan.id,
        patient_id: card.holder_patient_id,
        file_no: card.import_ref,
        started_on: card.started_on,
        consult_left: plan.consult_count,
        dietitian_left: plan.dietitian_count,
        source: "import",
      },
    })),
    { actorId: ACTOR },
  );
  return rows;
}

async function main() {
  const list = readList(FILE);
  const plan = await loadPlan();
  const { resolved, problems } = await resolvePatients(list);
  if (problems.length) {
    console.error("Stopping — these entries don't resolve to exactly one patient:");
    for (const p of problems) console.error(`  ${p}`);
    process.exitCode = 1;
    return;
  }
  const done = await alreadyImported(
    plan,
    resolved.map((e) => e.patientId),
  );
  const todo = resolved.filter((e) => !done.has(e.patientId));
  console.log(
    `Plan ${plan.code}: ${plan.consult_count} consultations + ${plan.dietitian_count} dietitian per card`,
  );
  console.log(`Listed ${list.length} · already imported ${done.size} · to import ${todo.length}`);
  console.log(`Mode: ${APPLY ? "APPLY" : "DRY RUN (rolled back)"}`);

  let written = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const rows = await writeBatch(client, plan, batch);
      await client.query(APPLY ? "COMMIT" : "ROLLBACK");
      written += rows.length;
      console.log(
        `Batch ${i / BATCH + 1}: ${rows.length}/${batch.length} cards ${APPLY ? "created" : "would be created"}`,
      );
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    if (i + BATCH < todo.length) await sleep(PAUSE_MS);
  }
  console.log(`${APPLY ? "Created" : "Would create"} ${written} membership cards`);
}

try {
  await main();
} catch (error) {
  console.error(`Failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
