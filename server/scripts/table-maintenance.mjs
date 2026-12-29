import "../loadEnv.js";
import pg from "pg";

const [mode, ...rest] = process.argv.slice(2);
const apply = rest.includes("--apply");
const tables = rest.filter((arg) => !arg.startsWith("--"));
const MAX_BUSY_SESSIONS = 3;
const LOCK_WAIT = "5s";
const MODES = {
  refresh: { sql: (table) => `VACUUM (ANALYZE) public.${table}`, done: "Refreshed" },
  rebuild: { sql: (table) => `VACUUM (FULL, ANALYZE) public.${table}`, done: "Rebuilt" },
};

const validTables = tables.length > 0 && tables.every((name) => /^[a-z_][a-z0-9_]*$/.test(name));
if (!MODES[mode] || !validTables || (mode === "rebuild" && tables.length !== 1)) {
  console.error(
    [
      "usage:",
      "  node scripts/table-maintenance.mjs refresh <table> [<table> ...] [--apply]",
      "  node scripts/table-maintenance.mjs rebuild <table> [--apply]",
    ].join("\n"),
  );
  process.exit(1);
}

const sessionUrl = new URL(process.env.DATABASE_URL.replace(/[?&]sslmode=[^&]*/g, ""));
if (sessionUrl.port === "6543") sessionUrl.port = "5432";
const isLocal = ["localhost", "127.0.0.1"].includes(sessionUrl.hostname);

const client = new pg.Client({
  connectionString: sessionUrl.toString(),
  ssl: isLocal ? false : { rejectUnauthorized: false },
  connectionTimeoutMillis: 30000,
});

const mb = (bytes) => `${Math.round(Number(bytes) / 1048576)} MB`;

async function measure(table) {
  const { rows } = await client.query(
    `SELECT pg_relation_size(c.oid) AS heap,
            pg_indexes_size(c.oid) AS indexes,
            COALESCE(pg_total_relation_size(NULLIF(c.reltoastrelid, 0)), 0) AS toast,
            pg_total_relation_size(c.oid) AS total,
            (SELECT COALESCE(SUM(s.avg_width), 0) FROM pg_stats s
              WHERE s.schemaname = 'public' AND s.tablename = c.relname) AS row_bytes,
            (SELECT GREATEST(t.last_vacuum, t.last_autovacuum) FROM pg_stat_user_tables t
              WHERE t.relid = c.oid) AS cleaned_at
       FROM pg_class c
      WHERE c.oid = to_regclass($1) AND c.relkind = 'r'`,
    [`public.${table}`],
  );
  if (!rows[0]) throw new Error(`Table public.${table} was not found`);
  const { rows: counted } = await client.query(`SELECT COUNT(*)::bigint AS n FROM public.${table}`);
  return { ...rows[0], live: Number(counted[0].n) };
}

async function busySessions() {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid()
        AND backend_type = 'client backend' AND state <> 'idle'`,
  );
  return rows[0].n;
}

const report = (label, table, m) =>
  console.log(
    `${label} ${table}: ${m.live} rows, data ${mb(m.heap)}, indexes ${mb(m.indexes)}, large values ${mb(m.toast)}, total ${mb(m.total)}, last cleaned ${m.cleaned_at ? new Date(m.cleaned_at).toISOString() : "never"}`,
  );

await client.connect();
try {
  await client.query("SET statement_timeout = 0");
  const before = new Map();
  for (const table of tables) {
    const m = await measure(table);
    before.set(table, m);
    report("Before", table, m);
    const needed = m.live * (Number(m.row_bytes) + 28);
    console.log(
      `  rows need about ${mb(needed)} of data space; ${mb(Math.max(Number(m.heap) - needed, 0))} is empty space`,
    );
  }
  const busy = await busySessions();
  console.log(`Sessions working right now: ${busy}`);

  if (!apply) {
    console.log("Dry run only. Nothing was changed. Add --apply to run it.");
  } else if (busy > MAX_BUSY_SESSIONS) {
    console.log(
      "The database is in use. Nothing was changed. Run this when the hospital is closed.",
    );
    process.exitCode = 1;
  } else {
    if (mode === "rebuild") await client.query(`SET lock_timeout = '${LOCK_WAIT}'`);
    for (const table of tables) {
      const started = Date.now();
      await client.query(MODES[mode].sql(table));
      console.log(`${MODES[mode].done} ${table} in ${Math.round((Date.now() - started) / 1000)}s`);
      const after = await measure(table);
      report("After", table, after);
      if (after.live < before.get(table).live) {
        throw new Error(
          `${table} has fewer rows than before; check for deletes by the application`,
        );
      }
    }
  }
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.query("RESET lock_timeout").catch(() => {});
  await client.query("RESET statement_timeout").catch(() => {});
  await client.end();
}
