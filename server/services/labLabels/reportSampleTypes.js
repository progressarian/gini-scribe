import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { CATALOG_NAMES_SQL, FLAT, reportIdsFor } from "../giniflow/labCatalog.js";
import { writeLabAudit } from "./audit.js";

const LINKS = Object.freeze({
  report: {
    table: "lab_report_sample_types",
    key: "report_id",
    entity: "report_sample_type",
    owner: `SELECT id, name FROM lab_report_catalog
             WHERE id = $1 AND COALESCE(is_active, TRUE) FOR UPDATE`,
    missing: "That report is not available",
  },
  test: {
    table: "lab_test_sample_types",
    key: "test_id",
    entity: "test_sample_type",
    owner: `SELECT id, test_name AS name FROM giniflow_test_catalog
             WHERE id = $1 AND is_active AND COALESCE(category, 'lab') = 'lab' FOR UPDATE`,
    missing: "That test is not available",
  },
});

const typeIdsOf = (value) => (value || []).map(Number);

export async function listReportSampleTypes(db = pool) {
  const { rows } = await db.query(
    `SELECT r.id, r.name,
            COALESCE(array_agg(l.sample_type_id ORDER BY t.sort) FILTER (WHERE l.sample_type_id IS NOT NULL),
                     '{}') AS sample_type_ids
       FROM lab_report_catalog r
       LEFT JOIN lab_report_sample_types l ON l.report_id = r.id
       LEFT JOIN lab_sample_types t ON t.id = l.sample_type_id
      WHERE COALESCE(r.is_active, TRUE)
      GROUP BY r.id, r.name
      ORDER BY lower(r.name), r.id`,
  );
  return rows.map((row) => ({
    reportId: String(row.id),
    name: row.name,
    sampleTypeIds: typeIdsOf(row.sample_type_ids),
  }));
}

async function reportTypesByTest(names, db) {
  const reportsByTest = await reportIdsFor(names, db);
  const reportIds = [...new Set([...reportsByTest.values()].flat())];
  if (!reportIds.length) return new Map();
  const { rows } = await db.query(
    `SELECT l.report_id::text AS report_id, l.sample_type_id
       FROM lab_report_sample_types l
       JOIN lab_sample_types t ON t.id = l.sample_type_id AND t.is_active
      WHERE l.report_id = ANY($1::bigint[])
      ORDER BY t.sort, t.name`,
    [reportIds],
  );
  const byReport = new Map();
  for (const row of rows) {
    if (!byReport.has(row.report_id)) byReport.set(row.report_id, []);
    byReport.get(row.report_id).push(row.sample_type_id);
  }
  return new Map(
    [...reportsByTest].map(([name, ids]) => [
      name,
      [...new Set(ids.flatMap((id) => byReport.get(id) || []))],
    ]),
  );
}

export async function listTestSampleTypes(db = pool) {
  const { rows } = await db.query(
    `SELECT c.id, c.test_name,
            COALESCE(array_agg(l.sample_type_id ORDER BY t.sort) FILTER (WHERE l.sample_type_id IS NOT NULL),
                     '{}') AS sample_type_ids
       FROM giniflow_test_catalog c
       LEFT JOIN lab_test_sample_types l ON l.test_id = c.id
       LEFT JOIN lab_sample_types t ON t.id = l.sample_type_id
      WHERE c.is_active AND COALESCE(c.category, 'lab') = 'lab'
      GROUP BY c.id, c.test_name
      ORDER BY lower(c.test_name), c.id`,
  );
  const fromReport = await reportTypesByTest(
    rows.map((row) => row.test_name),
    db,
  );
  return rows.map((row) => ({
    testId: row.id,
    name: row.test_name,
    sampleTypeIds: typeIdsOf(row.sample_type_ids),
    reportSampleTypeIds: fromReport.get(row.test_name) || [],
  }));
}

export async function testSampleTypesByName(names, db = pool) {
  if (!names.length) return new Map();
  const { rows } = await db.query(
    `SELECT w.name, l.sample_type_id
       FROM unnest($1::text[]) AS w(name)
       JOIN ${CATALOG_NAMES_SQL} n ON n.flat = ${FLAT("w.name")}
       JOIN giniflow_test_catalog c ON c.id = n.test_id AND c.is_active
       JOIN lab_test_sample_types l ON l.test_id = c.id
       JOIN lab_sample_types t ON t.id = l.sample_type_id AND t.is_active`,
    [names],
  );
  const byName = new Map();
  for (const row of rows) {
    if (!byName.has(row.name)) byName.set(row.name, new Set());
    byName.get(row.name).add(row.sample_type_id);
  }
  return byName;
}

async function setLinks(client, kind, ownerId, sampleTypeIds, actorId) {
  const link = LINKS[kind];
  const wanted = [...new Set(sampleTypeIds.map(Number))].sort((a, b) => a - b);
  const { rows: owner } = await client.query(link.owner, [ownerId]);
  if (!owner[0]) throw httpError(404, link.missing);
  if (wanted.length) {
    const { rows: known } = await client.query(
      `SELECT id FROM lab_sample_types WHERE id = ANY($1::int[]) AND is_active`,
      [wanted],
    );
    if (known.length !== wanted.length) {
      throw httpError(400, "Choose sample types that are switched on");
    }
  }
  const { rows: before } = await client.query(
    `SELECT sample_type_id FROM ${link.table} WHERE ${link.key} = $1 ORDER BY 1`,
    [ownerId],
  );
  const previous = before.map((row) => row.sample_type_id);
  const result = { name: owner[0].name, sampleTypeIds: wanted, changed: false };
  if (previous.join() === wanted.join()) return result;
  await client.query(
    `DELETE FROM ${link.table} WHERE ${link.key} = $1 AND NOT (sample_type_id = ANY($2::int[]))`,
    [ownerId, wanted],
  );
  await client.query(
    `INSERT INTO ${link.table} (${link.key}, sample_type_id)
     SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING`,
    [ownerId, wanted],
  );
  await writeLabAudit(client, {
    actorId,
    entity: link.entity,
    entityId: ownerId,
    action: "set",
    before: { name: owner[0].name, sampleTypeIds: previous },
    after: { name: owner[0].name, sampleTypeIds: wanted },
  });
  return { ...result, changed: true };
}

export function setReportSampleTypes(reportId, sampleTypeIds, actorId, db = pool) {
  return inTransaction(async (client) => {
    const saved = await setLinks(client, "report", reportId, sampleTypeIds, actorId);
    return { reportId: String(reportId), sampleTypeIds: saved.sampleTypeIds };
  }, db);
}

export function setTestSampleTypes(testId, sampleTypeIds, actorId, db = pool) {
  return inTransaction(async (client) => {
    const saved = await setLinks(client, "test", testId, sampleTypeIds, actorId);
    return { testId, sampleTypeIds: saved.sampleTypeIds };
  }, db);
}

export async function catalogTestIdByName(client, testName) {
  const { rows } = await client.query(
    `SELECT c.id
       FROM ${CATALOG_NAMES_SQL} n
       JOIN giniflow_test_catalog c ON c.id = n.test_id
      WHERE c.is_active AND COALESCE(c.category, 'lab') = 'lab' AND n.flat = ${FLAT("$1")}
      ORDER BY (n.name = $1) DESC, c.id
      LIMIT 1`,
    [testName],
  );
  return rows[0]?.id ?? null;
}

export async function rememberTestSampleType(client, testName, sampleTypeId, actorId) {
  const testId = await catalogTestIdByName(client, testName);
  if (!testId) return false;
  await setLinks(client, "test", testId, [sampleTypeId], actorId);
  return true;
}
