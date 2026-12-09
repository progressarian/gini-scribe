import pool from "../../config/db.js";
import { inTransaction } from "../billing/transaction.js";
import { catalogTestsByIds } from "../giniflow/labCatalog.js";

const MAX_ATTEMPTS = 5;
const SWEEP_AFTER = "2 minutes";
const BATCH = 100;

export function rangeFlag(value, range) {
  if (value === null || !range) return { flag: null, critical: false };
  const { minValue, maxValue, minCritical, maxCritical } = range;
  if (minCritical !== null && value < minCritical) return { flag: "LL", critical: true };
  if (maxCritical !== null && value > maxCritical) return { flag: "HH", critical: true };
  if (minValue !== null && value < minValue) return { flag: "L", critical: false };
  if (maxValue !== null && value > maxValue) return { flag: "H", critical: false };
  if (minValue === null && maxValue === null) return { flag: null, critical: false };
  return { flag: "N", critical: false };
}

const rangeText = (range) => {
  if (!range) return null;
  if (range.textRange) return range.textRange;
  if (range.minValue !== null && range.maxValue !== null)
    return `${range.minValue}–${range.maxValue}`;
  if (range.minValue !== null) return `≥ ${range.minValue}`;
  if (range.maxValue !== null) return `≤ ${range.maxValue}`;
  return null;
};

const measuredAt = (sample, result) =>
  result.completedAt || result.startedAt || sample.reportedAt || null;

async function loadIntake(client, intakeId) {
  const { rows } = await client.query(
    `SELECT i.id, i.status, i.payload, i.analyzer_id, a.model_id
       FROM lab_bridge_intake i JOIN lab_analyzers a ON a.id = i.analyzer_id
      WHERE i.id = $1 FOR UPDATE OF i`,
    [intakeId],
  );
  return rows[0];
}

async function mappingsFor(client, modelId, codes) {
  const { rows } = await client.query(
    `SELECT id, host_code, lab_test_catalog_id, value_factor, unit
       FROM lab_analyzer_test_map
      WHERE model_id = $1 AND is_active AND host_code = ANY($2::text[])`,
    [modelId, codes],
  );
  return new Map(rows.map((row) => [row.host_code, row]));
}

async function sampleFor(client, accession) {
  const { rows } = await client.query(
    `SELECT s.id, s.lab_order_id, s.source, s.case_no, s.patient_id, p.sex,
            COALESCE(p.age, date_part('year', age(p.dob))::int) AS age
       FROM giniflow_lab_samples s LEFT JOIN patients p ON p.id = s.patient_id
      WHERE s.accession_no = $1`,
    [accession],
  );
  return rows[0] || null;
}

const scaled = (result, map) => {
  if (result.numeric === null || result.numeric === undefined) return null;
  return Number(result.numeric) * Number(map?.value_factor ?? 1);
};

async function insertQc(client, intake, sample, maps) {
  let index = 0;
  for (const result of sample.results) {
    const map = maps.get(result.code);
    await client.query(
      `INSERT INTO lab_analyzer_qc_results
         (intake_id, result_index, analyzer_id, control_name, host_code, map_id, lab_test_catalog_id,
          value_text, value_numeric, comparator, unit, instrument_flag, alarms, measured_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
               CASE WHEN $9::numeric IS NULL THEN NULL ELSE $9::numeric * $10::numeric END,
               $11, $12, $13, $14, $15)
       ON CONFLICT (intake_id, result_index) DO NOTHING`,
      [
        intake.id,
        index,
        intake.analyzer_id,
        sample.sampleId,
        result.code,
        map?.id ?? null,
        map?.lab_test_catalog_id ?? null,
        result.value ?? null,
        result.numeric === null || result.numeric === undefined ? null : result.value,
        map?.value_factor ?? 1,
        result.comparator ?? null,
        map?.unit || result.unit || null,
        result.flag || null,
        result.alarms ?? [],
        measuredAt(sample, result),
      ],
    );
    index += 1;
  }
  return { qc: sample.results.length };
}

