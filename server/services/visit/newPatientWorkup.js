import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { sqlKey } from "../../../shared/directConsult.js";
import { savePatientAllergy } from "../patientAllergy.js";
import { columnReady, tableReady } from "../slots/readiness.js";
import { withoutHiddenHistory } from "../../../shared/newPatientWorkup.js";

export const workupReady = tableReady("new_patient_workups");
const walkinWorkupReady = columnReady("new_patient_workups", "giniflow_visit_id");

const flaggedDoctorSql = (alias) => `EXISTS (
  SELECT 1 FROM doctors wd
   WHERE wd.new_patient_workup
     AND COALESCE(wd.is_active, TRUE)
     AND (wd.id = ${alias}.doctor_id
          OR (${sqlKey(`${alias}.doctor_name`)} <> ''
              AND ${sqlKey(`${alias}.doctor_name`)} IN (${sqlKey("wd.name")}, ${sqlKey("wd.short_name")})))
)`;

const cameBeforeSql = (alias, day) => `EXISTS (
  SELECT 1 FROM appointments pa
   WHERE pa.patient_id = ${alias}.patient_id
     AND pa.appointment_date < ${alias}.${day}
     AND pa.status = 'completed'
)`;

const hasEarlierWorkupSql = (alias, day, walkins) => `EXISTS (
  SELECT 1 FROM new_patient_workups ew
    LEFT JOIN appointments ea ON ea.id = ew.appointment_id
    ${walkins ? "LEFT JOIN giniflow_visits ev ON ev.id = ew.giniflow_visit_id" : ""}
   WHERE ew.patient_id = ${alias}.patient_id
     AND ${walkins ? "COALESCE(ea.appointment_date, ev.visit_date)" : "ea.appointment_date"} < ${alias}.${day}
)`;

const workupSelect = (walkins) => `
  SELECT w.id, w.appointment_id, w.patient_id, w.history, w.exam,
         w.created_at, w.updated_at::text AS version,
         ${walkins ? "w.giniflow_visit_id" : "NULL::uuid"} AS visit_id,
         ${walkins ? "COALESCE(a.appointment_date, v.visit_date)" : "a.appointment_date"}::text AS visit_date,
         pd.name AS prepared_by, ud.name AS updated_by
    FROM new_patient_workups w
    LEFT JOIN appointments a ON a.id = w.appointment_id
    ${walkins ? "LEFT JOIN giniflow_visits v ON v.id = w.giniflow_visit_id" : ""}
    LEFT JOIN doctors pd ON pd.id = w.prepared_by_doctor_id
    LEFT JOIN doctors ud ON ud.id = w.updated_by_doctor_id`;

const appointmentContext = async (appointmentId, walkins, db) =>
  (
    await db.query(
      `SELECT a.patient_id,
              (appointment_is_new_type(a.visit_type)
                OR NOT ${cameBeforeSql("a", "appointment_date")}) AS is_new,
              a.appointment_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS is_today,
              ${flaggedDoctorSql("a")} AS doctor_flagged,
              ${hasEarlierWorkupSql("a", "appointment_date", walkins)} AS has_earlier_workup
         FROM appointments a
        WHERE a.id = $1`,
      [appointmentId],
    )
  ).rows[0];

const walkinContext = async (visitId, db) =>
  (
    await db.query(
      `SELECT v.patient_id,
              (COALESCE(v.visit_type_id, '') LIKE 'NEW%'
                OR NOT (${cameBeforeSql("v", "visit_date")}
                        OR EXISTS (SELECT 1 FROM giniflow_visits pv
                                    WHERE pv.patient_id = v.patient_id
                                      AND pv.visit_date < v.visit_date
                                      AND pv.current_status = 'exited'))) AS is_new,
              v.visit_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS is_today,
              EXISTS (SELECT 1 FROM doctors wd
                       WHERE wd.id = v.assigned_doctor_id
                         AND wd.new_patient_workup
                         AND COALESCE(wd.is_active, TRUE)) AS doctor_flagged,
              ${hasEarlierWorkupSql("v", "visit_date", true)} AS has_earlier_workup
         FROM giniflow_visits v
        WHERE v.id = $1`,
      [visitId],
    )
  ).rows[0];

