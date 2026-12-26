import pool from "../config/db.js";
import { FINISHED_STATUSES, getArrivals } from "./giniflow/receptionStation.js";

const CACHE_MS = 10_000;
const cache = new Map();

async function arrivalsOf(date) {
  const now = Date.now();
  for (const [day, entry] of cache) if (now - entry.at >= CACHE_MS) cache.delete(day);
  if (!cache.has(date)) {
    const arrivals = getArrivals(date);
    cache.set(date, { at: now, arrivals });
    arrivals.catch(() => cache.delete(date));
  }
  return cache.get(date).arrivals;
}

async function assignedToMo(date, rxMoId) {
  const { rows } = await pool.query(
    `SELECT id FROM giniflow_visits WHERE visit_date = $1::date AND rx_mo_id = $2`,
    [date, rxMoId],
  );
  const visitIds = new Set(rows.map((row) => row.id));
  return (arrival) => visitIds.has(arrival.visitId);
}

function belongsToDoctor({ doctorId, fullName, shortName }) {
  const names = [fullName, shortName].filter(Boolean).map((name) => name.toLowerCase());
  return (arrival) =>
    [arrival.assignedDoctorId, arrival.assignedSdId].includes(doctorId) ||
    names.includes((arrival.assignedDoctorName || "").toLowerCase());
}

export async function getHomeStats(date, { scope, rxMoId = null }) {
  const [arrivals, isMine] = await Promise.all([
    arrivalsOf(date),
    rxMoId ? assignedToMo(date, rxMoId) : scope.mine ? belongsToDoctor(scope) : () => true,
  ]);
  const expected = arrivals.expected.filter(isMine).length;
  const arrived = arrivals.onFloor.filter(isMine);
  const notComing = arrivals.notComing.filter(isMine).length;
  const done = arrived.filter((arrival) => FINISHED_STATUSES.includes(arrival.status)).length;
  return {
    total: expected + arrived.length + notComing,
    expected,
    onFloor: arrived.length - done,
    done,
    notComing,
  };
}
