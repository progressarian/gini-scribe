import pool from "../../../config/db.js";
import { httpError, inTransaction } from "../../billing/transaction.js";
import { writeLabAudit } from "../../labLabels/audit.js";
import { enqueue, queueFor, queueReady } from "../../jobs/index.js";
import { JOBS, QUEUES } from "../../jobs/queues.js";
import { bumpConfigVersion } from "../config.js";
import { lockRow } from "./common.js";

const IMPORT_BATCH = 100;

const shape = (row) => ({
  id: row.id,
  modelId: row.model_id,
  hostCode: row.host_code,
  machineCode: row.machine_code,
  testId: String(row.lab_test_catalog_id),
  testName: row.test_name,
  reportNames: row.report_names ?? [],
  unit: row.unit,
  valueFactor: Number(row.value_factor),
  qualitative: row.qualitative,
  loinc: row.loinc,
  notes: row.notes,
  isActive: row.is_active,
  retiredAt: row.retired_at,
  resultCount: row.result_count === undefined ? undefined : Number(row.result_count),
  createdAt: row.created_at,
});

const auditView = (row) => ({
  modelId: row.model_id,
  hostCode: row.host_code,
  machineCode: row.machine_code,
  testId: String(row.lab_test_catalog_id),
  unit: row.unit,
  valueFactor: Number(row.value_factor),
  qualitative: row.qualitative,
  loinc: row.loinc,
  notes: row.notes,
  isActive: row.is_active,
});

const SELECT = `
  SELECT t.*, c.name AS test_name,
         (SELECT count(*) FROM lab_analyzer_results r WHERE r.map_id = t.id) AS result_count,
         ARRAY(SELECT DISTINCT r.name FROM lab_report_tests rt
                 JOIN lab_test_catalog p ON p.id = rt.test_id
                 JOIN lab_report_catalog r ON r.id = rt.report_id AND COALESCE(r.is_active, TRUE)
                WHERE p.id = c.id OR p.id = c.parent_test_id
                ORDER BY r.name) AS report_names
    FROM lab_analyzer_test_map t
    JOIN lab_test_catalog c ON c.id = t.lab_test_catalog_id`;

export async function listCodes(modelId, { includeRetired = false } = {}, db = pool) {
  const { rows } = await db.query(
    `${SELECT} WHERE t.model_id = $1 AND ($2::boolean OR t.is_active)
      ORDER BY t.is_active DESC, lpad(t.host_code, 20, '0'), t.id DESC`,
    [modelId, includeRetired],
  );
  return rows.map(shape);
}

async function readCode(client, id) {
  const { rows } = await client.query(`${SELECT} WHERE t.id = $1`, [id]);
  return shape(rows[0]);
}

async function refuseTakenCode(client, modelId, hostCode, testId, exceptId = null) {
  const { rows } = await client.query(
    `SELECT c.name FROM lab_analyzer_test_map t JOIN lab_test_catalog c ON c.id = t.lab_test_catalog_id
      WHERE t.model_id = $1 AND t.host_code = $2 AND t.lab_test_catalog_id = $3 AND t.is_active
        AND t.id IS DISTINCT FROM $4`,
    [modelId, hostCode, testId, exceptId],
  );
  if (rows[0]) throw httpError(409, `Host code ${hostCode} is already mapped to ${rows[0].name}`);
}

async function refuseUnknownTest(client, testId) {
  const { rows } = await client.query(`SELECT 1 FROM lab_test_catalog WHERE id = $1`, [testId]);
  if (!rows[0]) throw httpError(400, "Pick a test from the catalogue");
}

export function queueReresolve(modelId) {
  return enqueue(QUEUES.LAB, JOBS.LAB_RESULTS_RERESOLVE, { modelId }).catch((error) =>
    console.warn(`[lab-bridge] re-resolve for model ${modelId} not queued: ${error.message}`),
  );
}

