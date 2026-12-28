// The patient app's "Next appointment" card and pre-visit lab booking.
//
// Which date is "the next visit":
//   1. a booked upcoming appointment (has a row on/after today) wins, with its slot;
//   2. else the preferred date + slot set on the /ghm sheet, if still ahead;
//   3. else the doctor's follow-up date (ownFu — the same expression /ghm uses).
// The doctor's follow-up date is always returned too, so the app can show it
// struck through when the patient's booked/preferred day differs.
//
// Tests "for the next visit" are the doctor's Gini Flow orders with urgency
// next_visit that haven't been drawn yet. The app prices them (and anything the
// patient adds) with the counter's billing master for the patient's category,
// then applies the single best app offer (appOffers.js). Prices sent by the
// client are never trusted — every quote and order is re-priced here.
import pool from "../../config/db.js";
import { ownFu, IST_TODAY } from "../ghmDayWindow.js";
import { LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";
import { indiaToday } from "../billing/categoryResolver.js";
import { patientCategory, priceTests } from "./labPricing.js";
import { packageLines } from "./labPackages.js";
import { activeOffers, couponsFor, daysBetween, pickOffer, publicOffer } from "./appOffers.js";
import { doctorPrescriptions, nextVisitsOf, soonestNextVisit } from "./doctorPrescriptions.js";
import { appointmentNextVisit } from "../giniflow/visitNextVisit.js";
import { assertAppHomeRoom } from "../giniflow/homeCollectionLoad.js";
import { checkCollectionDate } from "./labAppRequests.js";

// The pre-visit drawer opens this many days before the visit, so the sample
// can be collected and the report ready before the patient sees the doctor.
export const NUDGE_WINDOW_DAYS = 10;
const SNOOZE_HOURS = 24;
const OPEN_REQUEST = ["pending", "approved"];

const httpError = (status, message) => Object.assign(new Error(message), { status });

export async function bookedAppointment(patientId, db) {
  const { rows } = await db.query(
    `SELECT a.id, a.appointment_date::text AS date, a.doctor_name, a.status, a.visit_type,
            COALESCE(NULLIF(TRIM(a.time_slot), ''), NULLIF(TRIM(a.reporting_time_slot), ''))
              AS slot
       FROM appointments a
      WHERE a.patient_id = $1
        AND a.appointment_date >= ${IST_TODAY}
        AND COALESCE(a.status, '') NOT IN ('cancelled', 'no_show', 'seen', 'completed')
        AND COALESCE(a.booking_status, '') <> 'cancelled'
        AND a.doctor_name IS DISTINCT FROM $2
      ORDER BY a.appointment_date, a.id
      LIMIT 1`,
    [patientId, LAB_ONLY_DOCTOR],
  );
  return rows[0] ?? null;
}

export async function lastVisit(patientId, db) {
  const { rows } = await db.query(
    `SELECT a.id, a.appointment_date::text AS visit_date, a.doctor_name, a.follow_up_with,
            ${ownFu("a")}::text AS follow_up_date,
            a.preferred_date::text AS preferred_date,
            NULLIF(TRIM(a.preferred_time_slot), '') AS preferred_time_slot
       FROM appointments a
      WHERE a.patient_id = $1
        AND a.status IN ('seen', 'completed')
        AND a.doctor_name IS DISTINCT FROM $2
      ORDER BY a.appointment_date DESC, a.id DESC
      LIMIT 1`,
    [patientId, LAB_ONLY_DOCTOR],
  );
  return rows[0] ?? null;
}

async function orderedForNextVisit(patientId, db) {
  const { rows } = await db.query(
    `SELECT t.test_name, t.price::float8 AS price, o.id AS order_id
       FROM giniflow_lab_orders o
       JOIN giniflow_visits v ON v.id = o.visit_id
       JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE v.patient_id = $1
        AND o.urgency = 'next_visit'
        AND o.sample_status = ANY($2::text[])
        AND COALESCE(t.status, 'ordered') <> 'cancelled'
        AND v.visit_date = (
          SELECT MAX(v2.visit_date) FROM giniflow_lab_orders o2
            JOIN giniflow_visits v2 ON v2.id = o2.visit_id
           WHERE v2.patient_id = $1 AND o2.urgency = 'next_visit')
      ORDER BY t.test_name`,
    [patientId, UNDRAWN_SAMPLE_STATUSES.filter((s) => s !== "drawing")],
  );
  return rows;
}

async function openRequest(patientId, appointmentId, sinceDate, db) {
  const { rows } = await db.query(
    `SELECT id, status, test_names, items, collection_type, subtotal::float8 AS subtotal,
            discount_amount::float8 AS discount_amount, est_total::float8 AS est_total,
            offer_id, appointment_id, created_at
       FROM lab_test_requests
      WHERE patient_id = $1 AND status = ANY($4::text[])
        AND (appointment_id = $2 OR ($3::date IS NOT NULL AND created_at::date >= $3::date))
      ORDER BY created_at DESC
      LIMIT 1`,
    [patientId, appointmentId, sinceDate, OPEN_REQUEST],
  );
  return rows[0] ?? null;
}

async function snoozedUntil(patientId, appointmentId, db) {
  if (!appointmentId) return null;
  const { rows } = await db.query(
    `SELECT snoozed_until FROM app_lab_nudges
      WHERE patient_id = $1 AND appointment_id = $2 AND snoozed_until > NOW()`,
    [patientId, appointmentId],
  );
  return rows[0]?.snoozed_until ?? null;
}

async function collectionRows(patientId, ids, db) {
  if (!ids.length) return [];
  const { rows } = await db.query(
    `SELECT id, home_collection, home_collection_date::text AS home_collection_date,
            home_collection_refused_at, home_collected_at
       FROM appointments
      WHERE patient_id = $1 AND id = ANY($2::int[])`,
    [patientId, ids],
  );
  return rows;
}

const dayBefore = (iso) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
};

