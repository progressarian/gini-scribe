import pool from "../../config/db.js";
import {
  JOURNEY_START_SQL,
  NOT_A_MARKER_SQL,
  STATION_STATUSES,
  STATUS_LABEL,
  TERMINAL_STATUSES,
  WAIT_SINCE_SQL,
  isMarkerStatus,
  slaKeyForStatus,
} from "../../../shared/giniflowStatus.js";
import { LAB_ONLY_DOCTOR, labOnlyPredicate } from "./labOnlyVisits.js";
import { budgetMap } from "./board.js";
import { EXPECTED_STATUSES } from "./confirmedBookings.js";
import { NOT_COMING_STATUSES } from "./receptionStation.js";

const NO_BOOKING = "Walk-in (no booking)";

export const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const round1 = (value) => (value === null ? null : Math.round(value * 10) / 10);
export const average = (values) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

const VISITS_IN_RANGE = `
  WITH vs AS MATERIALIZED (
    SELECT v.id, v.visit_date, v.patient_id, v.appointment_id
      FROM giniflow_visits v
     WHERE v.visit_date BETWEEN $1::date AND $2::date
       AND NOT ${labOnlyPredicate("v", "$3")}
  )`;

const NOT_SWEPT = "NOT COALESCE(e.meta ? 'backfill', FALSE)";

const sqlList = (values) => values.map((value) => `'${value}'`).join(", ");
const NEVER_ARRIVED_SQL = sqlList([...EXPECTED_STATUSES, ...NOT_COMING_STATUSES]);
const TERMINAL_SQL = sqlList(TERMINAL_STATUSES);

const ARRIVED_SQL = (v) => `(
  ${v}.current_status NOT IN (${NEVER_ARRIVED_SQL}, 'abandoned')
  OR (${v}.current_status = 'abandoned'
      AND EXISTS (SELECT 1 FROM giniflow_visit_events swept
                   WHERE swept.visit_id = ${v}.id AND swept.status = 'abandoned'
                     AND swept.meta ? 'backfill'
                     AND swept.meta->>'from' NOT IN (${NEVER_ARRIVED_SQL})))
)`;

const ARRIVALS_IN_RANGE = `
  WITH vs AS MATERIALIZED (
    SELECT v.id, v.visit_date, v.patient_id, v.appointment_id, v.current_status,
           v.assigned_doctor_id,
           ${labOnlyPredicate("v", "$3")} AS lab_only
      FROM giniflow_visits v
     WHERE v.visit_date BETWEEN $1::date AND $2::date
       AND ${ARRIVED_SQL("v")}
  )`;

export const JOURNEY_MARKS = `marks AS (
       SELECT e.visit_id,
              MAX(e.occurred_at) FILTER (WHERE ${JOURNEY_START_SQL("e.status")}) AS started_at,
              MIN(e.occurred_at) FILTER (WHERE e.status IN ('with_sd', 'with_doctor')) AS consult_at,
              MAX(e.occurred_at) FILTER (
                WHERE e.status IN ('exited', 'dispensed')
                  AND ${NOT_SWEPT}
                  AND NOT EXISTS (SELECT 1 FROM giniflow_visit_events b
                                   WHERE b.visit_id = e.visit_id AND b.status = 'back_for_tests'
                                     AND b.occurred_at < e.occurred_at)) AS finished_at
         FROM giniflow_visit_events e JOIN vs ON vs.id = e.visit_id
        GROUP BY e.visit_id
     )`;

export const VISIT_MINUTES = `CASE WHEN m.finished_at >= m.started_at
                 THEN EXTRACT(EPOCH FROM (m.finished_at - m.started_at)) / 60 END`;

export const WAITING_MINUTES = `CASE WHEN m.consult_at >= m.started_at
                 THEN EXTRACT(EPOCH FROM (m.consult_at - m.started_at)) / 60 END`;

export const STEP_HOPS = `steps AS (
       SELECT e.status, e.occurred_at,
              LEAD(e.occurred_at) OVER (PARTITION BY e.visit_id ORDER BY e.occurred_at) AS next_at
         FROM giniflow_visit_events e JOIN vs ON vs.id = e.visit_id
        WHERE ${NOT_A_MARKER_SQL("e.status")} AND ${NOT_SWEPT}
     )`;

const IST_OFFSET_MS = 330 * 60000;
const DAY_MS = 86400000;
const istDay = (ms) => Math.floor((ms + IST_OFFSET_MS) / DAY_MS);

function pausesOf(events) {
  const pauses = [];
  let from = null;
  for (const event of events) {
    if (event.status === "paused") from = event.at;
    else if (event.status === "resumed" && from !== null) {
      if (!event.cancelled) pauses.push({ from, to: event.at, restarted: event.restarted });
      from = null;
    }
  }
  if (from !== null) pauses.push({ from, to: Infinity, restarted: false });
  return pauses;
}

