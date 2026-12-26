import { createRequire } from "node:module";
import { catalogRowsFor } from "./labCatalog.js";
import { resultsForTest } from "./labResultRules.js";
import { keepDraftRows } from "./labDraftStore.js";
import { sideOfTest } from "../../../shared/labRoute.js";

const REJECTED_REASON = "Test cancelled";
const REPORT_NOTICE = "lab_report";
const NOTHING_HIDDEN = { any: false, resultIds: [], documentIds: [] };

const asResult = (row) => ({
  id: row.id,
  testName: row.test_name,
  canonicalName: row.canonical_name,
  panelName: row.panel_name,
});

async function valuesOnlyOf(client, rows, going, staying) {
  if (!rows.length) return [];
  const params = await catalogRowsFor([...new Set([...going, ...staying])], {}, client);
  const idsFor = (names) =>
    new Set(
      names.flatMap((test) =>
        resultsForTest(
          { test, params: params.get(test) || [{ testName: test }] },
          rows.map(asResult),
        ).map((value) => value.id),
      ),
    );
  const wanted = idsFor(going);
  const shared = idsFor(staying);
  return rows.filter((row) => wanted.has(row.id) && !shared.has(row.id));
}

async function savedValues(client, { orderId = null, caseNo = null, documentIds }) {
  const { rows } = await client.query(
    `SELECT r.*, to_jsonb(r) AS copy FROM lab_results r
      WHERE r.lab_order_id = $1::uuid OR r.lab_case_no = $2::text
         OR r.document_id = ANY($3::int[])
      ORDER BY r.id FOR UPDATE OF r`,
    [orderId, caseNo, documentIds],
  );
  return rows;
}

async function analyzerValues(client, { orderId = null, labNo = null }) {
  const { rows } = await client.query(
    `SELECT r.id, r.status, c.name AS test_name, NULL AS canonical_name, NULL AS panel_name,
            to_jsonb(r) AS copy
       FROM lab_analyzer_results r
       LEFT JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
      WHERE r.lab_order_id = $1::uuid OR r.lab_case_no = $2::text
         OR r.sample_id IN (SELECT s.id FROM giniflow_lab_samples s WHERE s.lab_order_id = $1::uuid)
      ORDER BY r.id FOR UPDATE OF r`,
    [orderId, labNo],
  );
  return rows;
}

async function rejectAnalyzerValues(client, rows, { unlink, actorId }) {
  if (!rows.length) return;
  await client.query(
    `UPDATE lab_analyzer_results
        SET status = CASE WHEN status = 'superseded' THEN status ELSE 'rejected' END,
            rejected_reason = CASE WHEN status = 'superseded' THEN rejected_reason ELSE $2 END,
            verified_by = CASE WHEN status = 'superseded' THEN verified_by ELSE $3::int END,
            verified_at = CASE WHEN status = 'superseded' THEN verified_at ELSE now() END,
            lab_order_id = CASE WHEN $4::boolean THEN NULL ELSE lab_order_id END,
            sample_id = CASE WHEN $4::boolean THEN NULL ELSE sample_id END,
            updated_at = now()
      WHERE id = ANY($1::bigint[])`,
    [rows.map((row) => row.id), REJECTED_REASON, actorId ?? null, unlink],
  );
}

async function closeReportLinks(client, { patientId, documentIds, orderId = null }) {
  await client.query(
    `UPDATE report_share_links SET expires_at = NOW()
      WHERE (document_id = ANY($1::int[]) OR lab_order_id = $2::uuid) AND expires_at > NOW()`,
    [documentIds, orderId],
  );
  await client.query(
    `UPDATE patient_notifications SET read_at = NOW()
      WHERE patient_id = $1 AND kind = $2 AND read_at IS NULL
        AND data->>'documentId' = ANY($3::text[])`,
    [patientId, REPORT_NOTICE, documentIds.map(String)],
  );
}

const copies = (rows) => JSON.stringify(rows.map((row) => row.copy));