async function insertPatientResults(client, intake, sample, maps) {
  const tube = await sampleFor(client, sample.sampleId);
  const testIds = [...new Set([...maps.values()].map((m) => String(m.lab_test_catalog_id)))];
  const ranges = new Map(
    tube
      ? (await catalogTestsByIds(testIds, { sex: tube.sex, ageYears: tube.age }, client)).map(
          (test) => [test.id, test.range],
        )
      : [],
  );
  const { rows: existing } = await client.query(
    `SELECT result_index FROM lab_analyzer_results WHERE intake_id = $1`,
    [intake.id],
  );
  const done = new Set(existing.map((row) => row.result_index));
  let pending = 0;
  let unmatched = 0;
  let index = -1;
  for (const result of sample.results) {
    index += 1;
    if (done.has(index)) continue;
    const map = tube ? maps.get(result.code) : null;
    const reason = !tube
      ? `No tube with barcode ${sample.sampleId}`
      : !map
        ? `No active mapping for host code ${result.code}`
        : null;
    const value = map ? scaled(result, map) : null;
    const range = map ? ranges.get(String(map.lab_test_catalog_id)) : null;
    const { flag, critical } = rangeFlag(result.comparator ? null : value, range);
    if (!reason) {
      await client.query(
        `UPDATE lab_analyzer_results SET status = 'superseded', updated_at = now()
          WHERE accession_no = $1 AND lab_test_catalog_id = $2 AND status = 'pending'
            AND intake_id <> $3`,
        [sample.sampleId, map.lab_test_catalog_id, intake.id],
      );
    }
    const { rowCount } = await client.query(
      `INSERT INTO lab_analyzer_results
         (intake_id, result_index, analyzer_id, accession_no, sample_id, lab_order_id, lab_case_no,
          patient_id, host_code, map_id, lab_test_catalog_id, value_text, value_numeric, comparator,
          qualitative, unit, instrument_flag, range_flag, ref_range, is_critical, alarms, is_rerun,
          status, unmatched_reason, measured_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
               CASE WHEN $12::numeric IS NULL OR $13::numeric = 1 THEN $14
                    ELSE ($12::numeric * $13::numeric)::text END,
               CASE WHEN $12::numeric IS NULL THEN NULL ELSE $12::numeric * $13::numeric END,
               $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)
       ON CONFLICT (intake_id, result_index) DO NOTHING`,
      [
        intake.id,
        index,
        intake.analyzer_id,
        sample.sampleId,
        tube?.id ?? null,
        tube?.lab_order_id ?? null,
        tube?.source === "healthray_case" ? tube.case_no : null,
        tube?.patient_id ?? null,
        result.code,
        map?.id ?? null,
        map?.lab_test_catalog_id ?? null,
        result.numeric === null || result.numeric === undefined ? null : result.value,
        map?.value_factor ?? 1,
        result.value ?? null,
        result.comparator ?? null,
        result.qualitative ?? null,
        map?.unit || result.unit || null,
        result.flag || null,
        flag,
        rangeText(range),
        critical,
        result.alarms ?? [],
        Boolean(result.rerun),
        reason ? "unmatched" : "pending",
        reason,
        measuredAt(sample, result),
      ],
    );
    if (rowCount) {
      if (reason) unmatched += 1;
      else pending += 1;
    }
  }
  if (pending && tube?.lab_order_id) {
    await client.query(
      `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, meta)
       VALUES ($1, 'analyzer', 'analyzer_result', $2)`,
      [
        tube.lab_order_id,
        { analyzerId: intake.analyzer_id, accession: sample.sampleId, results: pending },
      ],
    );
  }
  return { pending, unmatched };
}

export function processIntake(intakeId, db = pool) {
  return inTransaction(async (client) => {
    const intake = await loadIntake(client, intakeId);
    if (!intake || intake.status === "processed") return { skipped: true };
    const sample = intake.payload.sample;
    const maps = await mappingsFor(
      client,
      intake.model_id,
      sample.results.map((r) => r.code),
    );
    const outcome = sample.qc
      ? await insertQc(client, intake, sample, maps)
      : await insertPatientResults(client, intake, sample, maps);
    await client.query(
      `UPDATE lab_bridge_intake
          SET status = 'processed', processed_at = now(), attempts = attempts + 1, error = NULL
        WHERE id = $1`,
      [intake.id],
    );
    return outcome;
  }, db);
}

export async function recordFailure(intakeId, error, db = pool) {
  await db.query(
    `UPDATE lab_bridge_intake
        SET attempts = attempts + 1, error = left($2, 500),
            status = CASE WHEN attempts + 1 >= $3 THEN 'failed' ELSE status END
      WHERE id = $1 AND status <> 'processed'`,
    [intakeId, error.message, MAX_ATTEMPTS],
  );
}

export async function sweepIntake(db = pool) {
  const { rows } = await db.query(
    `SELECT id FROM lab_bridge_intake
      WHERE status = 'received' AND received_at < now() - $1::interval
      ORDER BY received_at LIMIT ${BATCH}`,
    [SWEEP_AFTER],
  );
  let processed = 0;
  for (const { id } of rows) {
    try {
      await processIntake(id, db);
      processed += 1;
    } catch (error) {
      await recordFailure(id, error, db);
    }
  }
  return { found: rows.length, processed };
}

export async function reresolveUnmatched({ modelId = null } = {}, db = pool) {
  const { rows } = await db.query(
    `SELECT DISTINCT r.intake_id
       FROM lab_analyzer_results r JOIN lab_analyzers a ON a.id = r.analyzer_id
      WHERE r.status = 'unmatched' AND ($1::int IS NULL OR a.model_id = $1::int)
      ORDER BY r.intake_id LIMIT ${BATCH}`,
    [modelId],
  );
  let resolved = 0;
  for (const { intake_id: intakeId } of rows) {
    const result = await inTransaction(async (client) => {
      await client.query(
        `DELETE FROM lab_analyzer_results WHERE intake_id = $1 AND status = 'unmatched'`,
        [intakeId],
      );
      await client.query(`UPDATE lab_bridge_intake SET status = 'received' WHERE id = $1`, [
        intakeId,
      ]);
      return processIntake(intakeId, client);
    }, db);
    resolved += result.pending ?? 0;
  }
  return { intakes: rows.length, resolved };
}
