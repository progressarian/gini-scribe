import pool from "../../config/db.js";
import { MACHINE_SOURCE, ORDER_SEND_DRIVERS, orderCodesOf } from "../../../shared/labBridge.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { CATALOG_NAMES_SQL, FLAT, catalogRowsFor } from "../giniflow/labCatalog.js";
import { writeLabAudit } from "../labLabels/audit.js";

const OFFLINE_COPY_WINDOW = "2 days";

export const SENDS_ORDERS_SQL = `a.is_active AND m.is_active AND b.is_active
        AND a.mode = 'host_query' AND m.supports_host_query
        AND m.driver IN (${ORDER_SEND_DRIVERS.map((driver) => `'${driver}'`).join(", ")})
        AND b.heartbeat->'takesOrders' @> to_jsonb(a.id)`;

export async function listMachines(db = pool) {
  const { rows } = await db.query(
    `SELECT m.id, m.name, m.supports_host_query,
            EXISTS (SELECT 1 FROM lab_analyzers a JOIN lab_bridges b ON b.id = a.bridge_id
                     WHERE a.model_id = m.id AND ${SENDS_ORDERS_SQL}) AS sends_at_print
       FROM lab_analyzer_models m
      WHERE m.is_active
        AND EXISTS (SELECT 1 FROM lab_analyzers a WHERE a.model_id = m.id AND a.is_active)
      ORDER BY m.name, m.id`,
  );
  return rows.map((row) => ({
    modelId: row.id,
    name: row.name,
    takesOrders: row.supports_host_query,
    sendsAtPrint: row.sends_at_print,
  }));
}