function stopsOf(events) {
  const stops = [];
  for (const event of events) {
    if (isMarkerStatus(event.status)) continue;
    if (event.released) {
      if (STATION_STATUSES.includes(stops.at(-1)?.status)) stops.pop();
      continue;
    }
    stops.push(event);
  }
  return stops;
}

const heldWithin = (pauses, from, to) =>
  pauses.reduce((sum, pause) => {
    if (pause.to <= from || pause.from >= to) return sum;
    const start = pause.restarted ? from : Math.max(pause.from, from);
    return sum + Math.min(pause.to, to) - start;
  }, 0);

export function hopsOfVisit(events) {
  const pauses = pausesOf(events);
  const stops = stopsOf(events);
  return stops.slice(0, -1).flatMap((stop, index) => {
    const key = slaKeyForStatus(stop.status);
    const from = stop.happened;
    const to = stops[index + 1].happened;
    if (!key || to <= from || istDay(from) !== istDay(to)) return [];
    const minutes = (to - from - heldWithin(pauses, from, to)) / 60000;
    return minutes > 0 ? [{ key, minutes }] : [];
  });
}

export const hopRows = (rows) =>
  rows.map((row) => ({ key: slaKeyForStatus(row.status), minutes: Number(row.minutes) }));

export async function journeyTimesFor(appointmentIds, db = pool) {
  if (!appointmentIds.length) return new Map();
  const { rows } = await db.query(
    `WITH vs AS MATERIALIZED (
       SELECT id, appointment_id FROM giniflow_visits WHERE appointment_id = ANY($1::bigint[])
     ),
     ${JOURNEY_MARKS}
     SELECT vs.appointment_id, ${VISIT_MINUTES} AS minutes, ${WAITING_MINUTES} AS waiting
       FROM vs JOIN marks m ON m.visit_id = vs.id AND m.started_at IS NOT NULL`,
    [appointmentIds],
  );
  const whole = (value) => (value === null ? null : Math.max(0, Math.round(Number(value))));
  return new Map(
    rows.map((r) => [
      Number(r.appointment_id),
      { visitMin: whole(r.minutes), waitingMin: whole(r.waiting) },
    ]),
  );
}

async function journeysIn(db, start, end) {
  const { rows } = await db.query(
    `${ARRIVALS_IN_RANGE}
     SELECT vs.id AS visit_id, vs.visit_date::text AS day, p.name AS patient_name,
            p.file_no, vs.current_status,
            started.occurred_at AS checked_in_at,
            COALESCE(NULLIF(btrim(a.visit_type), ''), $4) AS visit_type,
            vs.lab_only,
            COALESCE(NULLIF(btrim(doc.short_name), ''), doc.name) AS doctor,
            EXTRACT(HOUR FROM started.occurred_at AT TIME ZONE 'Asia/Kolkata')::int AS hour,
            CASE WHEN (seen.occurred_at AT TIME ZONE 'Asia/Kolkata')::date = vs.visit_date
                 THEN EXTRACT(EPOCH FROM (seen.occurred_at - started.occurred_at)) / 60
            END AS wait_minutes,
            vs.current_status IN (${TERMINAL_SQL}) AS completed,
            CASE WHEN vs.current_status IN (${TERMINAL_SQL})
                  AND NOT vs.lab_only
                  AND NOT ended.swept
                  AND ended.occurred_at >= started.occurred_at
                  AND (ended.occurred_at AT TIME ZONE 'Asia/Kolkata')::date = vs.visit_date
                 THEN EXTRACT(EPOCH FROM (ended.occurred_at - started.occurred_at)) / 60
            END AS minutes
       FROM vs
       JOIN patients p ON p.id = vs.patient_id
       LEFT JOIN appointments a ON a.id = vs.appointment_id
       LEFT JOIN doctors doc ON doc.id = vs.assigned_doctor_id
       LEFT JOIN LATERAL (
         SELECT e.occurred_at FROM giniflow_visit_events e
          WHERE e.visit_id = vs.id AND ${JOURNEY_START_SQL("e.status")}
          ORDER BY e.occurred_at DESC LIMIT 1
       ) started ON TRUE
       LEFT JOIN LATERAL (
         SELECT MIN(e.occurred_at) AS occurred_at FROM giniflow_visit_events e
          WHERE e.visit_id = vs.id AND e.status IN ('with_sd', 'with_doctor')
            AND e.occurred_at >= started.occurred_at
       ) seen ON TRUE
       LEFT JOIN LATERAL (
         SELECT e.occurred_at, COALESCE(e.meta ? 'backfill', FALSE) AS swept
           FROM giniflow_visit_events e
          WHERE e.visit_id = vs.id AND ${WAIT_SINCE_SQL("e", "vs")}
          ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1
       ) ended ON TRUE`,
    [start, end, LAB_ONLY_DOCTOR, NO_BOOKING],
  );
  return rows.map((row) => ({
    ...row,
    minutes: row.minutes === null ? null : Math.max(0, Math.round(Number(row.minutes))),
    wait_minutes:
      row.wait_minutes === null ? null : Math.max(0, Math.round(Number(row.wait_minutes))),
  }));
}

