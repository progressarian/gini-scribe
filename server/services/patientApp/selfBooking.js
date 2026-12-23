// The patient app's "book it yourself" flow, for patients who missed a visit.
//
// Who may book: a patient with nothing booked ahead whose last visit was missed
// (no-show, or the day passed without being seen) or whose follow-up date has
// passed. Everyone else keeps the request flow (serviceRequests.js).
//
// What they may book: only the doctor's "App (missed)" places from Slot settings
// (cap_app), from BOOKING_LEAD_DAYS + 1 days ahead, for BOOKING_WINDOW_DAYS. The
// app's places are a pool of their own — see shared/slotCapacity.js.
//
// No overbooking: the booking takes a transaction-scoped advisory lock on the
// place, re-reads the day inside it and only then books through the /ghm
// handler, which re-checks the same number. Two patients on the last place are
// serialised; the second sees it gone and gets 409 slot_taken. The lock is
// transaction-scoped because the database is reached through a transaction
// pooler, where a session lock would leak to other requests.
import pool from "../../config/db.js";
import { IST_TODAY } from "../ghmDayWindow.js";
import { LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { APP_SELF_SOURCE } from "../../../shared/slotCapacity.js";
import {
  ATTENDED,
  BOOKING_LEAD_DAYS,
  appSlotsOf,
  bookingWindow,
  datesIn,
  missedReason,
} from "../../../shared/appSelfBooking.js";
import { indiaToday } from "../billing/categoryResolver.js";
import { longDay } from "../giniflow/dailyLimits.js";
import { bookableDoctors, daysAcrossDates, getDoctorDayView } from "../availability.js";
import { appCapsReady } from "../slots/readiness.js";
import { runHandler } from "../../utils/runHandler.js";
import { createGhmAppointment } from "../../routes/ghm-appointments.js";
import { bookedAppointment, lastVisit } from "./nextVisit.js";
import { notifyPatient } from "./notifications.js";

const APP_ACTOR = "Patient (app)";

// Each booking holds one connection for its lock while the /ghm handler takes
// more from the same pool (max 15). Without a ceiling, a burst of bookers all
// waiting on locks could leave the one holding a lock with no connection to
// finish on. Four at a time keeps the worst case well inside the pool.
const MAX_CONCURRENT = 4;
let running = 0;
const waiting = [];
async function limited(work) {
  if (running >= MAX_CONCURRENT) await new Promise((go) => waiting.push(go));
  else running += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

const fail = (status, message, code) => Object.assign(new Error(message), { status, code });

const openPlaces = (day) => appSlotsOf(day).reduce((n, s) => n + s.places_left, 0);

async function latestPastAppointment(patientId, db) {
  const { rows } = await db.query(
    `SELECT a.id, a.appointment_date::text AS date, a.doctor_name,
            LOWER(COALESCE(a.status, '')) AS status
       FROM appointments a
      WHERE a.patient_id = $1
        AND a.appointment_date < ${IST_TODAY}
        AND COALESCE(a.status, '') <> 'cancelled'
        AND COALESCE(a.booking_status, '') <> 'cancelled'
        AND a.doctor_name IS DISTINCT FROM $2
      ORDER BY a.appointment_date DESC, a.id DESC
      LIMIT 1`,
    [patientId, LAB_ONLY_DOCTOR],
  );
  return rows[0] ?? null;
}

export async function eligibilityFor(patientId, db = pool) {
  const today = indiaToday();
  const [upcoming, latest, lastSeen] = await Promise.all([
    bookedAppointment(patientId, db),
    latestPastAppointment(patientId, db),
    lastVisit(patientId, db),
  ]);
  return {
    ...missedReason({ upcoming, latest, lastSeen, today }),
    today,
    missed_date: latest && !ATTENDED.includes(latest.status) ? latest.date : null,
    follow_up_date: lastSeen?.follow_up_date ?? null,
    last_doctor_name: lastSeen?.doctor_name ?? latest?.doctor_name ?? null,
  };
}

// Doctors with an app number anywhere in their schedule — a cheap cut before
// the per-day work, which costs several queries a doctor.
async function doctorsWithAppPlaces(today, db) {
  if (!(await appCapsReady(db))) return [];
  const { rows } = await db.query(
    `SELECT t.doctor_id FROM doctor_slot_templates t
      WHERE t.status = 'active'
        AND (EXISTS (SELECT 1 FROM doctor_slot_template_hours h
                      WHERE h.template_id = t.id AND h.cap_app > 0)
          OR EXISTS (SELECT 1 FROM doctor_slot_template_slot_caps c
                      WHERE c.template_id = t.id AND c.cap_app > 0))
     UNION
     SELECT doctor_id FROM doctor_slot_date_caps WHERE cap_app > 0 AND slot_date > $1::date`,
    [today],
  );
  const ids = new Set(rows.map((r) => r.doctor_id));
  return (await bookableDoctors({ client: db })).filter((d) => ids.has(d.id));
}

async function openDaysOf(doctor, window, db) {
  const dates = datesIn(window);
  const dayOf = await daysAcrossDates(doctor, dates, { client: db });
  return dates
    .map((date) => ({ date, places_left: openPlaces(dayOf(date)) }))
    .filter((d) => d.places_left > 0);
}

const sameDoctor = (doctor, name) =>
  !!name && doctor.names.some((n) => n.trim().toLowerCase() === String(name).trim().toLowerCase());

export async function selfBookingFor(patientId, db = pool) {
  const eligibility = await eligibilityFor(patientId, db);
  const window = bookingWindow(eligibility.today);
  const base = {
    eligible: eligibility.eligible,
    reason: eligibility.reason,
    missed_date: eligibility.missed_date,
    follow_up_date: eligibility.follow_up_date,
    window,
    lead_days: BOOKING_LEAD_DAYS,
    doctors: [],
    default_doctor_id: null,
  };
  if (!eligibility.eligible) return base;
  const candidates = await doctorsWithAppPlaces(eligibility.today, db);
  const doctors = [];
  for (const doctor of candidates) {
    const days = await openDaysOf(doctor, window, db);
    if (days.length)
      doctors.push({
        id: doctor.id,
        name: doctor.name,
        specialty: doctor.specialty || null,
        first_date: days[0].date,
        open_days: days.length,
      });
  }
  // Nothing to offer is "not eligible" to the app: it hides the button instead
  // of opening a flow that ends on an empty list.
  if (!doctors.length) return { ...base, eligible: false, reason: "no_places" };
  const last = candidates.find((d) => sameDoctor(d, eligibility.last_doctor_name));
  return {
    ...base,
    doctors,
    default_doctor_id: doctors.some((d) => d.id === last?.id) ? last.id : null,
  };
}

async function appDoctor(doctorId, today, db) {
  const doctor = (await doctorsWithAppPlaces(today, db)).find((d) => d.id === Number(doctorId));
  if (!doctor) throw fail(404, "This doctor is not open for app booking.", "doctor_unavailable");
  return doctor;
}

const assertEligible = (eligibility) => {
  if (eligibility.eligible) return;
  if (eligibility.reason === "has_upcoming")
    throw fail(409, "You already have a visit booked.", "already_booked");
  throw fail(409, "App booking is not open for you right now.", "not_eligible");
};

const assertInWindow = (date, window) => {
  if (date < window.from || date > window.to)
    throw fail(400, "Choose one of the dates shown.", "date_out_of_window");
};

export async function daysFor(patientId, doctorId, db = pool) {
  const eligibility = await eligibilityFor(patientId, db);
  assertEligible(eligibility);
  const window = bookingWindow(eligibility.today);
  const doctor = await appDoctor(doctorId, eligibility.today, db);
  return { doctor_id: doctor.id, window, days: await openDaysOf(doctor, window, db) };
}

export async function slotsFor(patientId, doctorId, date, db = pool) {
  const eligibility = await eligibilityFor(patientId, db);
  assertEligible(eligibility);
  assertInWindow(date, bookingWindow(eligibility.today));
  const doctor = await appDoctor(doctorId, eligibility.today, db);
  const day = await getDoctorDayView(doctor.id, date, { client: db });
  return { doctor_id: doctor.id, date, slots: appSlotsOf(day) };
}

async function inTransaction(db, work) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '10s'");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

const lock = (client, key) =>
  client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`app-self:${key}`]);

