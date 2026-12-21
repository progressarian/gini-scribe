import pool from "../../config/db.js";
import { isOffDay } from "../../../shared/followUp.js";
import { indiaToday } from "../billing/categoryResolver.js";
import { isSlotAvailable } from "../availability.js";
import { slotFullFor, slotFullResponse } from "../slots/capacityGuard.js";
import { offDaysFor } from "../slots/profileRules.js";
import { checkDateWindow, patientRequest, staffRequest } from "./serviceRequests.js";

const SLOT_GONE = "That time was just taken. Our team will send you another one.";
const NOT_BOOKED = "We could not book this time. Our team will contact you.";
const SLOT_CODES = ["slot_full", "doctor_unavailable"];

const fail = (status, message, code) => Object.assign(new Error(message), { status, code });

async function doctorIdOf(name, db) {
  if (!name) return null;
  return (await db.query("SELECT resolve_doctor_id($1) AS id", [name])).rows[0]?.id ?? null;
}

export async function assertPlaceOpen(
  { date, doctorName, slot, fileNo, patientId, visitType },
  db = pool,
) {
  const doctorId = await doctorIdOf(doctorName, db);
  if (!doctorId) return;
  const { offWeekdays, openDates } = await offDaysFor({ doctorId, doctorName }, db);
  if (isOffDay(date, offWeekdays, openDates))
    throw fail(409, `${doctorName} does not see patients that day.`, "doctor_unavailable");
  if (!slot) return;
  const verdict = await isSlotAvailable(doctorId, date, slot, { client: db });
  if (!verdict.available && verdict.reason !== "full")
    throw fail(
      409,
      `${doctorName} is not available at ${slot} that day. Choose another slot.`,
      "doctor_unavailable",
    );
  const full = await slotFullFor(
    { doctorId, date, slot, fileNo, patientId, visitType },
    { client: db },
  );
  if (full) throw fail(409, slotFullResponse(full).error, "slot_full");
}

