import "../loadEnv.js";
import pool from "../config/db.js";
import { readTest } from "../services/labCatalog/read.js";
import {
  addField,
  createAndLinkReport,
  replaceRanges,
  updateField,
} from "../services/labCatalog/write.js";
import { ALL_AGES, fieldIssues } from "../../shared/labCatalogRules.js";

const APPLY = process.argv.includes("--apply");
const CATALOG_ID = "50950649-4e7b-4b28-8daa-89686d6143e9";
const REPORT_NAME = "General Health Check-up";

const range = (gender, limits) => ({
  gender,
  minAgeDays: ALL_AGES.min,
  maxAgeDays: ALL_AGES.max,
  ...limits,
});

const PLAN = [
  { heading: "Haematology · Complete Blood Count (CBC)" },
  { report: 57492, label: "Complete Blood Count(CBC)" },
  { heading: "Haematology · ESR" },
  {
    add: "ESR (Westergreen)",
    unit: "mm/hr",
    required: true,
    ranges: [range("Male", { min: 0, max: 22 }), range("Female", { min: 0, max: 29 })],
  },
  { heading: "Biochemistry · Lipid Profile" },
  { report: 54396, label: "LIPID PROFILE" },
  { heading: "Biochemistry · HbA1c" },
  { report: 54387, label: "HBA1C" },
  { heading: "Biochemistry · Liver Function Test (LFT)" },
  { report: 54457, label: "LIVER FUNCTION TEST (LFT)" },
  { heading: "Biochemistry · Renal Function Test (RFT)" },
  { report: 54432, label: "RFT (Renal Function Test)" },
  { heading: "Biochemistry · Calcium" },
  { report: 231328, label: "CALCIUM" },
  { heading: "Biochemistry · Iron Studies" },
  { report: 76039, label: "IRON STUDIES" },
  { heading: "Biochemistry · Blood Sugar" },
  { report: 76030, label: "Fasting Blood Sugar" },
  {
    add: "Glucose Post Prandial",
    unit: "mg/dl",
    required: false,
    ranges: [range("Both", { min: 90, max: 120 })],
  },
  {
    add: "Random Blood Sugar",
    unit: "mg/dl",
    required: false,
    ranges: [range("Both", { min: 70, max: 160 })],
  },
  { heading: "Clinical Pathology · Urine Routine" },
  { report: 54419, label: "URINE ROUTINE Micro" },
  { heading: "Immunology · Vitamin B12 and Vitamin D" },
  { report: 54403, label: "Vitamin - B12" },
  {
    add: "Serum Vitamin D Total, 25-Hydroxy",
    unit: "ng/mL",
    required: true,
    ranges: [
      range("Both", {
        text: "Deficiency <20.0, insufficiency 20-30, sufficiency 30.0-100.0, toxicity >100.0",
      }),
    ],
  },
  { heading: "Immunology · Thyroid Function Test (TFT)" },
  { report: 76024, label: "TFT (Thyroid Function Test) Total" },
];

const SHARE_FIELDS = `
  WITH wanted AS (
    SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(test_id bigint, sequence int, is_required boolean)
  ),
  added AS (
    INSERT INTO lab_report_tests (report_id, test_id, sequence, is_required)
    SELECT $1::bigint, w.test_id, w.sequence, w.is_required FROM wanted w
    ON CONFLICT (report_id, test_id) DO NOTHING
    RETURNING test_id
  )
  INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after)
  SELECT 'field', a.test_id::text, 'share', NULL,
         jsonb_build_object('report_id', $1::text, 'report', $3::text, 'name', f.name)
    FROM added a
    JOIN lab_test_catalog f ON f.id = a.test_id`;

const SET_ORDER = `
  UPDATE lab_report_tests rt SET sequence = x.ord
    FROM unnest($2::bigint[]) WITH ORDINALITY AS x(test_id, ord)
   WHERE rt.report_id = $1 AND rt.test_id = x.test_id AND rt.sequence IS DISTINCT FROM x.ord`;

