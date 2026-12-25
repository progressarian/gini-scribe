import "../loadEnv.js";
import fs from "fs";
import pool from "../config/db.js";

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const at = args.indexOf(flag);
  return at === -1 ? null : args[at + 1];
};
const savePath = valueOf("--save");
const sincePath = valueOf("--since");
const TOP = Number(valueOf("--top")) || 25;
const QUERY_CHARS = Number(valueOf("--chars")) || 260;

const TABLES = [
  "patients",
  "appointments",
  "medications",
  "giniflow_visit_events",
  "giniflow_lab_orders",
  "giniflow_lab_order_events",
  "consultations",
];

async function readOnly(sql, params = []) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '15s'");
    const { rows } = await client.query(sql, params);
    return rows;
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
}

const CHECKS = {
  "Patient functions": () =>
    readOnly(
      `SELECT p.oid::regprocedure::text AS fn, p.prosecdef AS definer,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS signed_in,
              p.prosrc LIKE '%app_assert_patient(p_patient_id)%' AS checks_patient
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prokind = 'f'
          AND (p.proname LIKE 'app\\_%' OR p.proname LIKE 'gini\\_%')
        ORDER BY 1`,
    ),
  "Other elevated functions open to app users": () =>
    readOnly(
      `SELECT p.oid::regprocedure::text AS fn,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prosecdef AND p.prokind = 'f'
          AND p.proname NOT LIKE 'app\\_%' AND p.proname NOT LIKE 'gini\\_%'
          AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
        ORDER BY 1`,
    ),
  "Claim helper": () =>
    readOnly(
      `SELECT p.proname, p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('app_assert_patient', 'app_patient_ids')`,
    ),
  "Old cash-out rule": () =>
    readOnly(
      `SELECT conname, pg_get_constraintdef(oid) AS rule FROM pg_constraint
        WHERE conname = 'payments_cash_out_shift_check'`,
    ),
  "Table sizes": () =>
    readOnly(
      `SELECT relname, n_live_tup AS live_rows, seq_scan, idx_scan,
              pg_size_pretty(pg_total_relation_size(relid)) AS total
         FROM pg_stat_user_tables WHERE schemaname = 'public' AND relname = ANY($1) ORDER BY 1`,
      [TABLES],
    ),
  Indexes: () =>
    readOnly(
      `SELECT c.relname AS table, i.relname AS index, x.indisvalid AS valid,
              pg_get_indexdef(x.indexrelid) AS definition
         FROM pg_index x
         JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_class c ON c.oid = x.indrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY($1) ORDER BY 1, 2`,
      [TABLES],
    ),
  "Database load": () =>
    readOnly(
      `SELECT state, count(*)::int AS sessions,
              max(EXTRACT(epoch FROM now() - query_start))::int AS longest_s
         FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1 ORDER BY 2 DESC`,
    ),
};

const statements = () =>
  readOnly(
    `SELECT s.queryid::text AS id, sum(s.calls)::float8 AS calls,
            sum(s.total_exec_time)::float8 AS ms, sum(s.rows)::float8 AS rows,
            sum(s.shared_blks_read)::float8 AS disk, sum(s.shared_blks_hit)::float8 AS cache,
            max(regexp_replace(s.query, '\\s+', ' ', 'g')) AS query
       FROM pg_stat_statements s
       JOIN pg_database d ON d.oid = s.dbid AND d.datname = current_database()
      GROUP BY 1`,
  );

const mb = (blocks) => Math.round((blocks * 8) / 1024);

function rank(rows, key) {
  const total = rows.reduce((sum, row) => sum + row[key], 0) || 1;
  return [...rows]
    .sort((a, b) => b[key] - a[key])
    .slice(0, TOP)
    .map((row) => ({
      id: row.id,
      share: `${Math.round((row[key] * 100) / total)}%`,
      calls: row.calls,
      avg_ms: Math.round(row.ms / row.calls),
      disk_mb: mb(row.disk),
      touched_mb_per_call: Number((mb(row.disk + row.cache) / row.calls).toFixed(1)),
      rows: row.rows,
      query: row.query.slice(0, QUERY_CHARS),
    }));
}

function changeSince(rows, earlier) {
  const before = new Map(earlier.map((row) => [row.id, row]));
  return rows
    .map((row) => {
      const old = before.get(row.id);
      if (!old || old.calls > row.calls) return row;
      return {
        ...row,
        calls: row.calls - old.calls,
        ms: row.ms - old.ms,
        rows: row.rows - old.rows,
        disk: row.disk - old.disk,
        cache: row.cache - old.cache,
      };
    })
    .filter((row) => row.calls > 0);
}

const print = (title, rows) => {
  console.log(`\n== ${title} ==`);
  if (!rows.length) console.log("(none)");
  for (const row of rows) console.log(JSON.stringify(row));
};

async function attempt(title, run) {
  try {
    print(title, await run());
  } catch (error) {
    console.log(`\n== ${title} ==\nFAILED: ${error.message}`);
    process.exitCode = 1;
  }
}

if (!args.includes("--queries-only")) {
  for (const [title, run] of Object.entries(CHECKS)) await attempt(title, run);
}

await attempt("Statistics", async () => {
  const rows = await statements();
  if (savePath) {
    fs.writeFileSync(savePath, JSON.stringify({ at: new Date().toISOString(), rows }), {
      mode: 0o600,
    });
  }
  let measured = rows;
  if (sincePath) {
    const earlier = JSON.parse(fs.readFileSync(sincePath, "utf8"));
    console.log(`\nChange since ${earlier.at}`);
    measured = changeSince(rows, earlier.rows);
  }
  print("Slowest by total time", rank(measured, "ms"));
  print("Heaviest disk readers", rank(measured, "disk"));
  return [{ statements: rows.length, saved: savePath }];
});

await pool.end();
