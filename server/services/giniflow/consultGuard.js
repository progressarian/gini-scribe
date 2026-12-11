import pool from "../../config/db.js";
import { handleError } from "../../utils/errorHandler.js";
import { healthrayConsult } from "../healthray/consultSync.js";
import { healthrayIdOf } from "./consultPrivacy.js";
import { consultsReady } from "./visitConsults.js";
import { IST_TODAY } from "./istDay.js";

export const TWO_DOCTOR_REFUSAL = {
  error:
    "Two doctors are seeing this patient today — make this change at that doctor's Gini Flow station",
  code: "two_doctor_visit",
};

export async function twoDoctorVisit(db, patientId, { date = null, started = false } = {}) {
  if (!patientId || !(await consultsReady(db))) return false;
  const { rowCount } = await db.query(
    `SELECT 1 FROM giniflow_visits v
       JOIN giniflow_visit_consults c ON c.visit_id = v.id
      WHERE v.patient_id = $1 AND (v.visit_date = ${IST_TODAY} OR v.visit_date = $2::date)
      GROUP BY v.id
     HAVING COUNT(*) = 2
        AND (NOT $3::boolean OR bool_or(c.status <> 'waiting' OR c.starting_medicines IS NOT NULL))`,
    [patientId, date, started],
  );
  return rowCount > 0;
}

export async function pairPrescription(db, doc) {
  if (doc.doc_type !== "prescription" || !doc.patient_id) return null;
  const healthrayId = healthrayIdOf(doc);
  if (healthrayId && (await healthrayConsult(db, doc.patient_id, healthrayId)))
    return { healthrayId };
  const date = doc.doc_date || null;
  return (await twoDoctorVisit(db, doc.patient_id, { date, started: true }))
    ? { healthrayId: null }
    : null;
}

const refuseWhen = (applies, patientOf, options) => async (req, res, next) => {
  try {
    if (!applies(req)) return next();
    if (await twoDoctorVisit(pool, await patientOf(req), options))
      return res.status(409).json(TWO_DOCTOR_REFUSAL);
    next();
  } catch (e) {
    handleError(res, e, "Two doctor visit");
  }
};

const always = () => true;
const numericId = (value) => (/^\d+$/.test(value || "") ? Number(value) : null);
const patientIn = (param) => (req) => numericId(req.params[param]);

const patientOfAppointment = async (req) => {
  const id = numericId(req.params.id);
  if (!id) return null;
  const { rows } = await pool.query(`SELECT patient_id FROM appointments WHERE id = $1`, [id]);
  return rows[0]?.patient_id ?? null;
};

const anyOf =
  (...fields) =>
  ({ body }) =>
    fields.some((field) => (Array.isArray(body?.[field]) ? body[field].length : body?.[field]));

export const oneDoctorVisit = refuseWhen(always, patientIn("patientId"));

export const oneDoctorImport = refuseWhen(
  anyOf("medications", "stopMeds", "follow_up_with"),
  patientIn("patientId"),
);

export const oneDoctorHistory = refuseWhen(anyOf("medications"), patientIn("id"), {
  started: true,
});

export const oneDoctorPrep = refuseWhen(
  anyOf("medications", "stopped_medications"),
  patientOfAppointment,
  { started: true },
);

export const oneDoctorFinish = refuseWhen(
  (req) => req.body?.status === "seen",
  patientOfAppointment,
);