// Lab collection for the app's visit card. Same date rule as the /ghm home
// collection sheet (homeCollectionPlan.js), with the doctor's Gini Flow lab plan
// slotted in between: the date the patient asked for ("Patient prefers") wins,
// then the doctor's "Lab tests at Gini" date, then the day before the visit.
// Only the booked and last-visit rows are read, so an old booking with home
// collection ticked can't leak into the current plan.
export function labCollectionFor({ rows, booked, last, labPlan, visitDate, slot }) {
  const row =
    [booked, last]
      .filter(Boolean)
      .map((a) => rows.find((r) => r.id === a.id))
      .find((r) => r?.home_collection) ?? null;
  const labAtGini = labPlan?.labAtGini === true;
  if (!row && !labAtGini) return null;
  const home = !!row && !row.home_collection_refused_at;
  const patientDate = row?.home_collection_date || null;
  const doctorDate = labAtGini ? labPlan.labTestDate || null : null;
  const date = patientDate || doctorDate || (visitDate ? dayBefore(visitDate) : null);
  const source = patientDate ? "patient" : doctorDate ? "doctor" : date ? "day_before" : null;
  // On the last visit's row an older collection belongs to that visit, not to
  // the plan for the next one.
  const takenAt = row?.home_collected_at ? new Date(row.home_collected_at) : null;
  const forThisPlan =
    takenAt &&
    (row.id === booked?.id || takenAt.toISOString().slice(0, 10) > (last?.visit_date ?? ""));
  return {
    home,
    date,
    date_source: source,
    appointment_id: row?.id ?? null,
    plan_appointment_id: last?.id ?? null,
    slot: slot ?? null,
    collected_at: home && forThisPlan ? takenAt.toISOString() : null,
  };
}

function lastOfTwoDoctors(last, nextVisits, today) {
  const soonest = soonestNextVisit(nextVisits, today);
  if (!last || soonest?.visit_date !== last.visit_date) return last;
  return {
    ...last,
    id: soonest.appointment_id ?? last.id,
    doctor_name: soonest.doctor.name,
    follow_up_date: soonest.date,
  };
}

function chooseVisit(booked, last, today) {
  const followUp = last?.follow_up_date ?? null;
  if (booked) {
    return { date: booked.date, slot: booked.slot, source: "booked", followUp };
  }
  if (last?.preferred_date && last.preferred_date >= today) {
    return {
      date: last.preferred_date,
      slot: last.preferred_time_slot,
      source: "preferred",
      followUp,
    };
  }
  if (followUp) return { date: followUp, slot: null, source: "follow_up", followUp };
  return null;
}

const sumOf = (items) =>
  Math.round(items.reduce((sum, i) => sum + (i.price_known ? i.price * 100 : 0), 0)) / 100;

// A single test that is also inside a chosen package is charged once, in the
// package. The line keeps the name it was asked for by, so a test the doctor
// ordered is still recognised as the doctor's.
function mergeLines(packed, singles) {
  const lines = packed.map((line) => ({ ...line }));
  const rest = singles.filter((single) => {
    const name = single.test_name.toLowerCase();
    const covered = lines.find(
      (line) =>
        line.test_name.toLowerCase() === name ||
        (single.service_item_id && line.service_item_id === single.service_item_id),
    );
    if (covered) covered.test_name = single.test_name;
    return !covered;
  });
  return [...lines, ...rest];
}

