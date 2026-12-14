// "Confirm visit" from the patient app. The visit being confirmed is read here
// from nextVisitFor, never taken from the app, so a stale screen cannot confirm
// a date that has already moved.
import pool from "../../config/db.js";
import { nextVisitFor } from "./nextVisit.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

const COLUMNS = `visit_date::text AS visit_date, visit_slot, doctor_name, confirmed_at`;

export async function confirmVisit(patientId, db = pool) {
  const next = await nextVisitFor(patientId, db);
  const appt = next.appointment;
  if (!appt?.date || appt.overdue) throw fail(409, "There is no upcoming visit to confirm.");
  // The first tap is the one staff plan around; tapping again keeps that time.
  const { rows } = await db.query(
    `INSERT INTO app_visit_confirmations
       (patient_id, appointment_id, visit_date, visit_slot, doctor_name)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (patient_id, visit_date) DO UPDATE SET visit_date = EXCLUDED.visit_date
     RETURNING ${COLUMNS}`,
    [patientId, appt.id ?? null, appt.date, appt.slot ?? null, appt.doctor_name ?? null],
  );
  return rows[0];
}

export async function confirmationFor(patientId, visitDate, db = pool) {
  if (!visitDate) return null;
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM app_visit_confirmations WHERE patient_id = $1 AND visit_date = $2`,
    [patientId, visitDate],
  );
  return rows[0] ?? null;
}

// /ghm reads this table on every day list. Until the migration has run there,
// the list must keep working, so callers check this (cached) before joining it.
const READY_TTL_MS = 5 * 60 * 1000;
let ready = { value: false, at: 0 };

export async function confirmationsReady(db = pool) {
  if (ready.value || Date.now() - ready.at < READY_TTL_MS) return ready.value;
  const { rows } = await db.query(
    `SELECT to_regclass('app_visit_confirmations') IS NOT NULL AS ok`,
  );
  ready = { value: rows[0].ok, at: Date.now() };
  return ready.value;
}