const floorVisit = async (visitId, db) =>
  (
    await db.query(`SELECT id, patient_id, appointment_id FROM giniflow_visits WHERE id = $1`, [
      visitId,
    ])
  ).rows[0];

const visitOfAppointment = async (appointmentId, db) =>
  (
    await db.query(
      `SELECT id FROM giniflow_visits WHERE appointment_id = $1
        ORDER BY visit_date DESC, created_at DESC LIMIT 1`,
      [appointmentId],
    )
  ).rows[0]?.id ?? null;

async function workupContext({ appointmentId = null, visitId = null }, db) {
  const walkins = await walkinWorkupReady();
  const visit = visitId ? await floorVisit(visitId, db) : null;
  if (visitId && !visit) return null;
  const appointment = appointmentId ?? visit?.appointment_id ?? null;
  if (!appointment && !walkins)
    return { patient_id: visit.patient_id, applies: false, editable: false, needs_migration: true };
  const ctx = appointment
    ? await appointmentContext(appointment, walkins, db)
    : await walkinContext(visit.id, db);
  if (!ctx || (visit && visit.patient_id !== ctx.patient_id)) return null;
  const applies = ctx.is_new && ctx.doctor_flagged && !ctx.has_earlier_workup;
  return {
    ...ctx,
    appointment_id: appointment,
    visit_id: walkins ? (visit?.id ?? (await visitOfAppointment(appointment, db))) : null,
    applies,
    editable: applies && ctx.is_today,
  };
}

const workupFor = async (ctx, db, lock = false) => {
  const walkins = await walkinWorkupReady();
  const { rows } = await db.query(
    `${workupSelect(walkins)}
      WHERE w.appointment_id = $1::int
         ${walkins ? "OR (w.appointment_id IS NULL AND w.giniflow_visit_id = $2::uuid)" : ""}
      ORDER BY w.appointment_id NULLS LAST
      LIMIT 1 ${lock ? "FOR UPDATE OF w" : ""}`,
    walkins ? [ctx.appointment_id, ctx.visit_id] : [ctx.appointment_id],
  );
  return rows[0] || null;
};

const earliestWorkup = async (patientId, exceptId, db) =>
  (
    await db.query(
      `${workupSelect(await walkinWorkupReady())}
        WHERE w.patient_id = $1 AND w.id IS DISTINCT FROM $2::int
        ORDER BY visit_date, w.created_at
        LIMIT 1`,
      [patientId, exceptId ?? null],
    )
  ).rows[0] || null;

const patientAllergy = async (patientId, db) =>
  (await db.query(`SELECT allergy_status, allergy_note FROM patients WHERE id = $1`, [patientId]))
    .rows[0] || null;

const requireOwnVisit = async (patientId, target, db) => {
  const ctx = await workupContext(target, db);
  if (!ctx || ctx.patient_id !== patientId) throw httpError(404, "That visit isn't this patient's");
  return ctx;
};

export async function getWorkup(patientId, target = {}, db = pool) {
  if (!(await workupReady()))
    return {
      applies: false,
      editable: false,
      workup: null,
      earlier: null,
      allergy: await patientAllergy(patientId, db),
    };
  const ctx =
    target.appointmentId || target.visitId ? await requireOwnVisit(patientId, target, db) : null;
  const workup = ctx ? await workupFor(ctx, db) : null;
  const [earlier, allergy] = await Promise.all([
    earliestWorkup(patientId, workup?.id, db),
    patientAllergy(patientId, db),
  ]);
  return {
    applies: !!ctx?.applies,
    editable: !!ctx?.editable,
    workup,
    earlier,
    allergy,
  };
}

const blank = (v) => v == null || (typeof v === "string" && v.trim() === "");

function compact(value) {
  if (Array.isArray(value) || value === null || typeof value !== "object") return value;
  const out = {};
  for (const [key, inner] of Object.entries(value)) {
    const kept = compact(inner);
    if (blank(kept)) continue;
    if (typeof kept === "object" && !Object.keys(kept).length) continue;
    out[key] = typeof kept === "string" ? kept.trim() : kept;
  }
  return out;
}