async function assertNoOtherBooking(request, date, db) {
  const { rows } = await db.query(
    `SELECT doctor_name, time_slot FROM appointments
      WHERE file_no = $1 AND appointment_date = $2::date AND doctor_name IS NOT NULL
        AND COALESCE(status, '') NOT IN ('cancelled', 'no_show')
      LIMIT 1`,
    [request.file_no, date],
  );
  if (!rows.length) return;
  const at = rows[0].time_slot ? ` at ${rows[0].time_slot}` : "";
  throw fail(
    409,
    `Already booked that day with ${rows[0].doctor_name}${at}. Tick "Book even if already booked" to offer this one too.`,
    "duplicate_booking",
  );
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

const lockPending = async (client, id) => {
  const { rows } = await client.query(
    `SELECT id FROM app_service_requests WHERE id = $1 AND status = 'pending' FOR UPDATE`,
    [id],
  );
  if (!rows.length) throw fail(409, "This request has already been answered.");
};

export async function sendOffer(request, offer, actor, db = pool) {
  const doctorName = offer.doctor_name?.trim() || null;
  const slot = offer.time_slot?.trim() || null;
  checkDateWindow(offer.date);
  if (request.category === "doctor" && !doctorName)
    throw fail(400, "Choose a doctor before sending it to the patient.");
  if (request.category === "doctor" && !slot)
    throw fail(400, "Choose a time slot before sending it to the patient.");
  await assertPlaceOpen(
    {
      date: offer.date,
      doctorName,
      slot,
      fileNo: request.file_no,
      patientId: request.patient_id,
      visitType: offer.visit_type,
    },
    db,
  );
  if (!offer.allow_duplicate) await assertNoOtherBooking(request, offer.date, db);
  return inTransaction(db, async (client) => {
    await lockPending(client, request.id);
    await client.query(
      `UPDATE app_service_offers SET status = 'replaced', answered_at = NOW()
        WHERE request_id = $1 AND status = 'waiting'`,
      [request.id],
    );
    const { rows } = await client.query(
      `INSERT INTO app_service_offers (request_id, asked_date, offer_date, doctor_name, time_slot,
                                       visit_type, note, allow_duplicate, offered_by, offered_by_id)
       SELECT id, requested_date, $2, $3, $4, $5, $6, $7, $8, $9
         FROM app_service_requests WHERE id = $1
       RETURNING id`,
      [
        request.id,
        offer.date,
        doctorName,
        slot,
        offer.visit_type,
        offer.note?.trim() || null,
        offer.allow_duplicate === true,
        actor?.name || null,
        actor?.id || null,
      ],
    );
    return rows[0].id;
  });
}

export async function cancelOffer(requestId, db = pool) {
  const { rowCount } = await db.query(
    `UPDATE app_service_offers SET status = 'cancelled', answered_at = NOW()
      WHERE request_id = $1 AND status = 'waiting'`,
    [requestId],
  );
  if (!rowCount) throw fail(409, "There is no offer waiting on this request.");
}

async function closeFailed(offerId, status, reason, db) {
  await db.query(
    `UPDATE app_service_offers
        SET status = $2, fail_reason = $3, answered_at = NOW()
      WHERE id = $1 AND status = 'waiting'`,
    [offerId, status, reason],
  );
}

async function staffById(id, name, db) {
  const { rows } = await db.query(`SELECT id, name, short_name, role FROM doctors WHERE id = $1`, [
    id,
  ]);
  const staff = rows[0];
  return {
    doctor_id: staff?.id ?? null,
    role: staff?.role ?? null,
    short_name: staff?.short_name || staff?.name || name,
    doctor_name: staff?.name || name,
  };
}

export async function acceptOffer(patientId, requestId, offerId, book, db = pool) {
  try {
    await inTransaction(db, async (client) => {
      const { rows } = await client.query(
        `SELECT o.*, o.offer_date::text AS offer_day
           FROM app_service_requests r
           JOIN app_service_offers o ON o.request_id = r.id
          WHERE r.id = $1 AND r.patient_id = $2 AND o.id = $3
            FOR UPDATE OF r, o`,
        [requestId, patientId, offerId],
      );
      const offer = rows[0];
      if (!offer) throw fail(404, "Request not found.");
      if (offer.status !== "waiting")
        throw fail(409, "This time is no longer on offer. Check your request for the latest one.");
      if (offer.offer_day <= indiaToday())
        throw fail(409, "This offer has ended. Our team will send you another time.");
      await lockPending(client, requestId);
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('app-offer:' || $1))`, [
        [offer.doctor_name, offer.offer_day, offer.time_slot].join("|"),
      ]);
      const request = await staffRequest(requestId, client);
      await assertPlaceOpen(
        {
          date: offer.offer_day,
          doctorName: offer.doctor_name,
          slot: offer.time_slot,
          fileNo: request.file_no,
          patientId: request.patient_id,
          visitType: offer.visit_type,
        },
        client,
      );
      const staff = await staffById(offer.offered_by_id, offer.offered_by, client);
      const booking = await book(request, offer, staff);
      await client.query(
        `UPDATE app_service_offers SET status = 'accepted', answered_at = NOW() WHERE id = $1`,
        [offerId],
      );
      await client.query(
        `UPDATE app_service_requests
            SET status = 'accepted', appointment_id = $2, doctor_name = $3, time_slot = $4,
                review_note = $5, decided_by = $6, decided_by_id = $7, decided_at = NOW(),
                end_date = end_date + ($8::date - requested_date), requested_date = $8::date,
                updated_at = NOW()
          WHERE id = $1`,
        [
          requestId,
          booking.id,
          booking.doctor_name || null,
          booking.time_slot || null,
          offer.note,
          offer.offered_by,
          offer.offered_by_id,
          offer.offer_day,
        ],
      );
    });
  } catch (e) {
    const code = e.body?.code || e.body?.error || e.code;
    if (SLOT_CODES.includes(code)) {
      await closeFailed(offerId, "slot_taken", e.message, db);
      throw fail(409, SLOT_GONE, "slot_taken");
    }
    if (e.refused) {
      await closeFailed(offerId, "not_booked", e.message, db);
      throw fail(409, NOT_BOOKED, "not_booked");
    }
    throw e;
  }
  return patientRequest(patientId, requestId, db);
}