// The /ghm handler finds the chart by File No. A patient without one, or whose
// File No leads to another chart, would be booked onto the wrong record, so they
// are sent to the desk instead.
async function chartOf(patientId, db) {
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.file_no, p.phone,
            (SELECT o.id FROM patients o WHERE o.file_no = p.file_no LIMIT 1) AS file_owner
       FROM patients p WHERE p.id = $1`,
    [patientId],
  );
  const chart = rows[0];
  if (!chart?.file_no || chart.file_owner !== chart.id)
    throw fail(409, "We could not book this in the app. Please call the hospital.", "not_booked");
  return chart;
}

const GHM_CODES = {
  slot_full: [409, "That time was just booked. Choose another time.", "slot_taken"],
  doctor_unavailable: [409, "That time is no longer open. Choose another time.", "slot_taken"],
  duplicate_booking: [409, "You already have a visit booked that day.", "already_booked"],
  already_visited: [409, "You already have a visit booked that day.", "already_booked"],
};

const fromGhm = (e) => {
  if (!e.status || e.status >= 500) return e;
  const known = GHM_CODES[e.body?.code] || GHM_CODES[e.body?.error];
  return known
    ? fail(...known)
    : fail(409, "We could not book this in the app. Please call the hospital.", "not_booked");
};

const bookOnGhm = (req, chart, doctor, { date, time_slot }) =>
  runHandler(createGhmAppointment, {
    ...req,
    appSelfBooking: true,
    params: {},
    body: {
      patient_name: chart.name,
      file_no: chart.file_no,
      phone: chart.phone || undefined,
      doctor_name: doctor.name,
      appointment_date: date,
      time_slot,
      visit_type: "Follow-Up",
      appointment_type: "Physical",
      booking_source: APP_SELF_SOURCE,
      booked_by_name: APP_ACTOR,
      notes: "Booked by the patient in the app after a missed visit.",
    },
    doctor: { doctor_id: null, short_name: APP_ACTOR, doctor_name: APP_ACTOR, role: null },
  }).catch((e) => {
    throw fromGhm(e);
  });

export async function bookSelf(req, patientId, { doctor_id, date, time_slot }, db = pool) {
  const booked = await limited(() =>
    inTransaction(db, async (client) => {
      // Patient first, then place: two taps (or two phones) from one patient
      // queue behind each other and the second finds a visit already booked.
      await lock(client, `patient:${patientId}`);
      const eligibility = await eligibilityFor(patientId, client);
      assertEligible(eligibility);
      assertInWindow(date, bookingWindow(eligibility.today));
      const doctor = await appDoctor(doctor_id, eligibility.today, client);
      await lock(client, `${doctor.id}|${date}|${time_slot}`);
      const day = await getDoctorDayView(doctor.id, date, { client });
      const slot = appSlotsOf(day).find((s) => s.time_slot === time_slot);
      if (!slot) throw fail(409, "That time is no longer open. Choose another time.", "slot_taken");
      if (slot.places_left <= 0)
        throw fail(409, "That time was just booked. Choose another time.", "slot_taken");
      const chart = await chartOf(patientId, client);
      const row = await bookOnGhm(req, chart, doctor, { date, time_slot });
      return {
        id: row.id,
        date,
        time_slot: row.time_slot,
        doctor_id: doctor.id,
        doctor_name: row.doctor_name,
      };
    }),
  );
  notifyPatient(patientId, {
    kind: "self_booking",
    title: "Your visit is booked",
    message: `Your visit with ${booked.doctor_name} is booked on ${longDay(booked.date)} at ${booked.time_slot}.`,
    pushText: "Your visit is booked. Open the app to see the details.",
    data: { appointmentId: booked.id },
  }).catch((e) => console.warn("[self booking] could not notify:", e.message));
  return { appointment: booked };
}
