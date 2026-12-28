import pool from "../../config/db.js";
import { BIO_TARGET, classifyBiomarker, targetStatus } from "../analytics/biomarkerTargets.js";
import { normalizeBiomarkerKeys } from "../opdBiomarkers.js";
import { flagFor, parseRefRange } from "../../utils/labFlag.js";
import { MARKER_LABEL, classifyAll, targetTextFor } from "./consultBrief.js";
import { patientReadings } from "./labReadings.js";
import { IST_TODAY } from "./statusEngine.js";

const TEST_OF_MARKER = new Map([
  ["hba1c", "HbA1c"],
  ["fg", "FBS"],
  ["ppbs", "PPBS"],
  ["tg", "Triglycerides"],
  ["ldl", "LDL"],
  ["hdl", "HDL"],
  ["tc", "Total Cholesterol"],
  ["nonhdl", "Non-HDL"],
  ["egfr", "eGFR"],
  ["creatinine", "Creatinine"],
  ["uacr", "UACR"],
  ["tsh", "TSH"],
  ["alt", "SGPT (ALT)"],
  ["ast", "SGOT (AST)"],
  ["hb", "Haemoglobin"],
  ["wbc", "WBC"],
  ["vitd", "Vitamin D"],
  ["homair", "HOMA-IR"],
]);

const VITAL_MARKERS = new Map([
  ["bp", { value: "sbp", second: "dbp" }],
  ["sbp", { value: "sbp" }],
  ["dbp", { value: "dbp" }],
  ["weight", { value: "weight" }],
  ["bmi", { value: "bmi" }],
]);

const MARKER_OF_NAME = new Map([
  ...[...TEST_OF_MARKER].map(([key, name]) => [name.toLowerCase(), key]),
  ...[...VITAL_MARKERS.keys()].map((key) => [key, key]),
  ["systolic bp", "sbp"],
  ["diastolic bp", "dbp"],
]);

const VITALS_SQL = `
  SELECT (recorded_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day,
         bp_sys AS sbp, bp_dia AS dbp, weight, bmi
    FROM (
      SELECT recorded_at, bp_sys, bp_dia, weight, bmi FROM vitals WHERE patient_id = $1
      UNION ALL
      SELECT recorded_at, bp_sys, bp_dia, weight, bmi FROM giniflow_vitals WHERE patient_id = $1
    ) taken
   WHERE recorded_at IS NOT NULL
   ORDER BY recorded_at`;

const NOTES_SQL = `
  SELECT appointment_date::text AS day, biomarkers FROM appointments
   WHERE patient_id = $1 AND biomarkers IS NOT NULL AND appointment_date <= ${IST_TODAY}
   ORDER BY appointment_date, id`;

const UNIT_ALIASES = new Map([
  ["uiu/ml", "miu/l"],
  ["mg/gm", "mg/g"],
  ["ug/mg", "mg/g"],
  ["gm/dl", "g/dl"],
  ["gm%", "g/dl"],
  ["g%", "g/dl"],
  ["mg%", "mg/dl"],
  ["iu/l", "u/l"],
  ["ug/l", "ng/ml"],
]);

const unitKey = (unit) => {
  const plain = String(unit || "")
    .toLowerCase()
    .replace(/[µμ]/g, "u")
    .replace(/mcg/g, "ug")
    .replace(/\s+/g, "")
    .replace(/creat(inine)?\.?$/, "")
    .replace(/^ml\/min\/.*$/, "ml/min");
  return UNIT_ALIASES.get(plain) ?? plain;
};

const sameUnit = (a, b) => !unitKey(a) || !unitKey(b) || unitKey(a) === unitKey(b);

const num = (raw) => {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};

const isRealVital = (value) => value !== null && value > 0;

const byDay = (a, b) => a.date.localeCompare(b.date);

function noteReadings(rows, key) {
  return rows.flatMap(({ day, biomarkers }) => {
    const value = num(normalizeBiomarkerKeys({ ...biomarkers })?.[key]);
    if (value === null) return [];
    const labDay = biomarkers._lab_dates?.[key];
    return [{ date: labDay ? String(labDay).slice(0, 10) : day, dated: !!labDay, value }];
  });
}

function withNotes(series, notes) {
  const merged = [...series];
  for (const { date, dated, value } of notes) {
    if (merged.some((point) => point.date === date)) continue;
    const carried = merged.some((point) => point.date < date && point.value === value);
    if (carried && !dated) continue;
    merged.push({ date, value, source: "Doctor's notes" });
  }
  return merged.sort(byDay);
}

function vitalSeries(taken, notes, { value: key, second }) {
  const days = new Map();
  for (const row of taken) {
    const value = num(row[key]);
    if (!isRealVital(value)) continue;
    const point = { date: row.day, value, source: "Vitals" };
    const paired = second ? num(row[second]) : null;
    if (isRealVital(paired)) point.second = paired;
    days.set(row.day, point);
  }
  const merged = withNotes(
    [...days.values()],
    noteReadings(notes, key).filter((note) => isRealVital(note.value)),
  );
  if (!second) return merged;
  const pairs = new Map(noteReadings(notes, second).map((note) => [note.date, note.value]));
  return merged.map((point) =>
    point.source !== "Vitals" && isRealVital(pairs.get(point.date) ?? null)
      ? { ...point, second: pairs.get(point.date) }
      : point,
  );
}

function labSeries(readings, unit) {
  const days = new Map();
  let otherUnit = 0;
  for (const reading of readings) {
    const value = num(reading.value);
    if (value === null || !reading.day) continue;
    if (!sameUnit(reading.unit, unit)) {
      otherUnit += 1;
      continue;
    }
    if (days.has(reading.day)) continue;
    days.set(reading.day, {
      date: reading.day,
      value,
      source: reading.source,
      refRange: reading.refRange,
    });
  }
  return { series: [...days.values()].sort(byDay), otherUnit };
}