async function hopsByVisit(db, start, end) {
  const { rows } = await db.query(
    `${VISITS_IN_RANGE}
     SELECT e.visit_id, e.status,
            EXTRACT(EPOCH FROM e.occurred_at) * 1000 AS at_ms,
            EXTRACT(EPOCH FROM COALESCE((e.meta->>'original_occurred_at')::timestamptz,
                                        e.occurred_at)) * 1000 AS happened_ms,
            e.meta->>'released' = 'true' AS released,
            e.meta->>'cancelled' = 'true' AS cancelled,
            e.meta->>'restarted' = 'true' AS restarted
       FROM giniflow_visit_events e JOIN vs ON vs.id = e.visit_id
      WHERE ${NOT_SWEPT}
      ORDER BY e.visit_id, happened_ms, e.id`,
    [start, end, LAB_ONLY_DOCTOR],
  );
  const byVisit = new Map();
  for (const row of rows) {
    if (!byVisit.has(row.visit_id)) byVisit.set(row.visit_id, []);
    byVisit.get(row.visit_id).push({
      status: row.status,
      at: Number(row.at_ms),
      happened: Number(row.happened_ms),
      released: row.released === true,
      cancelled: row.cancelled === true,
      restarted: row.restarted === true,
    });
  }
  return new Map([...byVisit].map(([visitId, events]) => [visitId, hopsOfVisit(events)]));
}

const hopsIn = async (db, start, end) => [...(await hopsByVisit(db, start, end)).values()].flat();

async function labTurnaroundsIn(db, start, end) {
  const { rows } = await db.query(
    `SELECT EXTRACT(EPOCH FROM (o.uploaded_at - o.created_at)) / 60 AS minutes
       FROM giniflow_lab_orders o
       JOIN giniflow_visits v ON v.id = o.visit_id
                             AND v.visit_date BETWEEN $1::date AND $2::date
      WHERE o.uploaded_at IS NOT NULL AND o.kind = 'lab' AND o.uploaded_at >= o.created_at`,
    [start, end],
  );
  return rows.map((row) => ({ key: "lab_total", minutes: Number(row.minutes) }));
}

export function bottlenecksOf(hops, slaConfig) {
  const byKey = new Map();
  for (const hop of hops) {
    if (!hop.key || hop.minutes < 0) continue;
    if (!byKey.has(hop.key)) byKey.set(hop.key, []);
    byKey.get(hop.key).push(hop.minutes);
  }
  return slaConfig
    .filter((station) => station.station !== "total_journey" && byKey.has(station.station))
    .map((station) => {
      const minutes = byKey.get(station.station);
      return {
        step_name: station.label,
        station: station.station,
        order: station.displayOrder,
        avg_budget: station.budgetMinutes,
        avg_actual: round1(average(minutes)),
        median_actual: round1(median(minutes)),
        total_count: minutes.length,
        exceeded_count: minutes.filter((value) => value > station.budgetMinutes).length,
        excess_minutes: Math.round(
          minutes.reduce((sum, value) => sum + Math.max(0, value - station.budgetMinutes), 0),
        ),
      };
    })
    .sort((a, b) => b.median_actual - b.avg_budget - (a.median_actual - a.avg_budget));
}

const typeLabel = (visitType) => visitType.replace(/[-_\s]+/g, " ").trim();
const typeKey = (visitType) => typeLabel(visitType).toLowerCase();

function complianceOf(finished, target) {
  const byType = new Map();
  for (const journey of finished) {
    const key = typeKey(journey.visit_type);
    const entry = byType.get(key) || { total: 0, within_target: 0, spellings: new Map() };
    const label = typeLabel(journey.visit_type);
    entry.total += 1;
    if (journey.minutes <= target) entry.within_target += 1;
    entry.spellings.set(label, (entry.spellings.get(label) || 0) + 1);
    byType.set(key, entry);
  }
  return [...byType].map(([key, { spellings, ...entry }]) => ({
    visit_type_id: key,
    label: [...spellings].sort((a, b) => b[1] - a[1])[0][0],
    max_time_min: target,
    ...entry,
  }));
}