// Packages staff keep out of app offers (labPackages.js) never earn a discount:
// offers are worked out only on what is left of the bill.
export async function quoteTests(
  {
    patientId,
    appointmentId = null,
    tests,
    packageIds = [],
    keepPackages = [],
    visitDate = null,
    fallback,
    offerId = null,
  },
  db = pool,
) {
  const today = indiaToday();
  const category = await patientCategory(patientId, appointmentId, db);
  const packed = await packageLines({ packageIds, keep: keepPackages, category }, db);
  const singles = await priceTests([...tests, ...packed.looseTests], category, { fallback }, db);
  const items = mergeLines(packed.items, singles);
  const subtotal = sumOf(items);
  const offerItems = items.filter((i) => !i.package_id || i.package_offers);
  const offerSubtotal = sumOf(offerItems);
  const daysBefore = daysBetween(today, visitDate);
  const offers = await activeOffers(db, today);
  const ctx = {
    daysBefore,
    schemeCode: category,
    subtotal: offerSubtotal,
    packagesOnly: items.length > 0 && offerItems.length === 0,
  };
  const { offer, discount, auto } = pickOffer(offers, ctx, offerId);
  return {
    items,
    subtotal,
    offer_subtotal: offerSubtotal,
    offer: publicOffer(offer),
    offer_auto_applied: auto,
    coupons: couponsFor(offers, ctx),
    discount,
    est_total: Math.max(0, subtotal - discount),
    has_unpriced: items.some((i) => !i.price_known),
    days_before: daysBefore,
  };
}

export async function nextVisitFor(patientId, db = pool) {
  const today = indiaToday();
  const [booked, lastSeen, ordered, prescriptions] = await Promise.all([
    bookedAppointment(patientId, db),
    lastVisit(patientId, db),
    orderedForNextVisit(patientId, db),
    doctorPrescriptions(patientId, db),
  ]);
  const nextVisits = nextVisitsOf(prescriptions);
  const last = lastOfTwoDoctors(lastSeen, nextVisits, today);
  const visit = chooseVisit(booked, last, today);
  const appointmentId = booked?.id ?? last?.id ?? null;
  const daysToVisit = visit ? daysBetween(today, visit.date) : null;

  const fallback = new Map(ordered.map((t) => [t.test_name, t.price]));
  const [quote, existing, snoozed, offers, rows, labPlan] = await Promise.all([
    ordered.length
      ? quoteTests(
          {
            patientId,
            appointmentId,
            tests: ordered.map((t) => t.test_name),
            visitDate: visit?.date ?? null,
            fallback,
          },
          db,
        )
      : null,
    openRequest(patientId, appointmentId, last?.visit_date ?? null, db),
    snoozedUntil(patientId, appointmentId, db),
    activeOffers(db, today),
    collectionRows(patientId, [booked?.id, last?.id].filter(Boolean), db),
    appointmentNextVisit(last?.id, db),
  ]);
  const labCollection = labCollectionFor({
    rows,
    booked,
    last,
    labPlan,
    visitDate: visit?.date ?? null,
    slot: visit?.slot ?? null,
  });

  const atHospital = ["checkedin", "in_visit"].includes(booked?.status);
  const inWindow =
    !atHospital && daysToVisit != null && daysToVisit >= 0 && daysToVisit <= NUDGE_WINDOW_DAYS;
  return {
    today,
    appointment: visit && {
      id: appointmentId,
      date: visit.date,
      slot: visit.slot,
      source: visit.source,
      follow_up_date: visit.followUp,
      date_changed: !!visit.followUp && visit.followUp !== visit.date,
      doctor_name: booked?.doctor_name ?? last?.doctor_name ?? null,
      follow_up_with: last?.follow_up_with ?? null,
      status: booked?.status ?? null,
      days_to_visit: daysToVisit,
      overdue: daysToVisit != null && daysToVisit < 0,
    },
    next_visits: nextVisits,
    last_visit_date: last?.visit_date ?? null,
    ordered_tests: quote,
    existing_request: existing,
    offers: offers.map(publicOffer),
    home_collection_available: true,
    lab_collection: labCollection,
    nudge: {
      window_days: NUDGE_WINDOW_DAYS,
      show: inWindow && !existing && !snoozed,
      snoozed_until: snoozed,
    },
  };
}