function goalOf(key) {
  const target = BIO_TARGET[key];
  if (!target) return null;
  if (target.range) return { low: target.low, high: target.high };
  return target.lowerBetter ? { low: null, high: target.good } : { low: target.good, high: null };
}

const RANK = ["bad", "warn", "good"];
const worstOf = (statuses) => RANK.find((status) => statuses.includes(status)) ?? "unknown";

function judgeByGoal(key, series) {
  const parts = VITAL_MARKERS.get(key) ?? { value: key };
  const latest = series.at(-1);
  const goal = goalOf(parts.value);
  if (!goal || !latest) return { goal: null, status: "unknown", movement: "unknown" };
  const statuses = [targetStatus(parts.value, latest.value)];
  if (parts.second) statuses.push(targetStatus(parts.second, latest.second));
  return {
    goal: { kind: "target", text: targetTextFor(key), ...goal },
    status: worstOf(statuses),
    movement: classifyBiomarker(parts.value, latest.value, series.at(-2)?.value),
  };
}

function judgeByRange(series) {
  const latest = series.at(-1);
  const { min, max } = parseRefRange(latest?.refRange);
  if (min === null && max === null) return { goal: null, status: "unknown", movement: "unknown" };
  return {
    goal: { kind: "range", text: latest.refRange, low: min, high: max },
    status: flagFor(latest.value, { min, max }) ? "bad" : "good",
    movement: "unknown",
  };
}

const forScreen = ({ refRange, ...point }) => point;

async function loadChart(patientId, db) {
  const [{ rows: taken }, { rows: notes }, tests] = await Promise.all([
    db.query(VITALS_SQL, [patientId]),
    db.query(NOTES_SQL, [patientId]),
    patientReadings(patientId, db),
  ]);
  return { taken, notes, tests };
}

function vitalTrend({ taken, notes }, key) {
  const series = vitalSeries(taken, notes, VITAL_MARKERS.get(key));
  return { unit: MARKER_LABEL[key].unit, otherUnit: 0, series, ...judgeByGoal(key, series) };
}

function labTrend({ tests, notes }, marker) {
  const wanted = marker.toLowerCase();
  const openedFromTile = TEST_OF_MARKER.has(marker);
  const key = openedFromTile ? marker : MARKER_OF_NAME.get(wanted);
  const name = (TEST_OF_MARKER.get(key) ?? marker).toLowerCase();
  const readings =
    tests.find((test) => test.key === name)?.readings ??
    tests.find((test) => test.readings.some((r) => r.testName.toLowerCase() === wanted))
      ?.readings ??
    [];
  const goalUnit = MARKER_LABEL[key]?.unit;
  const latestUnit = readings.find((r) => r.unit && num(r.value) !== null)?.unit;
  const unit = (openedFromTile && goalUnit) || latestUnit || goalUnit || "";
  const { series: fromLab, otherUnit } = labSeries(readings, unit);
  const inGoalUnit = goalUnit !== undefined && sameUnit(unit, goalUnit);
  const series = inGoalUnit ? withNotes(fromLab, noteReadings(notes, key)) : fromLab;
  const byGoal = inGoalUnit ? judgeByGoal(key, series) : null;
  return { unit, otherUnit, series, ...(byGoal?.goal ? byGoal : judgeByRange(series)) };
}

function trendFrom(chart, marker) {
  const key = MARKER_OF_NAME.get(marker.toLowerCase());
  return VITAL_MARKERS.has(key) ? vitalTrend(chart, key) : labTrend(chart, marker);
}

export async function chartHistory(patientId, visitDate, db = pool) {
  const chart = await loadChart(patientId, db);
  return (marker) => trendFrom(chart, marker).series.filter((point) => point.date <= visitDate);
}

const asBiomarkers = (key, point) => {
  if (!point) return {};
  return key === "bp" ? { sbp: point.value, dbp: point.second } : { [key]: point.value };
};

export function withPrevious(current, previous, historyOf, visitDate) {
  const filled = { ...previous };
  const keys = Object.keys(MARKER_LABEL).filter((key) => !["sbp", "dbp"].includes(key));
  for (const key of keys) {
    const parts = key === "bp" ? ["sbp", "dbp"] : [key];
    if (num(current[parts[0]]) === null) continue;
    if (parts.some((part) => num(filled[part]) !== null)) continue;
    const series = historyOf(key);
    const last = series.at(-1);
    const isCurrent = last?.date === visitDate || last?.value === num(current[parts[0]]);
    Object.assign(filled, asBiomarkers(key, series.at(isCurrent ? -2 : -1)));
  }
  return filled;
}

export function fillEmptyTiles(tiles, historyOf) {
  return tiles.map((tile) => {
    const series = tile.value === null ? historyOf(tile.key) : [];
    if (!series.length) return tile;
    const [marker] = classifyAll(
      asBiomarkers(tile.key, series.at(-1)),
      asBiomarkers(tile.key, series.at(-2)),
    );
    return marker ? { ...marker, readOn: series.at(-1).date } : tile;
  });
}

export async function getTrend(patientId, marker, db = pool) {
  const trend = trendFrom(await loadChart(patientId, db), marker);
  return { marker, ...trend, series: trend.series.map(forScreen) };
}

export async function getVisitTrend(visitId, marker, db = pool) {
  const { rows } = await db.query(`SELECT patient_id FROM giniflow_visits WHERE id = $1`, [
    visitId,
  ]);
  return rows.length ? getTrend(rows[0].patient_id, marker, db) : null;
}
