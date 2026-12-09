import "../loadEnv.js";
import pool from "../config/db.js";
import { getRxParameterDefaults, mergeRxParameterRows } from "../services/rxParameterTable.js";

const APPLY = process.argv.includes("--apply");
const BATCH = 100;

function reorderRows(rows, defaults) {
  const defaultKeys = defaults.map((p) => p.key);
  const isDefault = (key) => defaultKeys.includes(key);
  const removed = rows.filter((r) => r.removed);
  const removedKeys = new Set(removed.map((r) => r.key));
  const kept = rows
    .filter((r) => !r.removed)
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  const byKey = new Map(kept.map((r) => [r.key, r]));
  const extrasAfter = new Map();
  let previous = null;
  for (const r of kept) {
    if (isDefault(r.key)) {
      previous = r.key;
      continue;
    }
    extrasAfter.set(previous, [...(extrasAfter.get(previous) || []), r]);
  }
  const ordered = [...(extrasAfter.get(null) || [])];
  for (const key of defaultKeys) {
    if (removedKeys.has(key)) continue;
    ordered.push(byKey.get(key) || { key });
    ordered.push(...(extrasAfter.get(key) || []));
  }
  return [...ordered.map((r, order) => ({ ...r, order })), ...removed];
}

async function main() {
  const defaults = await getRxParameterDefaults();
  const { rows } = await pool.query(
    `SELECT patient_id, visit_date::text AS visit_date, rows FROM rx_parameter_overrides
      ORDER BY patient_id, visit_date`,
  );
  const changes = rows
    .map((r) => ({ ...r, next: reorderRows(r.rows || [], defaults) }))
    .filter((r) => JSON.stringify(r.next) !== JSON.stringify(r.rows));
  console.log(`${rows.length} saved tables, ${changes.length} need reordering`);
  console.log(APPLY ? "Applying" : "Dry run");
  const sample = changes.find((r) => r.rows.some((x) => x.custom)) || changes[0];
  if (sample) {
    const labels = (list) =>
      mergeRxParameterRows(defaults, list)
        .filter((p) => !p.removed)
        .map((p) => p.label)
        .join(" | ");
    console.log(`sample patient ${sample.patient_id} ${sample.visit_date}`);
    console.log(`  before: ${labels(sample.rows)}`);
    console.log(`  after:  ${labels(sample.next)}`);
  }
  for (let i = 0; i < changes.length; i += BATCH) {
    const batch = changes.slice(i, i + BATCH);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rowCount } = await client.query(
        `UPDATE rx_parameter_overrides o SET rows = x.rows
           FROM jsonb_to_recordset($1::jsonb) AS x(patient_id int, visit_date date, rows jsonb)
          WHERE o.patient_id = x.patient_id AND o.visit_date = x.visit_date`,
        [
          JSON.stringify(
            batch.map((r) => ({
              patient_id: r.patient_id,
              visit_date: r.visit_date,
              rows: r.next,
            })),
          ),
        ],
      );
      await client.query(APPLY ? "COMMIT" : "ROLLBACK");
      console.log(`batch ${i / BATCH + 1}: ${rowCount} ${APPLY ? "updated" : "would update"}`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }
}

main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
