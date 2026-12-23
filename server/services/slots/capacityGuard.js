import pool from "../../config/db.js";
import {
  APP_TYPE,
  appPlacesLeft,
  isWithin3VisitType,
  overLimitFor,
  patientTypeOf,
  patientTypeSql,
  PATIENT_TYPE_LABELS,
} from "../../../shared/slotCapacity.js";
import { DONE_OR_INPROGRESS, isSlotAvailable } from "../availability.js";

const istToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const isDone = (status) => DONE_OR_INPROGRESS.includes(String(status || "").toLowerCase());

const dayOf = (date) => String(date || "").slice(0, 10);

const doctorIdOf = async (name, client) =>
  name
    ? ((await client.query("SELECT resolve_doctor_id($1) AS id", [name])).rows[0]?.id ?? null)
    : null;

export const slotFullResponse = (full) => {
  const type = full.patient_type ? PATIENT_TYPE_LABELS[full.patient_type].toLowerCase() : null;
  return {
    error: type
      ? `${full.slot_label} is full for ${type} patients (${full.count} of ${full.limit} booked). Choose another slot.`
      : `${full.slot_label} is full. Choose another slot.`,
    code: "slot_full",
    detail: full,
  };
};

export async function slotFullFor(
  {
    doctorId,
    doctorName,
    date,
    slot,
    patientId,
    fileNo,
    walkin,
    visitType,
    appointmentId,
    appSelf = false,
  },
  { client = pool } = {},
) {
  const day = dayOf(date);
  if (!day || !String(slot || "").trim() || day < istToday()) return null;
  const id = doctorId || (await doctorIdOf(doctorName, client));
  if (!id) return null;
  const verdict = await isSlotAvailable(id, day, slot, { client });
  const slotLabel = verdict.slot_label || slot;
  if (appointmentId && (await slotOfAppointment(appointmentId, id, day, { client })) === slotLabel)
    return null;
  if (verdict.reason === "full") return { slot_label: slotLabel, patient_type: null };
  // A patient booking for themselves in the app draws only on the app's own
  // places, where a blank number means none — the opposite of the desk limits.
  if (appSelf)
    return appPlacesLeft(verdict) > 0
      ? null
      : {
          slot_label: slotLabel,
          patient_type: APP_TYPE,
          limit: verdict.caps?.[APP_TYPE] ?? 0,
          count: verdict.counts?.[APP_TYPE] ?? 0,
        };
  if (!verdict.caps) return null;
  const type = await patientTypeFor(
    { patientId, fileNo, date: day, walkin, visitType },
    { client },
  );
  const over = overLimitFor(verdict, type);
  return over && { slot_label: slotLabel, ...over };
}

const PLACE_KEYS = ["appointment_date", "time_slot", "doctor_name"];

export async function slotFullAfterChange(appointmentId, changes, { client = pool } = {}) {
  if (![...PLACE_KEYS, "status"].some((k) => changes[k] !== undefined)) return null;
  const { rows } = await client.query(
    `SELECT appointment_date::text AS appointment_date, time_slot, doctor_name, status,
            patient_id, file_no, is_walkin, visit_type
       FROM appointments WHERE id = $1`,
    [appointmentId],
  );
  const before = rows[0];
  if (!before) return null;
  const after = { ...before };
  for (const k of [...PLACE_KEYS, "status", "visit_type"])
    if (changes[k] !== undefined) after[k] = changes[k] === "" ? null : changes[k];
  const wasHeld = !["cancelled", "no_show"].includes(String(before.status || "").toLowerCase());
  const samePlace = PLACE_KEYS.every((k) => (after[k] ?? null) === (before[k] ?? null));
  if (isDone(after.status) || (samePlace && wasHeld)) return null;
  return slotFullFor(
    {
      doctorName: after.doctor_name,
      date: after.appointment_date,
      slot: after.time_slot,
      patientId: after.patient_id,
      fileNo: after.file_no,
      walkin: after.is_walkin,
      visitType: after.visit_type,
      appointmentId,
    },
    { client },
  );
}

export async function patientTypeFor(
  { patientId, fileNo, date, walkin, visitType, appointmentId },
  { client = pool } = {},
) {
  if (appointmentId) {
    const { rows } = await client.query(
      `SELECT ${patientTypeSql("a")} AS t FROM appointments a WHERE a.id = $1`,
      [appointmentId],
    );
    if (rows[0]) return rows[0].t;
  }
  if (walkin) return "walkin";
  if (isWithin3VisitType(visitType)) return "within3";
  let id = Number(patientId) > 0 ? Number(patientId) : null;
  if (!id && fileNo)
    id =
      (
        await client.query("SELECT id FROM patients WHERE file_no = $1 ORDER BY id DESC LIMIT 1", [
          fileNo,
        ])
      ).rows[0]?.id ?? null;
  if (!id) return patientTypeOf({ patient_id: null, visit_type: visitType });
  const { rows } = await client.query(
    "SELECT appointment_patient_came_before($1, $2::date) AS came",
    [id, date],
  );
  return rows[0].came ? "followup" : "new";
}

export async function slotOfAppointment(appointmentId, doctorId, date, { client = pool } = {}) {
  const { rows } = await client.query(
    `SELECT appointment_date::text AS date, time_slot, resolve_doctor_id(doctor_name) AS doctor_id
       FROM appointments WHERE id = $1 AND COALESCE(status, '') NOT IN ('cancelled', 'no_show')`,
    [appointmentId],
  );
  const a = rows[0];
  if (!a || a.doctor_id !== doctorId || a.date !== date || !a.time_slot) return null;
  return (await isSlotAvailable(doctorId, date, a.time_slot, { client })).slot_label || null;
}
