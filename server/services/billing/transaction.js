import pool from "../../config/db.js";
import { masterChanged, masterSettled } from "./masterCache.js";
import { allowVisitHolds, forgetVisitLocks, releaseHeldVisits } from "../giniflow/visitGate.js";

export function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

export const isClient = (db) => typeof db?.release === "function";

const unguarded = new WeakMap();
const nesting = new WeakMap();

const nestedIn = (client) => nesting.get(client) ?? 0;

async function nested(client, work) {
  nesting.set(client, nestedIn(client) + 1);
  try {
    return await work(client);
  } finally {
    nesting.set(client, nestedIn(client) - 1);
  }
}

async function unguardedUnit(work, client, state) {
  state.depth += 1;
  try {
    return await nested(client, work);
  } catch (error) {
    state.failed = true;
    throw error;
  } finally {
    state.depth -= 1;
  }
}

export async function unitsUnguarded(client, work) {
  const state = { depth: 0, failed: false };
  unguarded.set(client, state);
  try {
    await work();
    return !state.failed;
  } finally {
    unguarded.delete(client);
  }
}

async function joinOuter(work, client) {
  const state = unguarded.get(client);
  if (state?.depth === 0) return unguardedUnit(work, client, state);
  try {
    await client.query("SAVEPOINT billing_unit");
  } catch (error) {
    if (error.code === "25P01") {
      throw new Error(
        "A billing service was given a connection with no open transaction (BEGIN first)",
      );
    }
    throw error;
  }
  try {
    const result = await nested(client, work);
    await client.query("RELEASE SAVEPOINT billing_unit");
    return result;
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT billing_unit").catch(() => {});
    forgetVisitLocks(client);
    throw error;
  }
}

const openTransactions = new WeakSet();

export const inOpenTransaction = (client) => openTransactions.has(client);

class AfterCommit {
  constructor(read) {
    this.read = read;
  }
}

const commitReaders = new WeakSet();

const readsAfterCommit = (db) => typeof db?.query === "function";

export const afterCommit = (client, read) =>
  commitReaders.has(client) && nestedIn(client) === 0 ? new AfterCommit(read) : read(client);

async function ownTransaction(work, db) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    openTransactions.add(client);
    if (readsAfterCommit(db)) commitReaders.add(client);
    allowVisitHolds(client);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    masterChanged();
    throw error;
  } finally {
    openTransactions.delete(client);
    commitReaders.delete(client);
    releaseHeldVisits(client);
    masterSettled(client);
    client.release();
  }
}

export async function inTransaction(work, db = pool) {
  if (isClient(db)) return joinOuter(work, db);
  const result = await ownTransaction(work, db);
  return result instanceof AfterCommit ? result.read(db) : result;
}
