process.env.VALKEY_URL = "";
if (!process.env.DATABASE_URL) await import("../loadEnv.js");
const { default: pool } = await import("../config/db.js");
const { issuedReportName, pdfNameOf } = await import("../services/lab/labReportName.js");

const APPLY = process.argv.includes("--apply");
const BATCH = 100;
const dayArg = process.argv.find((arg) => /^\d{4}-\d{2}-\d{2}$/.test(arg));
const day =
  dayArg || new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const WAITING_SQL = `
  SELECT d.id, d.title AS old_title, d.file_name AS old_file_name,
         d.doc_date::text AS doc_date, r.id AS report_id, r.snapshot
    FROM documents d
    JOIN LATERAL (SELECT id, snapshot, verified_at FROM lab_reports
                   WHERE document_id = d.id ORDER BY version DESC LIMIT 1) r ON TRUE
   WHERE d.id IN (SELECT document_id FROM lab_reports
                   WHERE verified_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
                     AND verified_at < (($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))
     AND d.source = 'scribe_lab'
     AND (d.title LIKE 'Lab report — %' OR d.title LIKE 'Amended lab report — %')
     AND d.id > $2
   ORDER BY d.id LIMIT $3`;

const RENAME_SQL = `
  WITH named AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb)
      AS n(id int, report_id bigint, old_title text, old_file_name text, title text, file_name text)
  ), renamed AS (
    UPDATE documents d SET title = n.title, file_name = n.file_name
      FROM named n WHERE d.id = n.id AND d.title = n.old_title
    RETURNING d.id
  )
  INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
  SELECT NULL, 'rename_lab_report', 'lab_report', n.report_id,
         jsonb_build_object('documentId', n.id, 'oldTitle', n.old_title,
                            'oldFileName', n.old_file_name)
    FROM named n JOIN renamed USING (id)`;

const nameFor = (row) => {
  const title = issuedReportName({ ...row.snapshot, reportDate: row.doc_date });
  return {
    id: row.id,
    report_id: row.report_id,
    old_title: row.old_title,
    old_file_name: row.old_file_name,
    title,
    file_name: pdfNameOf(title),
  };
};

const masked = (title) => title.replace(/^.*?( \([^)]*\))? - /, "<patient> - ").slice(0, 90);

let after = 0;
let total = 0;
const client = await pool.connect();
try {
  for (;;) {
    await client.query("BEGIN");
    const { rows } = await client.query(WAITING_SQL, [day, after, BATCH]);
    if (!rows.length) {
      await client.query("ROLLBACK");
      break;
    }
    const named = rows.map(nameFor);
    const { rowCount } = await client.query(RENAME_SQL, [JSON.stringify(named)]);
    await client.query(APPLY ? "COMMIT" : "ROLLBACK");
    if (!total) console.log("Example:", masked(named[0].title));
    total += rowCount;
    after = rows.at(-1).id;
    console.log(`${APPLY ? "Renamed" : "Would rename"} ${rowCount} of ${rows.length}`);
  }
  console.log(`${APPLY ? "Done" : "Dry run"} for ${day}: ${total} reports`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