const insertCode = (client, modelId, input, actorId, replacesId = null) =>
  client.query(
    `INSERT INTO lab_analyzer_test_map
       (model_id, host_code, machine_code, lab_test_catalog_id, unit, value_factor, qualitative,
        loinc, notes, replaces_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
    [
      modelId,
      input.hostCode,
      input.machineCode ?? null,
      input.testId,
      input.unit ?? null,
      input.valueFactor ?? 1,
      input.qualitative ?? false,
      input.loinc ?? null,
      input.notes ?? null,
      replacesId,
      actorId,
    ],
  );

const retire = (client, id, actorId) =>
  client.query(
    `UPDATE lab_analyzer_test_map SET is_active = FALSE, retired_at = now(), retired_by = $2
      WHERE id = $1 RETURNING *`,
    [id, actorId],
  );

export async function createCode(modelId, input, actorId, db = pool) {
  const created = await inTransaction(async (client) => {
    await refuseUnknownTest(client, input.testId);
    await refuseTakenCode(client, modelId, input.hostCode, input.testId);
    const { rows } = await insertCode(client, modelId, input, actorId);
    await bumpConfigVersion(client, { modelId });
    await writeLabAudit(client, {
      actorId,
      entity: "analyzer_map",
      entityId: rows[0].id,
      action: "create",
      after: auditView(rows[0]),
    });
    return readCode(client, rows[0].id);
  }, db);
  await queueReresolve(modelId);
  return created;
}

export async function updateCode(id, input, actorId, db = pool) {
  const updated = await inTransaction(async (client) => {
    const current = await lockRow(client, "lab_analyzer_test_map", id, "Analyzer code");
    if (!current.is_active) throw httpError(409, "This code was retired. Add a new one instead");
    await refuseUnknownTest(client, input.testId);
    await refuseTakenCode(client, current.model_id, input.hostCode, input.testId, id);
    const { rows: used } = await client.query(
      `SELECT 1 FROM lab_analyzer_results WHERE map_id = $1 LIMIT 1`,
      [id],
    );
    let row;
    if (used[0]) {
      await retire(client, id, actorId);
      row = (await insertCode(client, current.model_id, input, actorId, id)).rows[0];
    } else {
      row = (
        await client.query(
          `UPDATE lab_analyzer_test_map
              SET host_code = $2, machine_code = $3, lab_test_catalog_id = $4, unit = $5,
                  value_factor = $6, qualitative = $7, loinc = $8, notes = $9
            WHERE id = $1 RETURNING *`,
          [
            id,
            input.hostCode,
            input.machineCode ?? null,
            input.testId,
            input.unit ?? null,
            input.valueFactor ?? 1,
            input.qualitative ?? false,
            input.loinc ?? null,
            input.notes ?? null,
          ],
        )
      ).rows[0];
    }
    await bumpConfigVersion(client, { modelId: current.model_id });
    await writeLabAudit(client, {
      actorId,
      entity: "analyzer_map",
      entityId: row.id,
      action: used[0] ? "replace" : "update",
      before: auditView(current),
      after: auditView(row),
    });
    return { code: await readCode(client, row.id), replaced: Boolean(used[0]) };
  }, db);
  await queueReresolve(updated.code.modelId);
  return updated;
}

export function retireCode(id, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockRow(client, "lab_analyzer_test_map", id, "Analyzer code");
    if (!current.is_active) throw httpError(409, "This code is already retired");
    const { rows } = await retire(client, id, actorId);
    await bumpConfigVersion(client, { modelId: current.model_id });
    await writeLabAudit(client, {
      actorId,
      entity: "analyzer_map",
      entityId: id,
      action: "retire",
      before: auditView(current),
      after: auditView(rows[0]),
    });
    return readCode(client, id);
  }, db);
}

const flatten = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

async function matchTests(client, names) {
  const wanted = [...new Set(names.filter(Boolean))];
  if (!wanted.length) return new Map();
  const { rows } = await client.query(
    `SELECT c.id, c.name, c.canonical_name,
            EXISTS (SELECT 1 FROM lab_report_tests rt
                     WHERE rt.test_id = c.id OR rt.test_id = c.parent_test_id) AS on_report
       FROM lab_test_catalog c WHERE c.is_active IS NOT FALSE`,
  );
  const index = (key) => {
    const map = new Map();
    for (const row of rows) {
      const value = key(row);
      if (!value) continue;
      map.set(value, [...(map.get(value) || []), row]);
    }
    return map;
  };
  const exact = index((row) => row.name.toLowerCase());
  const canonical = index((row) => row.canonical_name?.toLowerCase());
  const flat = index((row) => flatten(row.name));
  const result = new Map();
  for (const name of wanted) {
    const key = name.toLowerCase();
    const hits = exact.get(key) || canonical.get(key) || flat.get(flatten(name)) || [];
    const orderable = hits.filter((hit) => hit.on_report);
    result.set(name, hits.length > 1 && orderable.length === 1 ? orderable : hits);
  }
  return result;
}

const pairKey = (hostCode, testId) => `${hostCode}:${testId}`;

const sameMapping = (row, input) =>
  (row.machine_code ?? null) === (input.machineCode ?? null) &&
  (row.unit ?? null) === (input.unit ?? null) &&
  Number(row.value_factor) === Number(input.valueFactor ?? 1) &&
  row.qualitative === (input.qualitative ?? false) &&
  (row.loinc ?? null) === (input.loinc ?? null);

export async function planImport(modelId, rows, db = pool) {
  const { rows: current } = await db.query(
    `SELECT t.*, c.name AS test_name FROM lab_analyzer_test_map t
       JOIN lab_test_catalog c ON c.id = t.lab_test_catalog_id
      WHERE t.model_id = $1 AND t.is_active`,
    [modelId],
  );
  const byPair = new Map(
    current.map((row) => [pairKey(row.host_code, row.lab_test_catalog_id), row]),
  );
  const matches = await matchTests(
    db,
    rows.filter((row) => !row.testId).map((row) => row.testName),
  );
  const pinnedIds = rows.filter((row) => row.testId).map((row) => row.testId);
  const { rows: pinned } = pinnedIds.length
    ? await db.query(`SELECT id, name FROM lab_test_catalog WHERE id = ANY($1::bigint[])`, [
        pinnedIds,
      ])
    : { rows: [] };
  const byId = new Map(pinned.map((row) => [String(row.id), row]));
  const matched = rows.map((row, index) => ({
    row,
    line: index + 2,
    hits: row.testId
      ? byId.has(row.testId)
        ? [byId.get(row.testId)]
        : []
      : matches.get(row.testName) || [],
  }));
  const counts = new Map();
  for (const { row, hits } of matched) {
    if (hits.length !== 1) continue;
    const key = pairKey(row.hostCode, hits[0].id);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const inFile = new Set();
  const plan = matched.map(({ row, line, hits }) => {
    const base = { line, hostCode: row.hostCode, testName: row.testName || `#${row.testId}` };
    if (row.testId && !hits.length) {
      return {
        ...base,
        action: "unmatched",
        reason: `Test id ${row.testId} is not in the catalogue`,
      };
    }
    if (row.testId && row.testName && flatten(row.testName) !== flatten(hits[0].name)) {
      return {
        ...base,
        action: "unmatched",
        reason: `Test id ${row.testId} is "${hits[0].name}", not "${row.testName}"`,
      };
    }
    if (hits.length !== 1) {
      return {
        ...base,
        action: "unmatched",
        reason: hits.length
          ? `"${row.testName}" matches ${hits.length} catalogue tests: ${hits.map((h) => h.name).join(", ")}`
          : `"${row.testName}" is not in the test catalogue`,
      };
    }
    const key = pairKey(row.hostCode, hits[0].id);
    inFile.add(key);
    if (counts.get(key) > 1) {
      return {
        ...base,
        action: "duplicate",
        reason: `Host code ${row.hostCode} → ${hits[0].name} appears more than once in the file`,
      };
    }
    const input = { ...row, testId: String(hits[0].id) };
    const found = { ...base, testId: input.testId, catalogName: hits[0].name, input };
    const existing = byPair.get(key);
    if (!existing) return { ...found, action: "new" };
    if (sameMapping(existing, input)) return { ...found, action: "unchanged" };
    return { ...found, action: "changed", existingId: existing.id };
  });
  const notInFile = current
    .filter((row) => !inFile.has(pairKey(row.host_code, row.lab_test_catalog_id)))
    .map((row) => ({ hostCode: row.host_code, testName: row.test_name }));
  const summary = Object.fromEntries(
    ["new", "changed", "unchanged", "unmatched", "duplicate"].map((action) => [
      action,
      plan.filter((row) => row.action === action).length,
    ]),
  );
  return { summary, rows: plan, notInFile };
}

