import pool from "../../config/db.js";
import { consultKey } from "./consultScope.js";
import { chiefMayWork, consultsOf, statusForSide } from "./visitConsults.js";
import {
  applyPatientRxParameterOrder,
  buildRxParameterTable,
  getPatientRxParameterOrder,
  getRxParameterDefaults,
  savePatientRxParameterOrder,
  saveRxParameterOverrides,
} from "../rxParameterTable.js";
import { buildVisitPayloadFromDb } from "../prescriptionAutoSave.js";
import { holdForFirstWriter } from "./moStation.js";
import { recordTableVitals } from "./tableVitals.js";
import { savePatientSummaryText } from "../summaryCache.js";
import { generatePatientSummary } from "../patientSummaryAI.js";

const LOCKED_STATUSES = [
  "doctor_done",
  "rx_pending",
  "with_rx",
  "pharmacy_pending",
  "dispensed",
  "exited",
];

const NOT_WITH_CHIEF =
  "The patient is no longer with the Chief Endocrinologist — the consultant edits this now";

async function visitContext(db, visitId, station = "doctor", editorId = null) {
  const { rows } = await db.query(
    `SELECT v.id, v.patient_id, v.visit_date::text AS visit_date, v.current_status, v.appointment_id,
            (to_jsonb(v)->>'editing_by')::int AS editing_by
       FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
  const key = await consultKey(db, visitId);
  const pair = await consultsOf(db, visitId);
  const consult = pair?.[key.side];
  const chiefWorking = chiefMayWork(rows[0].current_status, pair);
  if (consult) {
    rows[0].editing_by = consult.editing_by;
    rows[0].appointment_id = consult.appointment_id ?? rows[0].appointment_id;
    rows[0].current_status = statusForSide(rows[0].current_status, pair, key.side);
  }
  const editing =
    editorId != null &&
    rows[0].editing_by != null &&
    Number(rows[0].editing_by) === Number(editorId);
  const finalized =
    (consult?.status === "done" || LOCKED_STATUSES.includes(rows[0].current_status)) && !editing;
  const notWithChief = station === "mo" && !chiefWorking && !editing;
  return { ...rows[0], finalized, notWithChief, locked: finalized || notWithChief };
}

const refuseIfNotWithChief = (visit) => {
  if (visit.notWithChief && !visit.finalized) {
    throw Object.assign(new Error(NOT_WITH_CHIEF), { status: 409 });
  }
};

export async function getStationRxParameters(
  visitId,
  db = pool,
  { station = "doctor", editorId = null } = {},
) {
  const visit = await visitContext(db, visitId, station, editorId);
  const [table, defaults, order] = await Promise.all([
    buildRxParameterTable(db, { patientId: visit.patient_id, visitDate: visit.visit_date }),
    getRxParameterDefaults(db),
    getPatientRxParameterOrder(db, visit.patient_id),
  ]);
  return {
    ...table,
    rows: applyPatientRxParameterOrder(table.rows, order),
    orderManual: order.length > 0,
    locked: visit.locked,
    lockedReason: visit.finalized ? "finalized" : visit.notWithChief ? "not_with_chief" : null,
    catalog: defaults.map(({ key, label, unit }) => ({ key, label, unit })),
  };
}

export async function saveStationRxParameters(
  visitId,
  rows,
  actor,
  db = pool,
  { station = "doctor", editorId = null } = {},
) {
  const visit = await visitContext(db, visitId, station, editorId);
  refuseIfNotWithChief(visit);
  if (visit.finalized) {
    throw Object.assign(
      new Error("This prescription is finalized — use Re-issue to change the parameter table"),
      { status: 409 },
    );
  }
  const defaults = await getRxParameterDefaults(db);
  const known = new Set(defaults.map((p) => p.key));
  const unknown = rows.find((r) => !known.has(r.key) && !r.custom && !r.removed);
  if (unknown) {
    throw Object.assign(new Error(`Unknown parameter "${unknown.key}"`), { status: 400 });
  }
  const nameless = rows.find((r) => r.custom && !r.removed && !String(r.label || "").trim());
  if (nameless) {
    throw Object.assign(new Error("A new parameter needs a name"), { status: 400 });
  }
  await saveRxParameterOverrides(db, {
    patientId: visit.patient_id,
    visitDate: visit.visit_date,
    rows,
    actor,
  });
  if (station === "mo") {
    await holdForFirstWriter(visitId, editorId, db);
    await recordTableVitals(
      {
        visitId,
        patientId: visit.patient_id,
        visitDate: visit.visit_date,
        rows,
        actorId: editorId,
      },
      db,
    );
  }
  return getStationRxParameters(visitId, db, { station, editorId });
}

export async function saveStationRxParameterOrder(
  visitId,
  keys,
  actor,
  db = pool,
  { station = "doctor", editorId = null } = {},
) {
  const visit = await visitContext(db, visitId, station, editorId);
  await savePatientRxParameterOrder(db, {
    patientId: visit.patient_id,
    keys: [...new Set(keys)],
    actor,
  });
  return getStationRxParameters(visitId, db, { station, editorId });
}

const summaryText = (raw) => {
  if (!raw) return null;
  if (typeof raw === "object") return raw.body || null;
  return String(raw);
};

export async function getStationVisitSummary(visitId, db = pool, { station = "doctor" } = {}) {
  const visit = await visitContext(db, visitId, station);
  if (!visit.appointment_id) return { text: null, canGenerate: false };
  const { rows } = await db.query(`SELECT post_visit_summary FROM appointments WHERE id = $1`, [
    visit.appointment_id,
  ]);
  return { text: summaryText(rows[0]?.post_visit_summary), canGenerate: !visit.notWithChief };
}

export async function generateStationVisitSummary(visitId, db = pool, { station = "doctor" } = {}) {
  const visit = await visitContext(db, visitId, station);
  refuseIfNotWithChief(visit);
  if (!visit.appointment_id) {
    throw Object.assign(new Error("This visit has no appointment to summarise"), { status: 409 });
  }
  const payload = await buildVisitPayloadFromDb(visit.patient_id, {
    appointmentId: visit.appointment_id,
  });
  const { body } = await generatePatientSummary(payload);
  await savePatientSummaryText(visit.appointment_id, body, db);
  return { text: body, canGenerate: !visit.notWithChief };
}
