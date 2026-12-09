import pool from "../config/db.js";
import { LAB_ONLY_DOCTOR } from "../../shared/labOnly.js";
import { HOMA_FORMULAS, homaFor } from "../../shared/homa.js";

export const RX_PARAMETER_DEFAULTS_KEY = "rx_parameter_defaults";
export const HISTORY_VISITS = 5;
const FIRST_WINDOW_DAYS = 90;
const ATTENDED = ["completed", "seen", "checkedin", "in_visit", "in-progress"];
const COMPLETED = ["completed", "seen"];

export const PRINT_ONLY_RX_PARAMETERS = [
  { key: "fundus", label: "Fundus", unit: "", source: { labs: ["Fundus"] } },
  {
    key: "vpt",
    label: "VPT",
    unit: "",
    source: { sides: ["VPT Left", "VPT Right"], format: "paren" },
  },
  {
    key: "abi",
    label: "ABI",
    unit: "",
    source: { sides: ["ABI Left", "ABI Right"], format: "paren" },
  },
];

export const DEFAULT_RX_PARAMETERS = [
  { key: "height", label: "Height", unit: "cm", source: { vital: "height" }, core: true },
  { key: "weight", label: "Weight", unit: "kg", source: { vital: "weight" }, core: true },
  { key: "bmi", label: "BMI", unit: "kg/m²", source: { vital: "bmi" }, core: true },
  { key: "waist", label: "Waist", unit: "cm", source: { vital: "waist" }, core: true },
  { key: "whtr", label: "Waist/Height Ratio", unit: "", source: { vital: "whtr" }, core: true },
  { key: "bp", label: "BP", unit: "mmHg", source: { vital: "bp" }, core: true },
  { key: "pulse", label: "Pulse", unit: "bpm", source: { vital: "pulse" }, core: true },
  { key: "fpg", label: "FPG", unit: "mg/dL", source: { labs: ["FBS"] }, core: true },
  { key: "hba1c", label: "HbA1c", unit: "%", source: { labs: ["HbA1c"] }, core: true },
  {
    key: "insulin",
    label: "Fasting Plasma Insulin",
    unit: "µIU/mL",
    source: { labs: ["Fasting Insulin"] },
    core: true,
  },
  {
    key: "c_peptide",
    label: "Fasting C-Peptide",
    unit: "ng/mL",
    source: { labs: ["C-Peptide"] },
    core: true,
  },
  { key: "homa_ir", label: "HOMA-IR", unit: "", source: { labs: ["HOMA-IR"] }, core: true },
  { key: "homa_b", label: "HOMA-B", unit: "", source: { labs: ["HOMA-Beta"] }, core: true },
  {
    key: "creatinine",
    label: "Creatinine",
    unit: "mg/dL",
    source: { labs: ["Creatinine"] },
    core: true,
  },
  { key: "egfr", label: "eGFR", unit: "mL/min", source: { labs: ["eGFR"] }, core: true },
  { key: "uacr", label: "uACR", unit: "mg/g", source: { labs: ["UACR"] }, core: true },
  {
    key: "tg",
    label: "Triglycerides",
    unit: "mg/dL",
    source: { labs: ["Triglycerides"] },
    core: true,
  },
  { key: "ldl", label: "LDL-C", unit: "mg/dL", source: { labs: ["LDL"] }, core: true },
  { key: "hdl", label: "HDL-C", unit: "mg/dL", source: { labs: ["HDL"] }, core: true },
  { key: "body_fat", label: "Body Fat", unit: "%", source: { vital: "body_fat" } },
  {
    key: "total_cholesterol",
    label: "Total Cholesterol",
    unit: "mg/dL",
    source: { labs: ["Total Cholesterol"] },
  },
  { key: "non_hdl", label: "Non-HDL", unit: "mg/dL", source: { labs: ["Non-HDL"] } },
  { key: "tsh", label: "TSH", unit: "µIU/mL", source: { labs: ["TSH"] } },
  { key: "t3", label: "T3", unit: "", source: { labs: ["T3", "Free T3"] } },
  { key: "t4", label: "T4", unit: "", source: { labs: ["T4"] } },
  { key: "hb", label: "Hb", unit: "g/dL", source: { labs: ["Haemoglobin"] } },
];

const fmt = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (Number.isFinite(n) && String(v).trim() !== "") return String(Number(n.toFixed(2)));
  return String(v).trim();
};