const CURRENT_ORDER = `
  SELECT test_id FROM lab_report_tests WHERE report_id = $1 ORDER BY sequence, test_id`;

const ORDER_AUDIT = `
  INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after)
  VALUES ('order', $1, 'move', $2, $3)`;

const TRANSACTION_WORDS = /^\s*(BEGIN|COMMIT|ROLLBACK)\s*$/i;

function rehearsalDb(client) {
  const held = {
    query: (text, params) =>
      TRANSACTION_WORDS.test(String(text)) ? { rows: [], rowCount: 0 } : client.query(text, params),
    release: () => {},
  };
  return { query: held.query, connect: async () => held };
}

async function slowQueries() {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE state = 'active' AND backend_type = 'client backend' AND pid <> pg_backend_pid()
        AND now() - query_start > interval '30 seconds'`,
  );
  return rows[0].n;
}

async function inOneTransaction(db, work) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function ensureReport(db) {
  const { rows } = await db.query(
    `SELECT c.test_name, c.lab_report_id, c.results_as_file, c.updated_at, r.name AS report_name
       FROM giniflow_test_catalog c
       LEFT JOIN lab_report_catalog r ON r.id = c.lab_report_id
      WHERE c.id = $1`,
    [CATALOG_ID],
  );
  const test = rows[0];
  if (!test) throw new Error("General Health Check-up test not found");
  if (test.results_as_file) throw new Error("The test is marked as file-only — stopping");
  if (test.lab_report_id) {
    if (test.report_name !== REPORT_NAME) {
      throw new Error(`The test is already linked to "${test.report_name}" — stopping`);
    }
    console.log(`report: already linked (${test.lab_report_id})`);
    return String(test.lab_report_id);
  }
  const made = await createAndLinkReport(
    CATALOG_ID,
    { name: REPORT_NAME, expectedUpdatedAt: test.updated_at },
    null,
    db,
  );
  console.log(`report: created and linked (${made.reportId})`);
  return made.reportId;
}

async function sourceFields(db, step) {
  const { rows } = await db.query(
    `SELECT rt.test_id, rt.is_required, f.name, r.name AS report_name
       FROM lab_report_tests rt
       JOIN lab_report_catalog r ON r.id = rt.report_id AND COALESCE(r.is_active, TRUE)
       JOIN lab_test_catalog f ON f.id = rt.test_id AND COALESCE(f.is_active, TRUE)
      WHERE rt.report_id = $1
      ORDER BY rt.sequence, rt.test_id`,
    [step.report],
  );
  if (!rows.length) throw new Error(`Report ${step.report} (${step.label}) has no fields`);
  if (rows[0].report_name !== step.label) {
    throw new Error(`Report ${step.report} is "${rows[0].report_name}", expected "${step.label}"`);
  }
  return rows.map((row) => ({
    id: String(row.test_id),
    name: row.name,
    required: row.is_required,
    shared: true,
  }));
}

const fieldStamp = async (db, fieldId) =>
  (await db.query(`SELECT updated_at FROM lab_test_catalog WHERE id = $1`, [fieldId])).rows[0]
    .updated_at;

async function ensureNewField(db, reportId, step) {
  const { rows } = await db.query(
    `SELECT f.id, rt.is_required,
            (SELECT count(*)::int FROM lab_test_ranges x WHERE x.test_id = f.id) AS ranges
       FROM lab_report_tests rt
       JOIN lab_test_catalog f ON f.id = rt.test_id
      WHERE rt.report_id = $1 AND f.name = $2`,
    [reportId, step.add],
  );
  let field = rows[0];
  let state = "already there";
  if (!field) {
    const made = await addField(reportId, { name: step.add, unit: step.unit }, null, db);
    field = { id: made.id, is_required: true, ranges: 0 };
    state = "created";
  }
  if (!field.ranges) {
    await replaceRanges(
      field.id,
      { expectedUpdatedAt: await fieldStamp(db, field.id), ranges: step.ranges },
      null,
      db,
    );
  }
  if (field.is_required !== step.required) {
    await updateField(
      field.id,
      { expectedUpdatedAt: await fieldStamp(db, field.id), reportId, required: step.required },
      null,
      db,
    );
  }
  console.log(`new field: ${step.add} — ${state}`);
  return { id: String(field.id), name: step.add, required: step.required, shared: false };
}

async function ensureHeading(db, reportId, step) {
  const { rows } = await db.query(
    `SELECT f.id FROM lab_report_tests rt
       JOIN lab_test_catalog f ON f.id = rt.test_id AND f.input_type = 'group'
      WHERE rt.report_id = $1 AND f.name = $2`,
    [reportId, step.heading],
  );
  let id = rows[0]?.id;
  if (!id) id = (await addField(reportId, { name: step.heading, type: "group" }, null, db)).id;
  console.log(`category title: ${step.heading} — ${rows[0] ? "already there" : "created"}`);
  return { id: String(id), name: step.heading, required: false, shared: false };
}

async function build(db) {
  const reportId = await ensureReport(db);
  const ordered = [];
  for (const step of PLAN) {
    if (step.report) ordered.push(...(await sourceFields(db, step)));
    else if (step.heading) ordered.push(await ensureHeading(db, reportId, step));
    else ordered.push(await ensureNewField(db, reportId, step));
  }
  const names = ordered.map((f) => f.name.toLowerCase());
  const repeated = names.filter((name, at) => names.indexOf(name) !== at);
  if (repeated.length) throw new Error(`Two fields share a name: ${repeated.join(", ")}`);

  const shared = ordered
    .map((field, at) => ({ ...field, sequence: at + 1 }))
    .filter((field) => field.shared)
    .map((field) => ({
      test_id: field.id,
      sequence: field.sequence,
      is_required: field.required,
    }));
  const counts = await inOneTransaction(db, async (client) => {
    const added = await client.query(SHARE_FIELDS, [reportId, JSON.stringify(shared), REPORT_NAME]);
    const before = (await client.query(CURRENT_ORDER, [reportId])).rows.map((row) =>
      String(row.test_id),
    );
    const order = ordered.map((f) => f.id);
    const moved = await client.query(SET_ORDER, [reportId, order]);
    if (moved.rowCount) {
      await client.query(ORDER_AUDIT, [
        String(reportId),
        JSON.stringify({ order: before }),
        JSON.stringify({ order }),
      ]);
    }
    return { added: added.rowCount, moved: moved.rowCount };
  });
  console.log(
    `existing fields: ${shared.length} in the plan, ${counts.added} newly added to the report`,
  );
  console.log(`order: ${counts.moved} position(s) set`);
  return readTest(CATALOG_ID, db);
}

function report(test) {
  const fields = test.report.fields;
  const typed = fields.filter((f) => f.type !== "group");
  console.log(`\n${test.name} → report "${test.report.name}" (${test.report.id})`);
  console.log(
    `${fields.length} rows: ${fields.length - typed.length} headings, ${typed.length} result fields ` +
      `(${typed.filter((f) => f.type === "calculated").length} calculated)`,
  );
  for (const f of fields) {
    const outside = (f.formula?.inputs || []).filter((i) => !i.inReport).map((i) => i.name);
    const issues = [...fieldIssues(f).map((i) => i.text)];
    if (outside.length) issues.push(`formula uses ${outside.join(", ")} from outside this report`);
    const required = f.depth === 0 ? (f.required ? " · required" : " · optional") : "";
    console.log(
      `${"  ".repeat(f.depth + 1)}${f.name} [${f.type}${f.unit ? `, ${f.unit}` : ""}]${required}` +
        `${issues.length ? `  ⚠ ${issues.join("; ")}` : ""}`,
    );
  }
}

try {
  const slow = await slowQueries();
  if (slow) {
    console.error(`${slow} query(ies) have run over 30s — the database is busy, try later`);
    process.exit(1);
  }
  if (APPLY) {
    report(await build(pool));
    console.log("\ndone — written");
  } else {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      report(await build(rehearsalDb(client)));
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
    console.log("\ndry run — rolled back, nothing written; pass --apply to write");
  }
} catch (e) {
  console.error(`stopped: ${e.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