const tallyOf = (journeys, target) => {
  const timed = journeys.filter((journey) => journey.minutes !== null);
  const late = target ? timed.filter((journey) => journey.minutes > target) : [];
  const samplesOnly = journeys.filter((journey) => journey.lab_only);
  const completed = journeys.filter((journey) => journey.completed);
  return {
    timed,
    late,
    counts: {
      total_visits: journeys.length,
      consult_visits: journeys.length - samplesOnly.length,
      samples_only: samplesOnly.length,
      completed: completed.length,
      consult_completed: completed.filter((journey) => !journey.lab_only).length,
      samples_only_completed: completed.filter((journey) => journey.lab_only).length,
      timed: timed.length,
      breached: late.length,
      avg_visit_min: timed.length ? Math.round(average(timed.map((j) => j.minutes))) : null,
    },
  };
};

function breakdownOf(journeys, keyOf, target) {
  const groups = new Map();
  for (const journey of journeys) {
    const key = keyOf(journey);
    if (journey.lab_only || key === null || key === undefined) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(journey);
  }
  return [...groups].map(([key, list]) => {
    const { timed, late } = tallyOf(list, target);
    const waits = list.filter((j) => j.wait_minutes !== null).map((j) => j.wait_minutes);
    return {
      key,
      arrived: list.length,
      timed: timed.length,
      within_target: timed.length - late.length,
      avg_visit_min: timed.length ? Math.round(average(timed.map((j) => j.minutes))) : null,
      seen: waits.length,
      avg_wait_min: waits.length ? Math.round(average(waits)) : null,
    };
  });
}

function dailyOf(journeys, target) {
  const byDay = new Map();
  for (const journey of journeys) {
    if (!byDay.has(journey.day)) byDay.set(journey.day, []);
    byDay.get(journey.day).push(journey);
  }
  return [...byDay.keys()].sort().map((day) => {
    const { timed, late, counts } = tallyOf(byDay.get(day), target);
    const worst = late.reduce((a, b) => (!a || b.minutes > a.minutes ? b : a), null);
    return {
      day,
      ...counts,
      patients: counts.total_visits,
      within_target: timed.length - late.length,
      breaches: late.length,
      worst_breach: worst
        ? { patient_name: worst.patient_name, mins: worst.minutes, max_time_min: target }
        : null,
    };
  });
}

const PATIENT_LIMIT = 300;

const stepsOf = (hops) => {
  const byStation = new Map();
  for (const hop of hops)
    byStation.set(hop.key, (byStation.get(hop.key) || 0) + Math.round(hop.minutes));
  return [...byStation].map(([station, minutes]) => ({ station, minutes }));
};

export async function getFlowReportPatients(start, end, hour, slaConfig, db = pool) {
  const [journeys, hops] = await Promise.all([
    journeysIn(db, start, end),
    hopsByVisit(db, start, end),
  ]);
  const matched = journeys
    .filter((journey) => !journey.lab_only && (hour === null || journey.hour === hour))
    .sort((a, b) => (b.minutes ?? -1) - (a.minutes ?? -1));
  return {
    journey_target_min: budgetMap(slaConfig).total_journey ?? null,
    stations: slaConfig
      .filter((station) => !["total_journey", "lab_total"].includes(station.station))
      .map((station) => ({
        station: station.station,
        label: station.label,
        budget: station.budgetMinutes,
      })),
    total: matched.length,
    patients: matched.slice(0, PATIENT_LIMIT).map((journey) => ({
      visit_id: journey.visit_id,
      day: journey.day,
      patient_name: journey.patient_name,
      file_no: journey.file_no,
      doctor: journey.doctor,
      visit_type: journey.visit_type,
      checked_in_at: journey.checked_in_at,
      completed: journey.completed,
      status_label: STATUS_LABEL[journey.current_status] || journey.current_status,
      minutes: journey.minutes,
      steps: stepsOf(hops.get(journey.visit_id) || []),
    })),
  };
}

export async function getFlowReport(start, end, slaConfig, db = pool) {
  const budgets = budgetMap(slaConfig);
  const target = budgets.total_journey ?? null;
  const [journeys, hops, labs] = await Promise.all([
    journeysIn(db, start, end),
    hopsIn(db, start, end),
    labTurnaroundsIn(db, start, end),
  ]);
  const { timed, counts } = tallyOf(journeys, target);
  return {
    start,
    end,
    journey_target_min: target,
    summary: counts,
    compliance: target ? complianceOf(timed, target) : [],
    bottlenecks: bottlenecksOf([...hops, ...labs], slaConfig),
    by_hour: breakdownOf(journeys, (journey) => journey.hour, target).sort((a, b) => a.key - b.key),
    by_doctor: breakdownOf(journeys, (journey) => journey.doctor, target).sort(
      (a, b) => b.arrived - a.arrived,
    ),
    daily: dailyOf(journeys, target),
  };
}
