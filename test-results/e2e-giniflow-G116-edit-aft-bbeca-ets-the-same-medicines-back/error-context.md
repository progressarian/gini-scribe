# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: e2e/giniflow/G116-edit-after-finalize.spec.js >> G116 a finalized consultation can be edited the same day >> 1. another consultant cannot open it; the one who finalized gets the same medicines back
- Location: e2e/giniflow/G116-edit-after-finalize.spec.js:84:3

# Error details

```
Error: SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string
```

# Test source

```ts
  102 | }
  103 | destroyPoisonedClients(pool);
  104 | destroyPoisonedClients(cronPool);
  105 | 
  106 | // Wrap pool.query with transient-error retry. Only retries on connection-level
  107 | // failures (Supabase pooler drop, ECONNRESET, admin shutdown). Query errors
  108 | // like syntax or constraint violations pass through immediately so callers
  109 | // still see real bugs. Skipped for client-checkout (pool.connect) callers
  110 | // because they manage transactions and retrying mid-tx is unsafe.
  111 | const TRANSIENT_CODES = new Set([
  112 |   "57P01", // admin_shutdown
  113 |   "57P02", // crash_shutdown
  114 |   "57P03", // cannot_connect_now
  115 |   "08000", // connection_exception
  116 |   "08003", // connection_does_not_exist
  117 |   "08006", // connection_failure
  118 |   "08001", // sqlclient_unable_to_establish_sqlconnection
  119 |   "08004", // sqlserver_rejected_establishment_of_sqlconnection
  120 | ]);
  121 | const TRANSIENT_MESSAGES = [
  122 |   "Connection terminated",
  123 |   "Client has encountered a connection error",
  124 |   "ECONNRESET",
  125 |   "ECONNREFUSED",
  126 |   "ETIMEDOUT",
  127 |   "EPIPE",
  128 |   "EAI_AGAIN",
  129 |   "read ECONNRESET",
  130 |   "server closed the connection unexpectedly",
  131 |   "DbHandler exited", // Supabase pooler killed the backend handler mid-query
  132 |   "EDBHANDLEREXITED",
  133 | ];
  134 | // Node socket errno codes that should be treated as transient. pg surfaces
  135 | // these as `err.code` (not a SQLSTATE), so they bypass TRANSIENT_CODES.
  136 | const TRANSIENT_ERRNOS = new Set([
  137 |   "ECONNREFUSED",
  138 |   "ECONNRESET",
  139 |   "ETIMEDOUT",
  140 |   "EPIPE",
  141 |   "EAI_AGAIN",
  142 |   "ENETUNREACH",
  143 |   "EHOSTUNREACH",
  144 | ]);
  145 | function isTransient(err) {
  146 |   if (!err) return false;
  147 |   if (err.code && TRANSIENT_CODES.has(err.code)) return true;
  148 |   if (err.code && TRANSIENT_ERRNOS.has(err.code)) return true;
  149 |   const msg = err.message || "";
  150 |   return TRANSIENT_MESSAGES.some((m) => msg.includes(m));
  151 | }
  152 | // Postgres ENUM ARRAYS come back as the raw literal string, not a JS array.
  153 | //
  154 | // node-postgres only ships parsers for the built-in type OIDs. `when_to_take` is
  155 | // `when_to_take_pill[]` — an array of a user-defined enum — so its OID is not in
  156 | // that table and the driver hands back the text Postgres sent:
  157 | //
  158 | //   '{"After dinner"}'   instead of   ["After dinner"]
  159 | //
  160 | // Every consumer then guesses. `Array.isArray(m.when_to_take) ? join : raw`
  161 | // printed `{"After dinner"}` on the pharmacy medicine card, and
  162 | // `normalizeWhenToTake` — which splits on commas — matched none of its vocabulary
  163 | // against `{"after dinner"}` and returned null, dropping the value silently.
  164 | // Both were reading the same unparsed string and failing differently.
  165 | //
  166 | // Registered by OID looked up from the catalogue rather than hard-coded: a
  167 | // user-defined type's OID differs between databases, so a literal here would be
  168 | // right on production and wrong everywhere else.
  169 | let enumArrayTypesReady = Promise.resolve(0);
  170 | 
  171 | function registerEnumArrayParsers(p) {
  172 |   // The RAW query, before wrapQueryWithRetry replaces it — the wrapper awaits
  173 |   // this promise, so going through it would deadlock on the first call.
  174 |   const rawQuery = p.query.bind(p);
  175 |   enumArrayTypesReady = rawQuery(
  176 |     `SELECT DISTINCT t.typarray::int AS oid
  177 |        FROM pg_type t
  178 |        JOIN pg_enum e ON e.enumtypid = t.oid
  179 |       WHERE t.typarray <> 0`,
  180 |   )
  181 |     .then(({ rows }) => {
  182 |       for (const { oid } of rows) {
  183 |         pg.types.setTypeParser(oid, (v) => (v == null ? v : parseArrayLiteral(v)));
  184 |       }
  185 |       return rows.length;
  186 |     })
  187 |     .catch((err) => {
  188 |       // Never block the app on this. Without it the old behaviour returns — a
  189 |       // raw literal — which is what shipped for a year.
  190 |       console.warn("enum array type parsers not registered:", err.message);
  191 |       return 0;
  192 |     });
  193 | }
  194 | 
  195 | function wrapQueryWithRetry(p, label, { maxAttempts = 3, baseDelayMs = 150 } = {}) {
  196 |   const original = p.query.bind(p);
  197 |   p.query = async (...args) => {
  198 |     await enumArrayTypesReady;
  199 |     let lastErr;
  200 |     for (let attempt = 1; attempt <= maxAttempts; attempt++) {
  201 |       try {
> 202 |         return await original(...args);
      |                ^ Error: SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string
  203 |       } catch (err) {
  204 |         lastErr = err;
  205 |         if (attempt === maxAttempts || !isTransient(err)) throw err;
  206 |         const delay = baseDelayMs * Math.pow(2, attempt - 1);
  207 |         console.warn(
  208 |           `${label} transient error (attempt ${attempt}/${maxAttempts}): ${err.message} — retrying in ${delay}ms`,
  209 |         );
  210 |         await new Promise((r) => setTimeout(r, delay));
  211 |       }
  212 |     }
  213 |     throw lastErr;
  214 |   };
  215 | }
  216 | registerEnumArrayParsers(pool);
  217 | wrapQueryWithRetry(pool, "DB");
  218 | wrapQueryWithRetry(cronPool, "cron DB");
  219 | 
  220 | console.log("DB:", !!dbUrl, "internal:", isInternal, "ssl:", needsSsl);
  221 | 
  222 | export default pool;
  223 | export { dbUrl, needsSsl, cronPool, enumArrayTypesReady };
  224 | 
```