const NEEDS_MIGRATION =
  "The History & Examination form needs a database update first. Ask an administrator to run its migration.";

const refusal = (ctx) => {
  if (ctx.needs_migration) return NEEDS_MIGRATION;
  if (!ctx.is_new || ctx.has_earlier_workup)
    return "The History & Examination form is only for a patient's first visit";
  if (!ctx.doctor_flagged) return "This doctor doesn't use the new-patient History & Examination";
  if (!ctx.is_today) return "This visit's workup can only be changed on the day of the visit";
  return null;
};

export async function saveWorkup(patientId, body, actorId, db = pool) {
  if (!(await workupReady())) throw httpError(409, NEEDS_MIGRATION, { code: "workup_locked" });
  const { expected_updated_at: expected } = body;
  const target = { appointmentId: body.appointment_id, visitId: body.visit_id };
  const history = compact(withoutHiddenHistory(body.history || {}));
  const exam = compact(body.exam || {});
  try {
    return await inTransaction(async (client) => {
      const correcting = body.correction === true;
      const ctx = await requireOwnVisit(patientId, target, client);
      const refused = correcting ? null : refusal(ctx);
      if (refused) throw httpError(409, refused, { code: "workup_locked" });

      const current = await workupFor(ctx, client, true);
      if (correcting && !current)
        throw httpError(409, "There is no saved History & Examination on that visit to correct", {
          code: "workup_locked",
        });
      if (current && current.version !== expected) {
        throw httpError(
          409,
          `${current.updated_by || current.prepared_by || "Someone"} changed this workup since you opened it. Reload to see their version.`,
          { code: "workup_stale" },
        );
      }

      if (current) {
        await client.query(
          `UPDATE new_patient_workups
              SET history = $2, exam = $3, updated_by_doctor_id = $4, updated_at = clock_timestamp(),
                  appointment_id = COALESCE(appointment_id, $5::int)
            WHERE id = $1`,
          [current.id, history, exam, actorId, ctx.appointment_id],
        );
        if (correcting)
          await client.query(
            `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
             VALUES ($1, 'new_patient_workup.correct', 'patient', $2, $3)`,
            [
              actorId,
              patientId,
              JSON.stringify({
                appointmentId: ctx.appointment_id,
                visitId: ctx.visit_id,
                workupId: current.id,
                previousVersion: current.version,
                previous: { history: current.history, exam: current.exam },
              }),
            ],
          );
      } else {
        const linkVisit = ctx.visit_id != null;
        await client.query(
          `INSERT INTO new_patient_workups
             (appointment_id, patient_id, history, exam, prepared_by_doctor_id,
              updated_by_doctor_id${linkVisit ? ", giniflow_visit_id" : ""})
           VALUES ($1, $2, $3, $4, $5, $5${linkVisit ? ", $6" : ""})`,
          [
            ctx.appointment_id,
            patientId,
            history,
            exam,
            actorId,
            ...(linkVisit ? [ctx.visit_id] : []),
          ],
        );
      }
      if (body.allergy?.status)
        await savePatientAllergy(
          patientId,
          { status: body.allergy.status, note: body.allergy.note, actorId },
          client,
        );
      return {
        workup: await workupFor(ctx, client),
        allergy: await patientAllergy(patientId, client),
      };
    }, db);
  } catch (e) {
    if (e.code === "23505")
      throw httpError(409, "Someone else started this workup at the same time. Reload to see it.", {
        code: "workup_stale",
      });
    throw e;
  }
}

export async function workupForPrint(target, patientId, db = pool) {
  if (!(target.appointmentId || target.visitId) || !(await workupReady())) return null;
  const ctx = await workupContext(target, db);
  if (!ctx?.applies || ctx.patient_id !== patientId) return null;
  const [row, allergy] = await Promise.all([workupFor(ctx, db), patientAllergy(patientId, db)]);
  return row ? { history: row.history, exam: row.exam, allergy } : null;
}
