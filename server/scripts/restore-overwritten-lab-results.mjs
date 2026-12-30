import "../loadEnv.js";
const { default: pool } = await import("../config/db.js");
const { auditLabReport } = await import("../services/lab/labReportIssue.js");
const { orderReportData } = await import("../services/lab/labReportData.js");
const { canonicalOf } = await import("../services/giniflow/labResultRules.js");

const APPLY = process.argv.includes("--apply");
const CASES = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));

if (!CASES.length) {
  console.log(
    "Usage: node scripts/restore-overwritten-lab-results.mjs L00299 [L00297 ...] [--apply]",
  );
  process.exit(1);
}

const LOST_SQL = `
  WITH latest AS (
    SELECT DISTINCT ON (r.lab_order_id) r.*
      FROM lab_reports r JOIN giniflow_lab_orders o ON o.id = r.lab_order_id
     WHERE o.case_no = $1
     ORDER BY r.lab_order_id, r.version DESC
  )
  SELECT latest.id AS report_id, latest.fingerprint, o.id AS order_id, o.case_no, p.file_no,
         section->>'groupName' AS panel, item AS reported, l.id AS row_id,
         l.test_name AS row_name, l.panel_name AS row_panel,
         COALESCE(l.result::text, l.result_text) AS row_value,
         other.id AS other_order_id, other.case_no AS other_case_no,
         o.created_at < other.created_at AS ordered_first,
         COALESCE((SELECT min(x.verified_at) FROM lab_reports x WHERE x.lab_order_id = other.id),
                  now()) AS other_saved_at,
         latest.verified_at AS saved_at,
         COALESCE((SELECT bool_or(a.is_critical) FROM lab_analyzer_results a
                     JOIN lab_test_catalog c ON c.id = a.lab_test_catalog_id
                    WHERE a.lab_order_id = o.id AND a.status = 'verified'
                      AND lower(c.name) = lower(item->>'name')), FALSE) AS is_critical
    FROM latest
    JOIN giniflow_lab_orders o ON o.id = latest.lab_order_id
    JOIN patients p ON p.id = latest.patient_id
   CROSS JOIN LATERAL jsonb_array_elements(latest.snapshot->'sections') AS section
   CROSS JOIN LATERAL jsonb_array_elements(section->'rows') AS item
    JOIN lab_results l ON l.id = (item->>'id')::int AND l.patient_id = latest.patient_id
    JOIN giniflow_lab_orders other ON other.id = l.lab_order_id AND other.id <> o.id
   WHERE NOT EXISTS (SELECT 1 FROM lab_results own
                      WHERE own.lab_order_id = o.id AND own.test_name = item->>'name')
     AND NOT COALESCE((item->>'shared')::boolean, FALSE)
   ORDER BY l.id`;

const COPY_SQL = `
  INSERT INTO lab_results (patient_id, consultation_id, appointment_id, test_date, panel_name,
                           test_name, canonical_name, result, result_text, unit, flag, ref_range,
                           is_critical, source, notes, lab_order_id, created_at)
  SELECT patient_id, consultation_id, appointment_id, test_date, panel_name,
         test_name, canonical_name, result, result_text, unit, flag, ref_range,
         is_critical, source, notes, lab_order_id, $2
    FROM lab_results WHERE id = $1
  RETURNING id`;

const REPORTED_SQL = `
  UPDATE lab_results
     SET lab_order_id = $2, test_name = $3, panel_name = $4, canonical_name = $5, result = $6,
         result_text = $7, unit = $8, flag = $9, ref_range = $10, is_critical = $11
   WHERE id = $1`;

const reportedValues = ({ order_id, reported, panel, is_critical }) => {
  const isNumber = reported.result !== "" && Number.isFinite(Number(reported.result));
  return [
    order_id,
    reported.name,
    panel,
    canonicalOf(reported.name, reported.unit),
    isNumber ? Number(reported.result) : null,
    isNumber ? null : reported.result,
    reported.unit || null,
    reported.flag || null,
    reported.refRange || null,
    is_critical,
  ];
};

async function keepRowOrder(client, orderId, originalIds) {
  const { rows } = await client.query(`SELECT id FROM lab_results WHERE lab_order_id = $1`, [
    orderId,
  ]);
  const placeOf = (id) => originalIds.get(id) ?? id;
  const ordered = rows.map(({ id }) => id).sort((a, b) => placeOf(a) - placeOf(b));
  for (const id of ordered)
    await client.query(
      `UPDATE lab_results SET id = nextval(pg_get_serial_sequence('lab_results', 'id')) WHERE id = $1`,
      [id],
    );
}

async function restore(client, lost, copies) {
  const later = lost.ordered_first ? lost.other_order_id : lost.order_id;
  const savedAt = lost.ordered_first ? lost.other_saved_at : lost.saved_at;
  const { rows } = await client.query(COPY_SQL, [lost.row_id, savedAt]);
  const copyId = rows[0].id;
  const target = lost.ordered_first ? lost.row_id : copyId;
  await client.query(REPORTED_SQL, [target, ...reportedValues(lost)]);
  if (!copies.has(later)) copies.set(later, new Map());
  copies.get(later).set(copyId, lost.row_id);
  await auditLabReport(client, {
    actorId: null,
    action: "restore_lab_result",
    reportId: lost.report_id,
    details: {
      source: lost.order_id,
      testName: lost.reported.name,
      restored: lost.reported.result,
      takenBy: lost.other_order_id,
    },
  });
}

const statusOf = async (client, orderId) => {
  const { rows } = await client.query(
    `SELECT fingerprint FROM lab_reports WHERE lab_order_id = $1 ORDER BY version DESC LIMIT 1`,
    [orderId],
  );
  if (!rows.length) return "no report yet";
  const { fingerprint } = await orderReportData(orderId, client);
  return rows[0].fingerprint === fingerprint ? "matches its approved report" : "needs approval";
};

const client = await pool.connect();
try {
  for (const caseNo of CASES) {
    await client.query(APPLY ? "BEGIN" : "BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '15s'");
    const { rows: lost } = await client.query(LOST_SQL, [caseNo]);
    if (!lost.length) console.log(`${caseNo}: nothing to restore`);
    const copies = new Map();
    for (const item of lost) {
      console.log(
        `${APPLY ? "restoring" : "would restore"} ${item.file_no} ${caseNo}: ` +
          `${item.reported.name} = ${item.reported.result} (${item.panel}); ` +
          `${item.other_case_no} keeps ${item.row_name} = ${item.row_value} (${item.row_panel})`,
      );
      if (APPLY) await restore(client, item, copies);
    }
    for (const [orderId, originalIds] of copies) await keepRowOrder(client, orderId, originalIds);
    const orders = new Map(
      lost.flatMap((item) => [
        [item.case_no, item.order_id],
        [item.other_case_no, item.other_order_id],
      ]),
    );
    for (const [name, id] of orders) console.log(`  ${name}: ${await statusOf(client, id)}`);
    await client.query(APPLY ? "COMMIT" : "ROLLBACK");
  }
} catch (e) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Stopped, nothing saved for this order:", e.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