export async function applyImport(modelId, rows, actorId, { onBatch } = {}, db = pool) {
  const { rows: plan, summary } = await planImport(modelId, rows, db);
  const work = plan.filter((row) => row.action === "new" || row.action === "changed");
  let done = 0;
  for (let start = 0; start < work.length; start += IMPORT_BATCH) {
    const batch = work.slice(start, start + IMPORT_BATCH);
    await inTransaction(async (client) => {
      for (const row of batch) {
        const { rows: live } = await client.query(
          `SELECT * FROM lab_analyzer_test_map
            WHERE model_id = $1 AND host_code = $2 AND lab_test_catalog_id = $3 AND is_active
              FOR UPDATE`,
          [modelId, row.hostCode, row.input.testId],
        );
        const existing = live[0];
        if (existing && sameMapping(existing, row.input)) continue;
        if (existing) await retire(client, existing.id, actorId);
        const { rows: added } = await insertCode(
          client,
          modelId,
          { ...row.input, notes: existing?.notes ?? null },
          actorId,
          existing?.id ?? null,
        );
        await writeLabAudit(client, {
          actorId,
          entity: "analyzer_map",
          entityId: added[0].id,
          action: existing ? "import_replace" : "import_create",
          before: existing ? auditView(existing) : null,
          after: auditView(added[0]),
        });
      }
      await bumpConfigVersion(client, { modelId });
    }, db);
    done += batch.length;
    if (onBatch) await onBatch({ done, total: work.length });
  }
  if (work.length) await queueReresolve(modelId);
  return { summary, applied: done };
}

