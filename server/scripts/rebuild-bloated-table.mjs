import "../loadEnv.js";
import pg from "pg";

const [table, ...flags] = process.argv.slice(2);
const apply = flags.includes("--apply");
const MAX_BUSY_SESSIONS = 3;
const LOCK_WAIT = "5s";

if (!/^[a-z_][a-z0-9_]*$/.test(table || "")) {
  console.error("usage: node scripts/rebuild-bloated-table.mjs <table> [--apply]");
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

async function measure() {
  const { rows } = await client.query(
    `SELECT pg_relation_size(c.oid) AS heap,
            pg_indexes_size(c.oid) AS indexes,
            COALESCE(pg_total_relation_size(NULLIF(c.reltoastrelid, 0)), 0) AS toast,
            pg_total_relation_size(c.oid) AS total,
            (SELECT COALESCE(SUM(s.avg_width), 0) FROM pg_stats s
              WHERE s.schemaname = 'public' AND s.tablename = c.relname) AS row_bytes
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

const report = (label, m) =>
  console.log(
    `${label}: ${m.live} rows, data ${mb(m.heap)}, indexes ${mb(m.indexes)}, large values ${mb(m.toast)}, total ${mb(m.total)}`,
  );

await client.connect();
try {
  await client.query("SET statement_timeout = 0");
  const before = await measure();
  report("Before", before);
  const needed = before.live * (Number(before.row_bytes) + 28);
  console.log(
    `The rows need about ${mb(needed)} of data space; ${mb(Math.max(Number(before.heap) - needed, 0))} is empty space.`,
  );
  const busy = await busySessions();
  console.log(`Sessions working right now: ${busy}`);

  if (!apply) {
    console.log("Dry run only. Nothing was changed. Add --apply to rebuild the table.");
  } else if (busy > MAX_BUSY_SESSIONS) {
    console.log(
      "The database is in use. Nothing was changed. Run this when the hospital is closed.",
    );
    process.exitCode = 1;
  } else {
    await client.query(`SET lock_timeout = '${LOCK_WAIT}'`);
    const started = Date.now();
    await client.query(`VACUUM (FULL, ANALYZE) public.${table}`);
    console.log(`Rebuilt in ${Math.round((Date.now() - started) / 1000)}s`);
    report("After", await measure());
  }
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
