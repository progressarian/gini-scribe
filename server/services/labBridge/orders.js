import pool from "../../config/db.js";
import { httpError } from "../billing/transaction.js";
import { catalogRowsFor } from "../giniflow/labCatalog.js";
import { CASE_NOT_CANCELLED_SQL } from "../giniflow/testsHold.js";

const RECENT_DAYS = 2;

const SAMPLE_SQL = `
  SELECT s.id, s.accession_no, s.source, s.updated_at, st.suffix,
         COALESCE((SELECT array_agg(x->>'name') FROM jsonb_array_elements(s.tests) x), '{}') AS tube_tests,
         CASE WHEN s.source = 'floor_order' THEN o.sample_status IS DISTINCT FROM 'cancelled'
              ELSE lc.case_no IS NOT NULL AND ${CASE_NOT_CANCELLED_SQL("lc")} END AS live,
         CASE WHEN s.source = 'floor_order' THEN
                COALESCE((SELECT array_agg(t.test_name) FROM giniflow_lab_order_tests t
                           WHERE t.lab_order_id = s.lab_order_id AND t.status <> 'cancelled'), '{}')
              ELSE COALESCE((SELECT array_agg(n) FROM unnest(lc.test_names) n
                              WHERE NOT EXISTS (
                                SELECT 1 FROM giniflow_test_cancellations c
                                 WHERE c.kind = 'healthray_case' AND c.case_no = lc.case_no
                                   AND c.snapshot ? 'cancelledTest' AND c.test_name = n)), '{}')
         END AS live_tests
    FROM giniflow_lab_samples s
    JOIN lab_sample_types st ON st.id = s.sample_type_id
    LEFT JOIN giniflow_lab_orders o ON o.id = s.lab_order_id
    LEFT JOIN lab_cases lc ON s.source = 'healthray_case' AND lc.patient_case_no = s.case_no`;

async function analyzerOf(bridgeId, analyzerId, db) {
  const { rows } = await db.query(
    `SELECT a.id, a.model_id, m.no_order_reply
       FROM lab_analyzers a JOIN lab_analyzer_models m ON m.id = a.model_id
      WHERE a.id = $1 AND a.bridge_id = $2 AND a.is_active`,
    [analyzerId, bridgeId],
  );
  if (!rows[0]) throw httpError(404, "This bridge has no such active analyzer");
  return rows[0];
}

async function codeBook(modelIds, testNames, db) {
  const names = [...new Set(testNames)];
  const byName = names.length ? await catalogRowsFor(names, {}, db) : new Map();
  const testIds = [...new Set([...byName.values()].flat().map((param) => Number(param.testId)))];
  const { rows } =
    testIds.length && modelIds.length
      ? await db.query(
          `SELECT DISTINCT ON (model_id, lab_test_catalog_id) model_id, lab_test_catalog_id, host_code
             FROM lab_analyzer_test_map
            WHERE model_id = ANY($1::int[]) AND is_active AND lab_test_catalog_id = ANY($2::bigint[])
            ORDER BY model_id, lab_test_catalog_id, id`,
          [modelIds, testIds],
        )
      : { rows: [] };
  const codeOf = new Map(
    rows.map((row) => [`${row.model_id}:${row.lab_test_catalog_id}`, row.host_code]),
  );
  return (modelId, tubeNames) => {
    const codes = new Set();
    for (const name of tubeNames) {
      for (const param of byName.get(name) || []) {
        const code = codeOf.get(`${modelId}:${param.testId}`);
        if (code) codes.add(code);
      }
    }
    return [...codes].sort().map((code) => ({ code }));
  };
}

const liveTubeTests = (row) => {
  if (!row.live) return [];
  const live = new Set(row.live_tests);
  return row.tube_tests.filter((name) => live.has(name));
};

export async function orderForAccession(bridgeId, analyzerId, accession, db = pool) {
  const analyzer = await analyzerOf(bridgeId, analyzerId, db);
  const { rows } = await db.query(`${SAMPLE_SQL} WHERE s.accession_no = $1`, [accession]);
  const row = rows[0];
  if (!row) return { accession, found: false, tests: [], reply: analyzer.no_order_reply };
  const names = liveTubeTests(row);
  const codesFor = await codeBook([analyzer.model_id], names, db);
  const tests = codesFor(analyzer.model_id, names);
  return {
    accession,
    found: true,
    cancelled: !row.live,
    tests,
    reply: tests.length ? "order" : row.live ? analyzer.no_order_reply : "skip",
  };
}

export async function ordersSince(bridgeId, since, db = pool) {
  const { rows: analyzers } = await db.query(
    `SELECT DISTINCT a.model_id, m.code
       FROM lab_analyzers a JOIN lab_analyzer_models m ON m.id = a.model_id
      WHERE a.bridge_id = $1 AND a.is_active AND a.mode = 'host_query'`,
    [bridgeId],
  );
  const floor = new Date(Date.now() - RECENT_DAYS * 86400000);
  const from = since && new Date(since) > floor ? new Date(since) : floor;
  const { rows } = await db.query(
    `${SAMPLE_SQL} WHERE s.updated_at > $1 ORDER BY s.updated_at LIMIT 2000`,
    [from],
  );
  const tubes = rows.map((row) => ({ row, names: liveTubeTests(row) }));
  const codesFor = await codeBook(
    analyzers.map((a) => a.model_id),
    tubes.flatMap((tube) => tube.names),
    db,
  );
  const orders = tubes.map(({ row, names }) => ({
    accession: row.accession_no,
    cancelled: !row.live,
    updatedAt: row.updated_at,
    byModel: Object.fromEntries(analyzers.map((a) => [a.code, codesFor(a.model_id, names)])),
  }));
  return { orders, until: rows.length ? rows[rows.length - 1].updated_at : from };
}