const dayOf = (v) => {
  if (!v) return null;
  if (typeof v === "string") return v.slice(0, 10);
  return new Date(new Date(v).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
};

const istDay = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

const addDays = (ymd, days) => {
  const t = new Date(`${ymd}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
};

export async function getRxParameterDefaults(db = pool) {
  const { rows } = await db.query(`SELECT value FROM app_kv WHERE key = $1`, [
    RX_PARAMETER_DEFAULTS_KEY,
  ]);
  const saved = rows[0]?.value;
  return Array.isArray(saved) && saved.length ? saved : DEFAULT_RX_PARAMETERS;
}

export async function saveRxParameterDefaults(list, db = pool) {
  await db.query(
    `INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [RX_PARAMETER_DEFAULTS_KEY, JSON.stringify(list)],
  );
  return getRxParameterDefaults(db);
}

export async function getRxParameterOverrides(db, patientId, visitDate) {
  const { rows } = await db
    .query(
      `SELECT rows, updated_by, updated_at FROM rx_parameter_overrides
      WHERE patient_id = $1 AND visit_date = $2::date`,
      [patientId, visitDate],
    )
    .catch((e) => {
      if (e.code === "42P01") return { rows: [] };
      throw e;
    });
  return rows[0] || null;
}

export async function saveRxParameterOverrides(db, { patientId, visitDate, rows, actor }) {
  await db.query(
    `INSERT INTO rx_parameter_overrides (patient_id, visit_date, rows, updated_by, updated_at)
     VALUES ($1, $2::date, $3::jsonb, $4, NOW())
     ON CONFLICT (patient_id, visit_date)
     DO UPDATE SET rows = EXCLUDED.rows, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [patientId, visitDate, JSON.stringify(rows), actor || null],
  );
}

const missingTable = (e) => {
  if (e.code === "42P01") return { rows: [] };
  throw e;
};

export async function getPatientRxParameterOrder(db, patientId) {
  const { rows } = await db
    .query(`SELECT keys FROM rx_parameter_patient_order WHERE patient_id = $1`, [patientId])
    .catch(missingTable);
  return Array.isArray(rows[0]?.keys) ? rows[0].keys : [];
}

export async function savePatientRxParameterOrder(db, { patientId, keys, actor }) {
  if (!keys.length) {
    await db.query(`DELETE FROM rx_parameter_patient_order WHERE patient_id = $1`, [patientId]);
    return;
  }
  await db.query(
    `INSERT INTO rx_parameter_patient_order (patient_id, keys, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (patient_id)
     DO UPDATE SET keys = EXCLUDED.keys, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [patientId, JSON.stringify(keys), actor || null],
  );
}

export function applyPatientRxParameterOrder(rows, keys) {
  if (!keys?.length) return rows;
  const at = new Map(keys.map((k, i) => [k, i]));
  let previous = -1;
  return rows
    .map((row, i) => {
      if (at.has(row.key)) previous = at.get(row.key);
      return { row, i, rank: at.has(row.key) ? at.get(row.key) : previous + 0.5 };
    })
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ row }) => row);
}

async function pastOverrides(db, patientId, visitDate) {
  const { rows } = await db
    .query(
      `SELECT visit_date::text AS visit_date, rows FROM rx_parameter_overrides
        WHERE patient_id = $1 AND visit_date < $2::date
        ORDER BY visit_date`,
      [patientId, visitDate],
    )
    .catch((e) => {
      if (e.code === "42P01") return { rows: [] };
      throw e;
    });
  return rows;
}

export function typedHistory(overrides, defaultKeys) {
  const byDate = new Map();
  const carried = new Map();
  for (const o of overrides) {
    const date = dayOf(o.visit_date);
    for (const r of Array.isArray(o.rows) ? o.rows : []) {
      if (!r?.key || r.removed) continue;
      const value = fmt(r.value);
      if (value == null) continue;
      if (!byDate.has(date)) byDate.set(date, new Map());
      byDate.get(date).set(r.key, value);
      if (r.custom && !defaultKeys.has(r.key)) {
        carried.set(r.key, {
          key: r.key,
          label: cleanText(r.label, 60) || r.key,
          unit: cleanText(r.unit, 20),
          source: null,
          carried: true,
        });
      }
    }
  }
  return { byDate, carried: [...carried.values()] };
}

async function pastVisitDates(db, patientId, visitDate, limit) {
  const { rows } = await db.query(
    `SELECT d FROM (
       SELECT appointment_date AS d FROM appointments
        WHERE patient_id = $1 AND appointment_date < $2::date
          AND lower(COALESCE(status, '')) = ANY($3)
          AND lower(btrim(COALESCE(doctor_name, ''))) <> lower($4)
       UNION
       SELECT c.visit_date::date FROM consultations c
        WHERE c.patient_id = $1 AND c.visit_date::date < $2::date
          AND (
            btrim(COALESCE(c.con_name, '')) <> ''
            OR btrim(COALESCE(c.mo_name, '')) <> ''
            OR EXISTS (SELECT 1 FROM vitals vt WHERE vt.consultation_id = c.id)
            OR EXISTS (
              SELECT 1 FROM jsonb_each(COALESCE(c.con_data, '{}'::jsonb) || COALESCE(c.mo_data, '{}'::jsonb)) e
               WHERE e.value NOT IN ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)
            )
          )
     ) v
     WHERE d IS NOT NULL
     ORDER BY d DESC
     LIMIT $5`,
    [patientId, visitDate, ATTENDED, LAB_ONLY_DOCTOR, limit],
  );
  return rows.map((r) => dayOf(r.d)).reverse();
}