async function rulesByName(names, db) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (w.name) w.name, r.model_ids
       FROM unnest($1::text[]) AS w(name)
       JOIN ${CATALOG_NAMES_SQL} n ON n.flat = ${FLAT("w.name")}
       JOIN giniflow_test_catalog c ON c.id = n.test_id AND c.is_active
       JOIN lab_test_machines r ON r.test_id = c.id
      ORDER BY w.name, (c.test_name = w.name) DESC, c.id`,
    [names],
  );
  return new Map(rows.map((row) => [row.name, row.model_ids]));
}

const choiceKey = (caseNo, testName) => JSON.stringify([caseNo, testName]);

async function choicesFor(caseNos, db) {
  if (!caseNos.length) return new Map();
  const { rows } = await db.query(
    `SELECT case_no, test_name, model_ids FROM lab_case_test_machines
      WHERE case_no = ANY($1::text[])`,
    [caseNos],
  );
  return new Map(rows.map((row) => [choiceKey(row.case_no, row.test_name), row.model_ids]));
}

async function codesByTest(testIds, modelIds, db) {
  const codes = new Map();
  if (!testIds.length || !modelIds.length) return codes;
  const { rows } = await db.query(
    `SELECT DISTINCT ON (t.model_id, t.lab_test_catalog_id)
            t.model_id, t.lab_test_catalog_id::text AS test_id, t.host_code, m.code AS model_code
       FROM lab_analyzer_test_map t JOIN lab_analyzer_models m ON m.id = t.model_id
      WHERE t.model_id = ANY($1::int[]) AND t.is_active
        AND t.lab_test_catalog_id = ANY($2::bigint[])
      ORDER BY t.model_id, t.lab_test_catalog_id, t.id`,
    [modelIds, testIds],
  );
  for (const row of rows) {
    if (!codes.has(row.test_id)) codes.set(row.test_id, new Map());
    codes.get(row.test_id).set(row.model_id, orderCodesOf(row.model_code, row.host_code));
  }
  return codes;
}

export async function machineRouter({ testNames, caseNos = [] }, db = pool) {
  const names = [...new Set(testNames)];
  const machines = await listMachines(db);
  const activeIds = new Set(machines.map((machine) => machine.modelId));
  const params = await catalogRowsFor(names, {}, db);
  const testIds = [...new Set([...params.values()].flat().map((param) => param.testId))];
  const codes = await codesByTest(testIds, [...activeIds], db);
  const rules = names.length ? await rulesByName(names, db) : new Map();
  const choices = await choicesFor([...new Set(caseNos)], db);

  const codeMapsOf = (name) =>
    (params.get(name) || []).map((param) => codes.get(param.testId)).filter(Boolean);

  const hasReport = (name) => params.has(name);

  const codesFor = (name, modelId) => [
    ...new Set(codeMapsOf(name).flatMap((byModel) => byModel.get(modelId) ?? [])),
  ];

  const fromCodes = (name) => {
    const maps = codeMapsOf(name);
    if (!maps.length || maps.some((byModel) => byModel.size > 1)) return null;
    return [...new Set(maps.flatMap((byModel) => [...byModel.keys()]))];
  };

  const usable = (modelIds) => {
    if (!modelIds) return null;
    const active = modelIds.filter((id) => activeIds.has(id));
    return modelIds.length && !active.length ? null : active;
  };

  const route = (name, caseNo = null) => {
    const candidates = [
      [MACHINE_SOURCE.CASE, usable(choices.get(choiceKey(caseNo, name)))],
      [MACHINE_SOURCE.ADMIN, usable(rules.get(name))],
      [MACHINE_SOURCE.CODES, fromCodes(name)],
    ];
    const [source, modelIds] = candidates.find(([, ids]) => ids) || [null, []];
    return {
      modelIds,
      source,
      withoutCode: modelIds.filter((modelId) => !codesFor(name, modelId).length),
      hasReport: hasReport(name),
    };
  };

  const ordersFor = (testNamesOnTube, caseNo, modelId) => {
    const sent = [];
    const unrouted = [];
    const hostCodes = new Set();
    for (const name of testNamesOnTube) {
      const { modelIds, source } = route(name, caseNo);
      if (!source) unrouted.push(name);
      if (!modelIds.includes(modelId)) continue;
      const own = codesFor(name, modelId);
      if (own.length) sent.push(name);
      own.forEach((code) => hostCodes.add(code));
    }
    return { tests: [...hostCodes].sort().map((code) => ({ code })), sent, unrouted };
  };

  return { machines, route, fromCodes, codesFor, hasReport, ordersFor };
}

export async function listTestMachines(db = pool) {
  const { rows } = await db.query(
    `SELECT c.id, c.test_name, r.model_ids
       FROM giniflow_test_catalog c
       LEFT JOIN lab_test_machines r ON r.test_id = c.id
      WHERE c.is_active AND COALESCE(c.category, 'lab') = 'lab'
      ORDER BY lower(c.test_name), c.id`,
  );
  const router = await machineRouter({ testNames: rows.map((row) => row.test_name) }, db);
  return {
    machines: router.machines,
    tests: rows.map((row) => ({
      testId: row.id,
      name: row.test_name,
      modelIds: row.model_ids,
      codeModelIds: router.fromCodes(row.test_name) || [],
      hasReport: router.hasReport(row.test_name),
      withoutCode: (row.model_ids || []).filter(
        (modelId) => !router.codesFor(row.test_name, modelId).length,
      ),
    })),
  };
}

export async function requireMachines(client, modelIds) {
  const known = new Set((await listMachines(client)).map((machine) => machine.modelId));
  if (modelIds.some((id) => !known.has(id))) {
    throw httpError(400, "Choose a machine that is switched on in Settings → Lab → Analyzers");
  }
}

async function saveRule(client, testId, modelIds, actorId) {
  const { rows } = await client.query(
    `SELECT c.test_name, r.model_ids
       FROM giniflow_test_catalog c LEFT JOIN lab_test_machines r ON r.test_id = c.id
      WHERE c.id = $1 AND c.is_active AND COALESCE(c.category, 'lab') = 'lab'
        FOR UPDATE OF c`,
    [testId],
  );
  if (!rows[0]) throw httpError(404, "That test is not available");
  const { test_name: name, model_ids: previous } = rows[0];
  const wanted = modelIds && [...new Set(modelIds)].sort((a, b) => a - b);
  if (JSON.stringify(previous) === JSON.stringify(wanted)) return wanted;
  if (wanted) {
    await requireMachines(client, wanted);
    await client.query(
      `INSERT INTO lab_test_machines (test_id, model_ids, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (test_id) DO UPDATE
          SET model_ids = EXCLUDED.model_ids, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [testId, wanted, actorId],
    );
  } else {
    await client.query(`DELETE FROM lab_test_machines WHERE test_id = $1`, [testId]);
  }
  await client.query(
    `UPDATE giniflow_lab_samples s SET updated_at = NOW()
      WHERE s.updated_at > NOW() - $2::interval
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(s.tests) t
                     WHERE ${FLAT("t->>'name'")} = ${FLAT("$1::text")})`,
    [name, OFFLINE_COPY_WINDOW],
  );
  await writeLabAudit(client, {
    actorId,
    entity: "test_machine",
    entityId: testId,
    action: "set",
    before: { name, modelIds: previous },
    after: { name, modelIds: wanted },
  });
  return wanted;
}

export function setTestMachines(testId, modelIds, actorId, db = pool) {
  return inTransaction(
    async (client) => ({ testId, modelIds: await saveRule(client, testId, modelIds, actorId) }),
    db,
  );
}

export async function rememberTestMachines(client, testId, modelIds, actorId) {
  if (!testId) return false;
  await saveRule(client, testId, modelIds, actorId);
  return true;
}

export async function saveCaseMachines(client, { caseNo, testName, modelIds }, actorId) {
  await requireMachines(client, modelIds);
  await client.query(
    `INSERT INTO lab_case_test_machines (case_no, test_name, model_ids, chosen_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (case_no, test_name) DO UPDATE
        SET model_ids = EXCLUDED.model_ids, chosen_by = EXCLUDED.chosen_by, chosen_at = NOW()`,
    [caseNo, testName, modelIds, actorId],
  );
  await client.query(`UPDATE giniflow_lab_samples SET updated_at = NOW() WHERE case_no = $1`, [
    caseNo,
  ]);
}