export async function exportCodes(modelId, db = pool) {
  const codes = await listCodes(modelId, {}, db);
  const cell = (value) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const header = "host_code,machine_code,test_name,unit,value_factor,qualitative,loinc,test_id";
  const lines = codes.map((code) =>
    [
      code.hostCode,
      code.machineCode,
      code.testName,
      code.unit,
      code.valueFactor,
      code.qualitative ? "yes" : "",
      code.loinc,
      code.testId,
    ]
      .map(cell)
      .join(","),
  );
  return [header, ...lines].join("\n") + "\n";
}

export async function codeCoverage(db = pool) {
  const { rows } = await db.query(
    `SELECT r.id AS report_id, r.name AS report_name, c.id AS test_id, c.name AS test_name
       FROM lab_report_catalog r
       JOIN lab_report_tests rt ON rt.report_id = r.id
       JOIN lab_test_catalog c ON c.id = rt.test_id
      WHERE r.is_active IS NOT FALSE AND c.is_active IS NOT FALSE
        AND c.input_type IS DISTINCT FROM 'formula'
        AND NOT EXISTS (
          SELECT 1 FROM lab_analyzer_test_map t
            JOIN lab_analyzer_models m ON m.id = t.model_id AND m.is_active
           WHERE t.lab_test_catalog_id = c.id AND t.is_active
             AND EXISTS (SELECT 1 FROM lab_analyzers a WHERE a.model_id = m.id AND a.is_active))
      ORDER BY r.name, rt.sequence NULLS LAST, c.name`,
  );
  return rows.map((row) => ({
    reportId: String(row.report_id),
    reportName: row.report_name,
    testId: String(row.test_id),
    testName: row.test_name,
  }));
}

export async function startImport(modelId, rows, actorId, db = pool) {
  const { rows: models } = await db.query(`SELECT 1 FROM lab_analyzer_models WHERE id = $1`, [
    modelId,
  ]);
  if (!models[0]) throw httpError(404, "Analyzer model not found");
  try {
    const job = await enqueue(QUEUES.LAB, JOBS.LAB_MAP_IMPORT, { modelId, rows, actorId });
    return { jobId: job.id, state: "waiting" };
  } catch (error) {
    console.warn(`[lab-bridge] code import running inline: ${error.message}`);
    const result = await applyImport(modelId, rows, actorId, {}, db);
    return { jobId: null, state: "completed", result };
  }
}

export async function importStatus(jobId) {
  await queueReady(2000);
  const queue = queueFor(QUEUES.LAB);
  const state = await queue.getJobState(jobId);
  const job = await queue.getJob(jobId);
  if (!job || job.name !== JOBS.LAB_MAP_IMPORT) throw httpError(404, "Import not found");
  return {
    jobId: job.id,
    state,
    progress: typeof job.progress === "object" ? job.progress : null,
    result: state === "completed" ? job.returnvalue : null,
    error:
      state === "failed" ? "The import stopped. Fix the problem and import the file again" : null,
  };
}

export async function searchCatalogTests(q, db = pool) {
  const term = String(q || "").trim();
  if (term.length < 2) return [];
  const { rows } = await db.query(
    `SELECT c.id, c.name, c.unit,
            (SELECT r.name FROM lab_report_tests rt JOIN lab_report_catalog r ON r.id = rt.report_id
              WHERE rt.test_id = c.id ORDER BY r.is_active DESC, r.id LIMIT 1) AS report_name
       FROM lab_test_catalog c
      WHERE c.is_active IS NOT FALSE
        AND (c.name ILIKE '%' || $1 || '%' OR c.canonical_name ILIKE '%' || $1 || '%')
      ORDER BY (lower(c.name) = lower($1)) DESC, length(c.name), c.name
      LIMIT 25`,
    [term.replace(/[%_\\]/g, (ch) => `\\${ch}`)],
  );
  return rows.map((row) => ({
    id: String(row.id),
    name: row.name,
    unit: row.unit,
    reportName: row.report_name,
  }));
}