async function visitCompleted(db, patientId, visitDate) {
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM appointments
        WHERE patient_id = $1 AND appointment_date = $2::date
          AND lower(COALESCE(status, '')) = ANY($3)
          AND lower(btrim(COALESCE(doctor_name, ''))) <> lower($4)
     ) OR EXISTS (
       SELECT 1 FROM consultations
        WHERE patient_id = $1 AND visit_date::date = $2::date
          AND lower(COALESCE(status, '')) = 'completed'
     ) AS done`,
    [patientId, visitDate, COMPLETED, LAB_ONLY_DOCTOR],
  );
  return !!rows[0]?.done;
}

const labNamesOf = (params) => [
  ...new Set(
    params
      .flatMap((p) => [...(p.source?.labs || []), ...(p.source?.sides || [])])
      .map((n) => n.toLowerCase()),
  ),
];

async function readings(db, patientId, from, to, params) {
  const names = labNamesOf(params);
  const [vitals, labs] = await Promise.all([
    db.query(
      `SELECT day, height, weight, bmi, waist, body_fat, pulse, bp_sys, bp_dia
         FROM (
           SELECT COALESCE(c.visit_date::date, (v.recorded_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS day,
                  v.recorded_at, v.height, v.weight, v.bmi, v.waist, v.body_fat, v.pulse, v.bp_sys, v.bp_dia
             FROM vitals v
             LEFT JOIN consultations c ON c.id = v.consultation_id AND c.patient_id = v.patient_id
            WHERE v.patient_id = $1
              AND (v.recorded_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date + 1
         ) x
        WHERE day BETWEEN $2::text AND $3::text
        ORDER BY day, recorded_at`,
      [patientId, from, to],
    ),
    names.length
      ? db.query(
          `SELECT test_date, lower(COALESCE(NULLIF(canonical_name, ''), test_name)) AS name,
                  COALESCE(result::text, result_text) AS value, created_at
             FROM lab_results
            WHERE patient_id = $1
              AND test_date BETWEEN $2::date AND $3::date
              AND (lower(canonical_name) = ANY($4) OR lower(test_name) = ANY($4))
              AND COALESCE(result::text, NULLIF(btrim(result_text), '')) IS NOT NULL
            ORDER BY test_date, created_at`,
          [patientId, from, to, names],
        )
      : { rows: [] },
  ]);
  return { vitals: vitals.rows, labs: labs.rows };
}

function vitalValue(field, v) {
  if (field === "bp") {
    return v.bp_sys != null && v.bp_dia != null ? `${fmt(v.bp_sys)}/${fmt(v.bp_dia)}` : null;
  }
  return fmt(v[field]);
}

function valueIn(param, data, start, end) {
  const inWindow = (d) => d && d > start && d <= end;
  const src = param.source || {};
  if (src.vital === "whtr") {
    const waist = Number(valueIn({ source: { vital: "waist" } }, data, start, end));
    const height = Number(valueIn({ source: { vital: "height" } }, data, start, end));
    return waist > 0 && height > 0 ? fmt(waist / height) : null;
  }
  if (src.vital) {
    let picked = null;
    for (const v of data.vitals) {
      if (!inWindow(v.day)) continue;
      const value = vitalValue(src.vital, v);
      if (value != null) picked = value;
    }
    return picked;
  }
  const latestFor = (name) => {
    let picked = null;
    for (const l of data.labs) {
      if (l.name === name.toLowerCase() && inWindow(dayOf(l.test_date))) picked = fmt(l.value);
    }
    return picked;
  };
  if (src.sides?.length) {
    const sideOf = (name) => (/left/i.test(name) ? "L" : /right/i.test(name) ? "R" : "");
    const parts = src.sides
      .map((name) => [name, latestFor(name)])
      .filter(([, v]) => v != null)
      .map(([name, v]) =>
        src.format === "paren" ? `${sideOf(name)}(${v})` : `${sideOf(name)} ${v}`.trim(),
      );
    if (parts.length) return parts.join(src.format === "paren" ? ", " : " / ");
  }
  for (const name of src.labs || []) {
    const v = latestFor(name);
    if (v != null) return v;
  }
  return null;
}

const cleanText = (v, max) =>
  v == null ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, max);

const rank = (p) => (p.order ?? p._i) * 2 + (p.order == null ? 1 : 0);

export function mergeRxParameterRows(defaults, overrideRows = []) {
  const byKey = new Map((overrideRows || []).map((r) => [r.key, r]));
  const base = defaults.map((p) => ({ ...p, custom: false }));
  const customs = (overrideRows || [])
    .filter((r) => r.custom && !defaults.some((p) => p.key === r.key))
    .map((r) => ({ key: r.key, label: r.label, unit: r.unit || "", source: null, custom: true }));
  const all = [...base, ...customs].map((p) => {
    const o = byKey.get(p.key) || {};
    return {
      ...p,
      label: o.custom && o.label ? o.label : p.label,
      unit: o.custom ? (o.unit ?? p.unit) : p.unit,
      core: !!p.core,
      removed: !!o.removed,
      show: !!o.show,
      todayValue: Object.prototype.hasOwnProperty.call(o, "value") ? o.value : undefined,
      order: Number.isInteger(o.order) ? o.order : null,
    };
  });
  return all
    .map((p, i) => ({ ...p, _i: i }))
    .sort((a, b) => rank(a) - rank(b))
    .map(({ _i, ...p }) => p);
}

export async function buildRxParameterTable(
  db = pool,
  { patientId, visitDate, todayOnlyWhenCompleted = false, extraRows = [] },
) {
  if (!patientId || !visitDate) return null;
  const day = dayOf(visitDate);
  const [defaults, override, past, completed, earlier] = await Promise.all([
    getRxParameterDefaults(db),
    getRxParameterOverrides(db, patientId, day),
    pastVisitDates(db, patientId, day, HISTORY_VISITS + 1),
    todayOnlyWhenCompleted ? visitCompleted(db, patientId, day) : true,
    pastOverrides(db, patientId, day),
  ]);
  const base = [...defaults, ...extraRows.filter((x) => !defaults.some((p) => p.key === x.key))];
  const typed = typedHistory(earlier, new Set(base.map((p) => p.key)));
  const params = mergeRxParameterRows([...base, ...typed.carried], override?.rows);
  const active = params.filter((p) => !p.removed);
  const from = addDays(past[0] || day, -FIRST_WINDOW_DAYS);
  const data = await readings(db, patientId, from, day, active);
  const onDay = (p, date) =>
    typed.byDate.get(date)?.get(p.key) ??
    (p.source ? valueIn(p, data, addDays(date, -1), date) : null);
  const readingDays = [
    ...new Set([
      ...data.vitals.map((v) => v.day),
      ...data.labs.map((l) => dayOf(l.test_date)),
      ...[...typed.byDate.keys()].filter((d) => d >= from),
    ]),
  ]
    .filter((d) => d && d < day && active.some((p) => onDay(p, d) != null))
    .sort();
  const dates = [...readingDays.slice(-HISTORY_VISITS), ...(completed ? [day] : [])];
  if (!dates.length)
    return { columns: [], rows: [], removed: [], updatedBy: null, updatedAt: null };
  const visits = new Set(past);
  const columns = dates.map((date, i) => ({
    date,
    visit: visits.has(date) || date === day,
    today: completed && i === dates.length - 1 && (!todayOnlyWhenCompleted || date === istDay()),
  }));
  const byKey = new Map(params.map((p) => [p.key, p]));
  const last = dates.length - 1;
  const entered = (p, i) =>
    completed && i === last && p.todayValue !== undefined ? fmt(p.todayValue) : onDay(p, dates[i]);
  const inputAt = (i) => (key) => (byKey.has(key) ? entered(byKey.get(key), i) : null);
  const rows = active.map((p) => {
    const derived = !!HOMA_FORMULAS[p.key];
    const calculated = dates.map(() => false);
    const values = dates.map((date, i) => {
      const own = entered(p, i);
      if (own != null || !derived) return own;
      const calc = homaFor(p.key, inputAt(i));
      calculated[i] = calc != null;
      return calc;
    });
    const measuredOnDay = completed ? onDay(p, dates[last]) : null;
    const measuredToday =
      completed && derived && measuredOnDay == null
        ? homaFor(p.key, (key) => (byKey.has(key) ? onDay(byKey.get(key), dates[last]) : null))
        : measuredOnDay;
    return {
      key: p.key,
      label: cleanText(p.label, 60),
      unit: cleanText(p.unit, 20),
      values,
      measuredToday,
      show: p.show,
      core: p.core,
      custom: p.custom || !!p.carried,
      carried: !!p.carried,
      edited: p.todayValue !== undefined,
      ...(derived
        ? {
            calculated,
            calculatedToday: completed && measuredOnDay == null && measuredToday != null,
          }
        : {}),
    };
  });
  const removed = params.filter((p) => p.removed).map((p) => ({ key: p.key, label: p.label }));
  return {
    columns,
    rows,
    removed,
    updatedBy: override?.updated_by || null,
    updatedAt: override?.updated_at || null,
  };
}