export async function snoozeNudge(patientId, appointmentId, db = pool) {
  const { rows } = await db.query(`SELECT 1 FROM appointments WHERE id = $1 AND patient_id = $2`, [
    appointmentId,
    patientId,
  ]);
  if (!rows.length) throw httpError(404, "Appointment not found");
  const { rows: saved } = await db.query(
    `INSERT INTO app_lab_nudges (patient_id, appointment_id, snoozed_until)
     VALUES ($1, $2, NOW() + make_interval(hours => $3))
     ON CONFLICT (patient_id, appointment_id)
     DO UPDATE SET snoozed_until = EXCLUDED.snoozed_until, updated_at = NOW()
     RETURNING snoozed_until`,
    [patientId, appointmentId, SNOOZE_HOURS],
  );
  return { snoozed_until: saved[0].snoozed_until };
}

// The address the app pre-fills: whatever the patient typed for their last
// home collection, so a corrected address sticks without a profile edit.
// Patients who never booked one get the free-text address from their hospital
// record, with the pincode pulled out when it has one.
export async function savedAddress(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT address_house AS house, address_street AS street,
            address_landmark AS landmark, address_pincode AS pincode
       FROM lab_test_requests
      WHERE patient_id = $1 AND collection_type = 'home' AND address_house IS NOT NULL
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [patientId],
  );
  if (rows[0]) return { ...rows[0], source: "last_booking" };
  const { rows: profile } = await db.query(`SELECT address FROM patients WHERE id = $1`, [
    patientId,
  ]);
  return addressFromProfile(profile[0]?.address);
}

export function addressFromProfile(text) {
  const address = String(text || "").trim();
  if (!address) return null;
  const pincode = address.match(/(?<!\d)\d{6}(?!\d)/)?.[0] ?? null;
  const street = (pincode ? address.replace(pincode, "") : address)
    .replace(/[\s,.-]+$/, "")
    .replace(/^[\s,.-]+/, "")
    .replace(/\s*,\s*,+/g, ",")
    .slice(0, 200);
  return { house: null, street: street || null, landmark: null, pincode, source: "profile" };
}

const addressWords = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// "Looks like the same address": same pincode, same house and street once case
// and punctuation are ignored. The landmark is left out on purpose, since
// patients describe it differently from one booking to the next.
export const sameAddress = (a, b) =>
  addressWords(a.address_pincode) === addressWords(b.address_pincode) &&
  addressWords(a.address_house) === addressWords(b.address_house) &&
  addressWords(a.address_street) === addressWords(b.address_street);

// Only requests the lab team has not answered yet can take more tests: once a
// request is approved a /ghm home booking exists for it, and changing its
// tests from the app would bypass the staff who made that booking.
async function sameDayHomeRequest(patientId, input, db) {
  const { rows } = await db.query(
    `SELECT r.id, r.test_names, r.items, r.offer_id, r.appointment_id,
            r.preferred_collection_date::text AS preferred_day,
            r.address_house, r.address_street, r.address_landmark, r.address_pincode,
            r.est_total::float8 AS est_total, a.appointment_date::text AS visit_day
       FROM lab_test_requests r
       LEFT JOIN appointments a ON a.id = r.appointment_id
      WHERE r.patient_id = $1 AND r.status = 'pending' AND r.collection_type = 'home'
        AND r.preferred_collection_date = $2::date
      ORDER BY r.created_at DESC, r.id DESC`,
    [patientId, input.preferred_collection_date],
  );
  return rows.find((r) => sameAddress(r, input)) ?? null;
}

const duplicateError = (existing) =>
  Object.assign(httpError(409, "You already have a home collection at this address on this day."), {
    code: "duplicate_request",
    details: {
      request_id: existing.id,
      tests: existing.test_names,
      preferred_collection_date: existing.preferred_day,
      est_total: existing.est_total,
    },
  });

