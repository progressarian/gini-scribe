import { AsyncLocalStorage } from "node:async_hooks";

const SLOW_MS = Number(process.env.SLOW_REQUEST_MS ?? 1000);
const MANY_STATEMENTS = Number(process.env.SLOW_REQUEST_STATEMENTS ?? 30);
const MAX_ROUTES = 2000;

const requests = new AsyncLocalStorage();
const routes = new Map();
let since = new Date();

export const currentRequest = () => requests.getStore() ?? null;

export const withRequest = (work) => requests.run({ statements: 0, dbMs: 0 }, work);

function counted(store, run) {
  store.statements += 1;
  const startedAt = performance.now();
  const done = () => {
    store.dbMs += performance.now() - startedAt;
  };
  const result = run();
  if (typeof result?.then === "function") result.then(done, done);
  return result;
}

function countedClient(client, store) {
  const { query, release } = client;
  client.query = (...args) => counted(store, () => query.apply(client, args));
  client.release = (...args) => {
    client.query = query;
    client.release = release;
    return release.apply(client, args);
  };
  return client;
}

export function countStatements(pool) {
  const query = pool.query.bind(pool);
  const connect = pool.connect.bind(pool);
  pool.query = (...args) => {
    const store = currentRequest();
    return store ? counted(store, () => query(...args)) : query(...args);
  };
  pool.connect = (callback) => {
    if (typeof callback === "function") return connect(callback);
    const store = currentRequest();
    return store ? connect().then((client) => countedClient(client, store)) : connect();
  };
}

function routeRow(name) {
  if (!routes.has(name)) {
    if (routes.size >= MAX_ROUTES) return null;
    routes.set(name, { calls: 0, ms: 0, worstMs: 0, statements: 0, worstStatements: 0, dbMs: 0 });
  }
  return routes.get(name);
}

export function recordRequest(name, ms, store) {
  const row = routeRow(name);
  if (row) {
    row.calls += 1;
    row.ms += ms;
    row.worstMs = Math.max(row.worstMs, ms);
    row.statements += store.statements;
    row.worstStatements = Math.max(row.worstStatements, store.statements);
    row.dbMs += store.dbMs;
  }
  if (ms >= SLOW_MS || store.statements >= MANY_STATEMENTS) {
    console.warn(
      `[slow] ${name} ${Math.round(ms)} ms, ${store.statements} statements, ${Math.round(store.dbMs)} ms in the database`,
    );
  }
}

export function requestTimings() {
  const list = [...routes.entries()].map(([route, row]) => ({
    route,
    calls: row.calls,
    total_ms: Math.round(row.ms),
    average_ms: Math.round(row.ms / row.calls),
    worst_ms: Math.round(row.worstMs),
    average_statements: Math.round((row.statements / row.calls) * 10) / 10,
    worst_statements: row.worstStatements,
    average_db_ms: Math.round(row.dbMs / row.calls),
  }));
  return { since: since.toISOString(), routes: list.sort((a, b) => b.total_ms - a.total_ms) };
}

export function resetRequestTimings() {
  routes.clear();
  since = new Date();
}
