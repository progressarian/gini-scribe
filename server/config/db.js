import pg from "pg";
import { parse as parseArrayLiteral } from "postgres-array";
import { countStatements } from "../services/requestTiming.js";

// Return DATE columns as plain strings ("2024-03-15") instead of JS Date objects
// This prevents timezone-related off-by-one day issues on the frontend
pg.types.setTypeParser(1082, (val) => val); // 1082 = DATE type OID

const dbUrl = process.env.DATABASE_URL || "";
const isInternal = dbUrl.includes(".railway.internal");
const isLocal = dbUrl.includes("localhost") || dbUrl.includes("127.0.0.1");
const needsSsl = !!dbUrl && !isInternal && !isLocal;

const cleanDbUrl = dbUrl.replace(/[?&]sslmode=[^&]*/g, "");

const namesDatabase = (url) => {
  try {
    return new URL(url).pathname.replace(/^\//, "") !== "";
  } catch {
    return true;
  }
};
if (cleanDbUrl && !namesDatabase(cleanDbUrl)) {
  throw new Error(
    "DATABASE_URL has no database name. Add it after the port, for example :6543/postgres",
  );
}
const finalDbUrl = cleanDbUrl || undefined;

const pool = new pg.Pool({
  connectionString: finalDbUrl,
  ssl: needsSsl ? { rejectUnauthorized: false } : false,
  connectionTimeoutMillis: 20000,
  idleTimeoutMillis: 20000, // close idle connections before Railway's 30s server timeout
  // Never let a single query hang forever: a stuck query (e.g. blocked on a row
  // lock held by a hung cron job) with no timeout silently freezes the sync
  // loops. statement_timeout kills it server-side; query_timeout is the
  // client-side backstop. 60s is far above any legitimate sync query.
  statement_timeout: 60000,
  query_timeout: 60000,
  idle_in_transaction_session_timeout: 120000,
  max: 15,
  allowExitOnIdle: true,
  keepAlive: true, // send TCP keepalives — prevents Railway from closing idle connections
  keepAliveInitialDelayMillis: 10000,
});

// Dedicated low-priority pool for background cron/sync jobs.
// Kept small so background sync can never starve user-facing requests on the main pool.
const cronPool = new pg.Pool({
  connectionString: finalDbUrl,
  ssl: needsSsl ? { rejectUnauthorized: false } : false,
  connectionTimeoutMillis: 20000,
  idleTimeoutMillis: 20000,
  statement_timeout: 60000, // see pool above — no background query may hang forever
  query_timeout: 60000,
  idle_in_transaction_session_timeout: 120000,
  max: 4,
  allowExitOnIdle: true,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

// Log unexpected pool errors (prevents unhandled rejection crashes)
pool.on("error", (err) => {
  console.error("Unexpected DB pool error:", err.message);
});
cronPool.on("error", (err) => {
  console.error("Unexpected cron DB pool error:", err.message);
});

// Pool-level handlers only fire for idle clients. When a checked-out client's
// underlying socket dies (Supabase pooler drop, network blip), pg emits 'error'
// on the Client itself — unhandled, that crashes the process. Attach a logger
// to every client on checkout so the error is logged and the in-flight query
// rejects normally.
function attachClientErrorHandler(p, label) {
  p.on("connect", (client) => {
    client.on("error", (err) => {
      console.error(`${label} client error:`, err.message);
    });
  });
}
attachClientErrorHandler(pool, "DB");
attachClientErrorHandler(cronPool, "cron DB");

const POISON_CODES = new Set(["25P02", "57014"]);
const isPoison = (err) =>
  !!err && (err.message === "Query read timeout" || POISON_CODES.has(err.code));

function destroyPoisonedClients(p) {
  p.on("connect", (client) => {
    const query = client.query.bind(client);
    client.query = (...args) => {
      const last = args[args.length - 1];
      if (typeof last === "function") {
        args[args.length - 1] = (err, res) => {
          if (isPoison(err)) client.poisoned = true;
          last(err, res);
        };
        return query(...args);
      }
      const result = query(...args);
      if (result && typeof result.catch === "function") {
        result.catch((err) => {
          if (isPoison(err)) client.poisoned = true;
        });
      }
      return result;
    };
  });
  p.on("acquire", (client) => {
    const release = client.release;
    client.release = (err) => release.call(client, err || client.poisoned || undefined);
  });
}
destroyPoisonedClients(pool);
destroyPoisonedClients(cronPool);

// Wrap pool.query with transient-error retry. Only retries on connection-level
// failures (Supabase pooler drop, ECONNRESET, admin shutdown). Query errors
// like syntax or constraint violations pass through immediately so callers
// still see real bugs. Skipped for client-checkout (pool.connect) callers
// because they manage transactions and retrying mid-tx is unsafe.
const TRANSIENT_CODES = new Set([
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "08000", // connection_exception
  "08003", // connection_does_not_exist
  "08006", // connection_failure
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08004", // sqlserver_rejected_establishment_of_sqlconnection
]);
const TRANSIENT_MESSAGES = [
  "Connection terminated",
  "Client has encountered a connection error",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "read ECONNRESET",
  "server closed the connection unexpectedly",
  "DbHandler exited", // Supabase pooler killed the backend handler mid-query
  "EDBHANDLEREXITED",
];
// Node socket errno codes that should be treated as transient. pg surfaces
// these as `err.code` (not a SQLSTATE), so they bypass TRANSIENT_CODES.
const TRANSIENT_ERRNOS = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
]);
function isTransient(err) {
  if (!err) return false;
  if (err.code && TRANSIENT_CODES.has(err.code)) return true;
  if (err.code && TRANSIENT_ERRNOS.has(err.code)) return true;
  const msg = err.message || "";
  return TRANSIENT_MESSAGES.some((m) => msg.includes(m));
}
// Postgres ENUM ARRAYS come back as the raw literal string, not a JS array.
//
// node-postgres only ships parsers for the built-in type OIDs. `when_to_take` is
// `when_to_take_pill[]` — an array of a user-defined enum — so its OID is not in
// that table and the driver hands back the text Postgres sent:
//
//   '{"After dinner"}'   instead of   ["After dinner"]
//
// Every consumer then guesses. `Array.isArray(m.when_to_take) ? join : raw`
// printed `{"After dinner"}` on the pharmacy medicine card, and
// `normalizeWhenToTake` — which splits on commas — matched none of its vocabulary
// against `{"after dinner"}` and returned null, dropping the value silently.
// Both were reading the same unparsed string and failing differently.
//
// Registered by OID looked up from the catalogue rather than hard-coded: a
// user-defined type's OID differs between databases, so a literal here would be
// right on production and wrong everywhere else.
let enumArrayTypesReady = Promise.resolve(0);

function registerEnumArrayParsers(p) {
  // The RAW query, before wrapQueryWithRetry replaces it — the wrapper awaits
  // this promise, so going through it would deadlock on the first call.
  const rawQuery = p.query.bind(p);
  enumArrayTypesReady = rawQuery(
    `SELECT DISTINCT t.typarray::int AS oid
       FROM pg_type t
       JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE t.typarray <> 0`,
  )
    .then(({ rows }) => {
      for (const { oid } of rows) {
        pg.types.setTypeParser(oid, (v) => (v == null ? v : parseArrayLiteral(v)));
      }
      return rows.length;
    })
    .catch((err) => {
      // Never block the app on this. Without it the old behaviour returns — a
      // raw literal — which is what shipped for a year.
      console.warn("enum array type parsers not registered:", err.message);
      return 0;
    });
}

function wrapQueryWithRetry(p, label, { maxAttempts = 3, baseDelayMs = 150 } = {}) {
  const original = p.query.bind(p);
  p.query = async (...args) => {
    await enumArrayTypesReady;
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await original(...args);
      } catch (err) {
        lastErr = err;
        if (attempt === maxAttempts || !isTransient(err)) throw err;
        const delay = baseDelayMs * Math.pow(2, attempt - 1);
        console.warn(
          `${label} transient error (attempt ${attempt}/${maxAttempts}): ${err.message} — retrying in ${delay}ms`,
        );
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    throw lastErr;
  };
}
registerEnumArrayParsers(pool);
wrapQueryWithRetry(pool, "DB");
wrapQueryWithRetry(cronPool, "cron DB");
countStatements(pool);

console.log("DB:", !!dbUrl, "internal:", isInternal, "ssl:", needsSsl);

export default pool;
export { dbUrl, needsSsl, cronPool, enumArrayTypesReady };
