import { routePath } from "../../utils/routePath.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { tableReady } from "../slots/readiness.js";

const STATION_SIDE = { doctor: "sd", mo: "chief" };
const STATION_PATH = /^\/giniflow\/stations\/(doctor|mo)\//;
const UUID = /^[0-9a-f-]{36}$/i;

const station = new AsyncLocalStorage();

export const consultKeysReady = tableReady("giniflow_visit_consults");

export const atSide = (side, work) => station.run(side, work);

export const currentSide = () => station.getStore() ?? null;

export const stationSide = (req, _res, next) => {
  const side = STATION_SIDE[routePath(req).match(STATION_PATH)?.[1]];
  return side ? atSide(side, next) : next();
};

const NO_KEY = {
  id: null,
  side: null,
  shared: false,
  column: "",
  value: "",
  only: () => "",
  chart: "medications",
};

export const keyForConsult = (id, { side = null, shared = false, started = false } = {}) => {
  if (id && !UUID.test(id)) throw new Error("Invalid consult id");
  const value = id ? `'${id}'::uuid` : "NULL::uuid";
  return {
    id: id ?? null,
    side,
    shared,
    column: ", consult_id",
    value: `, ${value}`,
    only: (alias = "") =>
      shared ? "" : ` AND ${alias ? `${alias}.` : ""}consult_id IS NOT DISTINCT FROM ${value}`,
    chart: started
      ? `(SELECT * FROM jsonb_populate_recordset(NULL::medications,
           (SELECT starting_medicines FROM giniflow_visit_consults WHERE id = ${value})))`
      : "medications",
  };
};

export async function consultKey(db, visitId, side = currentSide()) {
  if (!(await consultKeysReady(db))) return NO_KEY;
  const { rows } = await db.query(
    `SELECT id, side, starting_medicines IS NOT NULL AS started
       FROM giniflow_visit_consults WHERE visit_id = $1`,
    [visitId],
  );
  const own = rows.length === 1 ? rows[0] : rows.find((r) => r.side === side);
  return keyForConsult(own?.id, {
    side: own?.side,
    shared: rows.length > 1 && !own,
    started: own?.started,
  });
}

export async function consultKeyToWrite(db, visitId, side = currentSide()) {
  const key = await consultKey(db, visitId, side);
  if (key.shared) {
    throw Object.assign(
      new Error("Two doctors are seeing this patient — make this change at that doctor's station"),
      { status: 409 },
    );
  }
  return key;
}

export async function consultOfRow(db, table, rowId) {
  if (!(await consultKeysReady(db))) return null;
  const { rows } = await db.query(
    `SELECT r.visit_id, c.side FROM ${table} r
       LEFT JOIN giniflow_visit_consults c ON c.id = r.consult_id
      WHERE r.id = $1
        AND (c.id IS NULL OR EXISTS (SELECT 1 FROM giniflow_visit_consults o
                                      WHERE o.visit_id = r.visit_id AND o.id <> c.id))`,
    [rowId],
  );
  return rows.length ? { visitId: rows[0].visit_id, side: rows[0].side } : null;
}

export async function visitForAppointment(db, target) {
  const { visitId = null, appointmentId = null } =
    target && typeof target === "object" ? target : { appointmentId: target };
  if (visitId) {
    const key = await consultKey(db, visitId);
    if (!key.shared) return { visitId, key };
  }
  if (!appointmentId) return null;
  if (await consultKeysReady(db)) {
    const { rows } = await db.query(
      `SELECT id, visit_id, side FROM giniflow_visit_consults WHERE appointment_id = $1`,
      [appointmentId],
    );
    if (rows.length) {
      return { visitId: rows[0].visit_id, key: keyForConsult(rows[0].id, { side: rows[0].side }) };
    }
  }
  const { rows } = await db.query(
    `SELECT id FROM giniflow_visits WHERE appointment_id = $1
      ORDER BY visit_date DESC, created_at DESC LIMIT 1`,
    [appointmentId],
  );
  return rows.length ? { visitId: rows[0].id, key: await consultKey(db, rows[0].id) } : null;
}
