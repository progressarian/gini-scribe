import pool from "../../config/db.js";
import { giniflowVitalsSchema } from "../../schemas/index.js";
import { todaysVitals } from "./visitVitals.js";
import { promoteVitals, promoteQuietly } from "./promote.js";

const SINGLE = {
  height: "height",
  weight: "weight",
  waist: "waist",
  body_fat: "bodyFat",
  pulse: "pulse",
};

const COLUMN = {
  height: "height",
  weight: "weight",
  waist: "waist",
  bodyFat: "body_fat",
  pulse: "pulse",
  bpSys: "bp_sys",
  bpDia: "bp_dia",
};

const numberIn = (text) => {
  const match = String(text ?? "").match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
};

const valid = (field, value) =>
  value !== null && giniflowVitalsSchema.shape[field].safeParse(value).success;

export function vitalsFromTableRows(rows) {
  const readings = {};
  for (const row of rows || []) {
    if (row.removed || row.custom || row.value === undefined || row.value === null) continue;
    const field = SINGLE[row.key];
    if (field) {
      const value = numberIn(row.value);
      if (valid(field, value)) readings[field] = value;
    } else if (row.key === "bp") {
      const [sys, dia] = String(row.value).split("/").map(numberIn);
      if (valid("bpSys", sys) && valid("bpDia", dia)) {
        readings.bpSys = sys;
        readings.bpDia = dia;
      }
    }
  }
  return readings;
}

const bmiOf = (weight, height) => {
  const w = Number(weight);
  const h = Number(height);
  if (!w || !h) return null;
  return Number((w / (h / 100) ** 2).toFixed(1));
};

export async function recordTableVitals(
  { visitId, patientId, visitDate, rows, actorId = null },
  db = pool,
) {
  const readings = vitalsFromTableRows(rows);
  const base = (await todaysVitals(visitId, { patientId, visitDate }, db)) || {};
  const changed = Object.entries(readings).filter(
    ([field, value]) => Number(base[COLUMN[field]]) !== value,
  );
  if (!changed.length) return null;

  const next = {
    weight: base.weight ?? null,
    height: base.height ?? null,
    bp_sys: base.bp_sys ?? null,
    bp_dia: base.bp_dia ?? null,
    bp_standing_sys: base.bp_standing_sys ?? null,
    bp_standing_dia: base.bp_standing_dia ?? null,
    waist: base.waist ?? null,
    body_fat: base.body_fat ?? null,
    pulse: base.pulse ?? null,
    spo2: base.spo2 ?? null,
    temp: base.temp ?? null,
  };
  for (const [field, value] of changed) next[COLUMN[field]] = value;

  const { rows: saved } = await db.query(
    `INSERT INTO giniflow_vitals
       (visit_id, patient_id, weight, height, bmi, bp_sys, bp_dia, pulse, spo2, temp, source,
        recorded_by, bp_standing_sys, bp_standing_dia, waist, body_fat, meta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'mo_table',$11,$12,$13,$14,$15,$16)
     RETURNING id`,
    [
      visitId,
      patientId,
      next.weight,
      next.height,
      bmiOf(next.weight, next.height),
      next.bp_sys,
      next.bp_dia,
      next.pulse,
      next.spo2,
      next.temp,
      actorId,
      next.bp_standing_sys,
      next.bp_standing_dia,
      next.waist,
      next.body_fat,
      { from: "rx_parameters", changed: changed.map(([field]) => COLUMN[field]) },
    ],
  );
  await promoteQuietly(promoteVitals, saved[0].id);
  return saved[0].id;
}
