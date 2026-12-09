import "../loadEnv.js";

const { default: pool } = await import("../config/db.js");
const { runServerExtraction } = await import("../routes/documents.js");

const args = process.argv.slice(2);
const arg = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const APPLY = args.includes("--apply");
const SINCE = arg("since") || "2026-12-01";
const PATIENT = arg("patient") || null;
const LIMIT = Number(arg("limit")) || 100;
const PAUSE_MS = 2000;
const MAX_ACTIVE = 40;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function databaseIsBusy() {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS active,
            count(*) FILTER (WHERE now() - query_start > interval '30 seconds')::int AS slow
       FROM pg_stat_activity
      WHERE state = 'active' AND pid <> pg_backend_pid()
        AND backend_type = 'client backend'
        AND query NOT LIKE 'START_REPLICATION%'`,
  );
  console.log(`database: ${rows[0].active} active queries, ${rows[0].slow} running over 30s`);
  return rows[0].active > MAX_ACTIVE || rows[0].slow > 0;
}

async function pendingDocuments() {
  const { rows } = await pool.query(
    `SELECT d.id, d.patient_id, p.file_no, d.doc_date::text AS doc_date, d.title
       FROM documents d
       JOIN patients p ON p.id = d.patient_id
      WHERE d.doc_type = 'lab_report'
        AND d.notes LIKE 'lab_case:%'
        AND d.doc_date >= $1::date
        AND (d.extracted_data IS NULL OR d.extracted_data->>'extraction_status' = 'failed')
        AND d.storage_path IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM lab_results r WHERE r.document_id = d.id)
        AND ($2::text IS NULL OR p.file_no = $2)
      ORDER BY d.doc_date, d.id
      LIMIT $3`,
    [SINCE, PATIENT, LIMIT],
  );
  return rows;
}

async function run() {
  const docs = await pendingDocuments();
  console.log(
    `${docs.length} lab case report(s) never read since ${SINCE}${PATIENT ? ` for ${PATIENT}` : ""}`,
  );
  for (const d of docs) console.log(`  doc ${d.id}  ${d.file_no}  ${d.doc_date}  ${d.title}`);
  if (!APPLY) {
    console.log("dry run: nothing written. Add --apply to read these reports.");
    return;
  }
  if (await databaseIsBusy()) {
    console.log("database is busy: stopping before any write. Try again later.");
    process.exitCode = 1;
    return;
  }
  let done = 0;
  let values = 0;
  for (const d of docs) {
    const result = await runServerExtraction(d.id, { skipIfNotPending: false });
    if (!result?.success) {
      console.log(`stopped at doc ${d.id}: ${result?.error_message || "extraction failed"}`);
      process.exitCode = 1;
      break;
    }
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM lab_results WHERE document_id = $1`,
      [d.id],
    );
    done += 1;
    values += rows[0].n;
    console.log(`[${done}/${docs.length}] doc ${d.id} ${d.file_no}: ${rows[0].n} value(s) written`);
    await sleep(PAUSE_MS);
  }
  console.log(`finished: ${done} report(s) read, ${values} value(s) written`);
}

try {
  await run();
} catch (e) {
  console.error("stopped on error:", e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