async function archive(client, target, found, input) {
  const { values, documents, analyzer, unlink } = found;
  if (!values.length && !documents.length && !analyzer.length) {
    return NOTHING_HIDDEN;
  }
  await client.query(
    `INSERT INTO giniflow_cancelled_outputs
       (kind, order_id, case_no, visit_id, patient_id, test_names, stage, report_url,
        lab_results, documents, analyzer_results, reason, actor_id, actor_role)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      target.kind,
      target.orderId ?? null,
      target.caseNo ?? null,
      target.visitId ?? null,
      target.patientId,
      target.testNames,
      target.stage ?? null,
      target.reportUrl ?? null,
      copies(values),
      copies(documents),
      copies(analyzer),
      input.reason,
      input.actorId ?? null,
      input.actorRole ?? null,
    ],
  );
  await rejectAnalyzerValues(client, analyzer, { unlink, actorId: input.actorId });
  const resultIds = values.map((row) => row.id);
  const documentIds = documents.map((row) => row.id);
  await client.query(`DELETE FROM lab_results WHERE id = ANY($1::int[])`, [resultIds]);
  await client.query(`DELETE FROM documents WHERE id = ANY($1::int[])`, [documentIds]);
  if (documentIds.length) {
    await closeReportLinks(client, {
      patientId: target.patientId,
      documentIds,
      orderId: unlink ? target.orderId : null,
    });
  }
  return { any: true, resultIds, documentIds };
}

const draftRowsStaying = (client, going, staying) => async (rows) => {
  const listed = rows.map((row, index) => ({
    id: index,
    test_name: row.testName,
    canonical_name: null,
    panel_name: row.panelName,
  }));
  const dropped = new Set(
    (await valuesOnlyOf(client, listed, going, staying)).map((row) => row.id),
  );
  return rows.filter((_, index) => !dropped.has(index));
};

const dropCancelledDrafts = (client, target, going, staying) =>
  keepDraftRows(client, target, staying.length ? draftRowsStaying(client, going, staying) : null);

const pendingOnly = (rows) => rows.filter((row) => row.status !== "superseded");

export async function archiveOrderOutputs(client, { visit, order, going, staying, input }) {
  const whole = !staying.length;
  await dropCancelledDrafts(client, { orderId: order.id }, going, staying);
  const { rows: reports } = await client.query(
    `SELECT d.id, d.lab_side, d.giniflow_lab_order_id, to_jsonb(d) AS copy FROM documents d
      WHERE d.giniflow_lab_order_id = $1 OR d.giniflow_extra_report_of = $1
      ORDER BY d.id FOR UPDATE OF d`,
    [order.id],
  );
  const { rows: tests } = await client.query(
    `SELECT test_name, lab_route FROM giniflow_lab_order_tests WHERE lab_order_id = $1`,
    [order.id],
  );
  const sidesOf = (names) =>
    new Set(
      tests
        .filter((test) => names.includes(test.test_name))
        .map((test) => sideOfTest(test.lab_route, order.is_outsourced)),
    );
  const sidesStaying = sidesOf(staying);
  const sidesGoing = sidesOf(going);
  const documents = whole
    ? reports
    : reports.filter(
        (report) =>
          report.lab_side && sidesGoing.has(report.lab_side) && !sidesStaying.has(report.lab_side),
      );
  const allValues = await savedValues(client, {
    orderId: order.id,
    documentIds: reports.map((report) => report.id),
  });
  const allAnalyzer = await analyzerValues(client, { orderId: order.id });
  const done = await archive(
    client,
    {
      kind: order.kind,
      orderId: order.id,
      visitId: visit.id,
      patientId: visit.patient_id,
      testNames: going,
      stage: order.sample_status,
      reportUrl: whole ? order.report_file_url : null,
    },
    {
      values: whole ? allValues : await valuesOnlyOf(client, allValues, going, staying),
      documents,
      analyzer: whole
        ? allAnalyzer
        : await valuesOnlyOf(client, pendingOnly(allAnalyzer), going, staying),
      unlink: whole,
    },
    input,
  );
  if (!whole && documents.some((report) => report.giniflow_lab_order_id)) {
    await client.query(
      `UPDATE giniflow_lab_orders SET report_file_url = NULL, promoted_at = NULL WHERE id = $1`,
      [order.id],
    );
  }
  return done;
}

export async function archiveCaseOutputs(client, { visitId, patientId, caseNo, going, input }) {
  const { rows } = await client.query(
    `SELECT patient_case_no, pdf_storage_path, test_names FROM lab_cases WHERE case_no = $1`,
    [caseNo],
  );
  const found = rows[0];
  if (!found) return NOTHING_HIDDEN;
  const staying = (found.test_names || []).filter((name) => !going.includes(name));
  const whole = !staying.length;
  await dropCancelledDrafts(client, { caseNo }, going, staying);
  const { rows: reports } = await client.query(
    `SELECT d.id, to_jsonb(d) AS copy FROM documents d
      WHERE d.patient_id = $1 AND (d.storage_path = $2 OR d.notes = 'lab_case:' || $3::text)
      ORDER BY d.id FOR UPDATE OF d`,
    [patientId, found.pdf_storage_path, caseNo],
  );
  const values = await savedValues(client, {
    caseNo,
    documentIds: reports.map((report) => report.id),
  });
  const analyzer = pendingOnly(await analyzerValues(client, { labNo: found.patient_case_no }));
  const done = await archive(
    client,
    {
      kind: "healthray_case",
      caseNo,
      visitId,
      patientId,
      testNames: going,
      stage: "case",
      reportUrl: whole ? found.pdf_storage_path : null,
    },
    {
      values: whole ? values : await valuesOnlyOf(client, values, going, staying),
      documents: whole ? reports : [],
      analyzer: whole ? analyzer : await valuesOnlyOf(client, analyzer, going, staying),
      unlink: false,
    },
    input,
  );
  if (whole && found.pdf_storage_path) {
    await client.query(`UPDATE lab_cases SET pdf_storage_path = NULL WHERE case_no = $1`, [caseNo]);
  }
  return done;
}

export function removeAppCopies({ resultIds = [], documentIds = [] }) {
  if (!resultIds.length && !documentIds.length) return Promise.resolve();
  const { deleteGenieOutputs } = createRequire(import.meta.url)("../../genie-sync.cjs");
  return deleteGenieOutputs({ resultIds, documentIds }).catch((e) =>
    console.warn("[giniflow cancel] patient app copies not removed:", e?.message || e),
  );
}

const HAS_OUTPUT_SQL = `
  SELECT EXISTS (SELECT 1 FROM giniflow_lab_orders o
                  WHERE o.visit_id = v.id AND o.urgency = 'today'
                    AND o.sample_status IN ('uploaded', 'reported'))
      OR EXISTS (SELECT 1 FROM lab_cases lc
                  WHERE lc.patient_id = v.patient_id AND lc.case_date = v.visit_date
                    AND (lc.pdf_storage_path IS NOT NULL OR COALESCE(lc.results_synced, FALSE)
                         OR EXISTS (SELECT 1 FROM giniflow_lab_case_actions a
                                     WHERE a.case_no = lc.case_no AND a.action = 'report_uploaded'))
                    AND NOT EXISTS (SELECT 1 FROM giniflow_lab_case_actions x
                                     WHERE x.case_no = lc.case_no AND x.action = 'cancelled'))
         AS has_output
    FROM giniflow_visits v WHERE v.id = $1`;

export async function takeBackResultsStatus(client, visitId) {
  const { rows } = await client.query(HAS_OUTPUT_SQL, [visitId]);
  if (rows[0]?.has_output) return;
  await client.query(
    `UPDATE giniflow_visits SET results_status = 'none', updated_at = NOW()
      WHERE id = $1 AND results_status <> 'none'`,
    [visitId],
  );
}
