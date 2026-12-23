import pool from "../../config/db.js";
import { overLimitFor, PATIENT_TYPES } from "../../../shared/slotCapacity.js";
import { daysAcrossDates, resolveDoctor } from "../availability.js";
import { addDays, assertRange } from "../giniflow/dailyLimits.js";
import { patientTypeFor } from "./capacityGuard.js";

const HIDDEN_REASONS = ["break", "not_working"];
const sum = (values) => values.reduce((total, n) => total + n, 0);

const placesOf = (slot) => {
  if (slot.capacity != null) return { total: slot.capacity, booked: slot.booked || 0 };
  const limited = PATIENT_TYPES.map((t) => [t, slot.caps?.[t]]).filter(([, cap]) => cap != null);
  if (!limited.length) return { total: null, booked: slot.booked || 0 };
  return {
    total: sum(limited.map(([, cap]) => cap)),
    booked: sum(limited.map(([type]) => slot.counts?.[type] ?? 0)),
  };
};

export function summariseDay({ slots, unreadable = 0 }, patientType) {
  const working = slots.filter((s) => !s.blocked_by || s.blocked_by === "full");
  const places = working.map(placesOf);
  const limited = places.length > 0 && places.every((p) => p.total != null);
  const blocked = slots.find((s) => s.blocked_by && !HIDDEN_REASONS.includes(s.blocked_by));
  return {
    booked: limited ? sum(places.map((p) => p.booked)) : sum(slots.map((s) => s.booked || 0)),
    total: limited ? sum(places.map((p) => p.total)) : null,
    open_slots: working.filter((s) => s.available && !overLimitFor(s, patientType)).length,
    untimed: unreadable,
    closed: working.length ? null : blocked?.blocked_by || "not_working",
  };
}

const datesBetween = (from, to) => {
  const dates = [];
  for (let day = from; day <= to; day = addDays(day, 1)) dates.push(day);
  return dates;
};

export async function doctorMonth(
  { doctorName, from, to, fileNo = null, visitType = null },
  { client = pool } = {},
) {
  assertRange(from, to);
  const { rows } = await client.query("SELECT resolve_doctor_id($1) AS id", [doctorName]);
  const doctor = rows[0]?.id ? await resolveDoctor(rows[0].id, { client }) : null;
  if (!doctor) return { resolved: false, days: {} };
  const dates = datesBetween(from, to);
  const [dayOf, patientType] = await Promise.all([
    daysAcrossDates(doctor, dates, { client }),
    patientTypeFor({ fileNo, visitType, date: from }, { client }),
  ]);
  return {
    resolved: true,
    patient_type: patientType,
    days: Object.fromEntries(dates.map((d) => [d, summariseDay(dayOf(d), patientType)])),
  };
}