async function addToRequest(patientId, existing, input, db) {
  checkCollectionDate(input.preferred_collection_date);
  const askedTest = (i) => ({
    test_name: i.test_name,
    service_item_id: i.service_item_id ?? null,
  });
  const asked = (existing.items ?? []).filter((i) => !i.package_id).map(askedTest);
  const packaged = (existing.items ?? []).filter((i) => i.package_id);
  const keepPackages = [...new Set(packaged.map((i) => i.package_id))].map((id) => ({
    id,
    tests: packaged.filter((i) => i.package_id === id).map(askedTest),
  }));
  const tests = [...asked, ...input.tests];
  const doctorTests = new Set(
    (existing.items ?? []).filter((i) => i.ordered_by_doctor).map((i) => i.test_name),
  );
  const quote = await quoteTests(
    {
      patientId,
      appointmentId: existing.appointment_id,
      tests,
      packageIds: input.package_ids,
      keepPackages,
      visitDate: existing.visit_day,
      offerId: input.offer_id ?? existing.offer_id ?? null,
    },
    db,
  );
  if (!quote.items.length) throw httpError(400, "Choose at least one test");
  const { rows } = await db.query(
    `UPDATE lab_test_requests
        SET test_names = $3, items = $4::jsonb, subtotal = $5, offer_id = $6,
            discount_amount = $7, est_total = $8, address_landmark = $9
      WHERE id = $1 AND patient_id = $2 AND status = 'pending' AND test_names = $10
      RETURNING id, status, test_names, collection_type, appointment_id, items,
                subtotal::float8 AS subtotal, discount_amount::float8 AS discount_amount,
                est_total::float8 AS est_total, offer_id, preferred_collection_date::text,
                created_at`,
    [
      existing.id,
      patientId,
      quote.items.map((i) => i.test_name),
      JSON.stringify(
        quote.items.map((i) => ({ ...i, ordered_by_doctor: doctorTests.has(i.test_name) })),
      ),
      quote.subtotal,
      quote.offer?.id ?? null,
      quote.discount,
      quote.est_total,
      input.address_landmark,
      existing.test_names,
    ],
  );
  if (!rows.length)
    throw httpError(409, "That booking was just updated by the lab team. Please book separately.");
  return { request: rows[0], quote, updated: true };
}

// A patient who books twice for the same day and address is asked whether to
// add the tests to the first request or keep a second one: on_duplicate is
// unset on the first try, "update" or "new" once they have chosen.
export async function placeLabOrder(patientId, input, db = pool) {
  const home = input.collection_type === "home";
  const appointmentId = input.appointment_id ?? null;
  if (home && input.preferred_collection_date && input.on_duplicate !== "new") {
    const existing = await sameDayHomeRequest(patientId, input, db);
    if (existing && input.on_duplicate === "update")
      return addToRequest(patientId, existing, input, db);
    if (existing) throw duplicateError(existing);
    if (input.on_duplicate === "update")
      throw httpError(409, "That booking can no longer be changed. Please book separately.");
  }
  let visitDate = null;
  let doctorTests = new Set();
  if (appointmentId) {
    const next = await nextVisitFor(patientId, db);
    if (next.appointment?.id !== appointmentId) {
      throw httpError(409, "That appointment is no longer your next visit — please refresh");
    }
    if (next.existing_request) {
      throw httpError(409, "You have already booked tests for this visit");
    }
    visitDate = next.appointment.date;
    doctorTests = new Set((next.ordered_tests?.items ?? []).map((i) => i.test_name));
  }
  if (input.preferred_collection_date)
    checkCollectionDate(input.preferred_collection_date, { visitDate });
  if (home) await assertAppHomeRoom({ date: input.preferred_collection_date, patientId }, db);
  const quote = await quoteTests(
    {
      patientId,
      appointmentId,
      tests: input.tests,
      packageIds: input.package_ids,
      visitDate,
      offerId: input.offer_id ?? null,
    },
    db,
  );
  if (!quote.items.length) throw httpError(400, "Choose at least one test");
  const { rows } = await db.query(
    `INSERT INTO lab_test_requests
       (patient_id, test_names, collection_type,
        address_house, address_street, address_landmark, address_pincode,
        appointment_id, items, subtotal, offer_id, discount_amount, est_total,
        preferred_collection_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14)
     RETURNING id, status, test_names, collection_type, appointment_id, items,
               subtotal::float8 AS subtotal, discount_amount::float8 AS discount_amount,
               est_total::float8 AS est_total, offer_id, preferred_collection_date::text,
               created_at`,
    [
      patientId,
      quote.items.map((i) => i.test_name),
      input.collection_type,
      home ? input.address_house : null,
      home ? input.address_street : null,
      home ? input.address_landmark : null,
      home ? input.address_pincode : null,
      appointmentId,
      JSON.stringify(
        quote.items.map((i) => ({
          ...i,
          ordered_by_doctor: doctorTests.has(i.test_name),
        })),
      ),
      quote.subtotal,
      quote.offer?.id ?? null,
      quote.discount,
      quote.est_total,
      input.preferred_collection_date ?? null,
    ],
  );
  return { request: rows[0], quote };
}
