import { atSide } from "../services/giniflow/consultScope.js";
import { Router } from "express";
import pool from "../config/db.js";
import {
  slotFullAfterChange,
  slotFullFor,
  slotFullResponse,
} from "../services/slots/capacityGuard.js";
import { handleError } from "../utils/errorHandler.js";
import {
  resolveDoctorIdByName,
  checkBookingAvailability,
  checkBookingChange,
} from "../services/bookingGuard.js";
import { checkSchemeCap, schemeDayCount, logCapOverride } from "../services/schemeCap.js";
import {
  checkPatientBlocked,
  blockedResponse,
  blockActor,
  resolvePatientId,
} from "../services/patientBlockGuard.js";
import {
  ownFu,
  dayWindowWhere,
  NOT_REPLACED_CANCEL,
  cancelledBooking,
  replacedBookingDoctor,
  callStatusToday,
  isLatestFollowUpVisit,
  upcomingBookingElsewhere,
  NOT_LAB_ONLY,
  livePreferredOn,
  latestPlanJoin,
  latestPlan,
  preferredSetAt,
  bookedAt,
  IST_TODAY,
} from "../services/ghmDayWindow.js";
import {
  OPEN_CALL_STATUSES,
  UNREACHABLE_STATUSES,
  pgArray,
  callLabel,
} from "../../shared/callStatuses.js";
import {
  AUDIT_FIELDS,
  logAppointmentEvent,
  logBookingCreated,
} from "../services/appointmentHistory.js";
import { CATEGORY_VALUES } from "../../shared/patientCategories.js";
import { changesRange, listStatusChanges } from "../services/ghmChanges.js";
import { isOffDay } from "../../shared/followUp.js";
import { offDaysFor } from "../services/slots/profileRules.js";
import { confirmationsReady } from "../services/patientApp/visitConfirmations.js";
import { serviceRequestsReady } from "../services/patientApp/serviceRequests.js";
import { listSchemes, isKnownScheme } from "../services/patientSchemes.js";
import { slotDoctorKey, slotStartHour } from "../../shared/slotHour.js";
import { resolveAppointmentId, opensLead } from "../services/ghmLead.js";
import { noteGhmEdit, signalGhm } from "../services/ghmLive.js";
import {
  REPORTING_MAP,
  SHEET_BOOKING_FIELDS,
  sheetBookingFull,
  sheetBookingLive,
  syncSheetBooking,
} from "../services/ghmSheetBooking.js";
import { canAssignSlots } from "../services/obtAssignments.js";
import { bookingMoveFor, releaseMovedFloorVisit } from "../services/ghmBookingMove.js";
import {
  missedCte,
  historyCte,
  MISSED_MAX_DAYS,
  OFTEN_MISSES_AT,
  REPEATEDLY_MISSES_AT,
  RISK_LEVELS,
} from "../services/ghmMissed.js";
import { BOOKING_HOME_SAMPLE_SQL } from "../services/giniflow/homeCollection.js";
import { homeSamplesReady } from "../services/giniflow/homeSampleRecords.js";
import { followBookingTag } from "../services/giniflow/labSite.js";
import { ghmSlotsFromSchedule } from "../services/giniflow/floorSettings.js";
import { assertOnlineRoom } from "../services/giniflow/followUpLoad.js";
import {
  ONLINE_CONSULT_COL,
  saveVisitDates,
  visitOfAppointment,
} from "../services/giniflow/visitDates.js";
import { validate } from "../middleware/validate.js";
import { ghmOnlineConsultSchema } from "../schemas/index.js";
import { isOnlineRow } from "../../shared/patientLists.js";
import { isWithin3VisitType } from "../../shared/slotCapacity.js";
import {
  checkNewPatientIdentity,
  identityFailure,
  sealIdentity,
} from "../services/patients/identity.js";

const router = Router();

const NO_APPOINTMENT_ERROR = "This patient has no appointment yet";

const patientOf = async (rawId) => {
  const id = Number(rawId);
  if (id < 0) return -id;
  const r = await pool.query("SELECT patient_id FROM appointments WHERE id=$1", [id]);
  return r.rows[0]?.patient_id ?? null;
};

const FEES = {
  "Dr. Anil Bhansali": 1500,
  "Dr Beant Kaur": 1000,
  "Dr Simran": 1000,
  "Dr Saniya": 1000,
};

// Visit types the hospital does not charge for. "FU within 3 days" is the
// booking side of the standing policy already quoted in every WhatsApp
// message — a review inside 3 days of the paid visit carries no fee.
const isFreeVisitType = isWithin3VisitType;

export function buildWhatsappMessage({
  patient_name,
  doctor_name,
  appointment_date,
  time_slot,
  visit_type,
}) {
  const reporting = REPORTING_MAP[time_slot] || time_slot;
  const dateStr = appointment_date;
  const isNew = !visit_type || visit_type.toLowerCase().includes("new");
  const isFree = isFreeVisitType(visit_type);
  const feeLines = Object.entries(FEES)
    .map(([d, f]) => `${d}: Rs ${f}`)
    .join("; ");
  const feeBlock = isFree
    ? `*Consultation Fee:* \nNo charge — this is a free follow up within 3 days of your last visit;\n\n`
    : `*Consultation Fee:* \n${feeLines};\n*Follow up within 3 days is free*\n\n`;

  const base =
    `Hello ${patient_name},\n\n` +
    `Greetings from Gini Health!\n\n` +
    `Your visit to Gini Hospital Mohali has been booked in the department of Endocrinology. ` +
    `Your *reporting time* at the reception is on ${dateStr} between ${reporting}; \n` +
    feeBlock +
    `Please do not have any commitments for the next 2-3 hours from the reporting time.\n\n` +
    `If you cannot visit as per this reporting time due to any reason, kindly revert with *Not coming* to this message so that someone in need can be given this slot.\n\n` +
    `Now you can avail benefit of *SUNDAY OPD* across few specialty available now at Gini Hospital Mohali.\n\n` +
    `For any further queries:\nPlease call 0172 - 4120100/ 9056403020 or visit Gini Health, Sector 69, Mohali.\n` +
    `Find more about us at - www.ginihealth.com`;

  const additional = isNew
    ? null
    : `*Note:* You are advised to report 1 hour after your given reporting time in case:\n` +
      `1) There are no blood test prescribed;\n*OR*\n` +
      `2) You already have got test reports with you\n*OR*\n` +
      `3) Home collection from Ginihealth team has already taken`;

  return { whatsapp_message: base, additional_whatsapp_msg: additional };
}

// ─── Live "on call now" claim ───────────────────────────────────────────────

// A claim marks a row as being called RIGHT NOW so a second OBT agent does not
// ring the same patient. It expires on its own after this window — an agent who
// closes the tab mid-call must never leave a row locked forever.
const CALL_CLAIM_TTL = "10 minutes";

const claimActive = (a = "a") =>
  `(${a}.calling_since IS NOT NULL AND ${a}.calling_since > NOW() - INTERVAL '${CALL_CLAIM_TTL}')`;

const heldByOther = async (req, rawId, db = pool) => {
  const id = Number(rawId);
  const patientId = await patientOf(rawId);
  const r = await db.query(
    `SELECT a.calling_by FROM appointments a
      WHERE ${claimActive("a")}
        AND (a.id = $1 OR ($2::int IS NOT NULL AND a.patient_id = $2::int))
        AND a.calling_by_id IS DISTINCT FROM $3::int
      LIMIT 1`,
    [id > 0 ? id : 0, patientId, req.doctor?.doctor_id || null],
  );
  return r.rows[0]?.calling_by || null;
};

const lockedBy = (who) =>
  `${who} is calling this patient. Wait until they finish before changing this row.`;

const claimCols = (a = "a") => `
  CASE WHEN ${claimActive(a)} THEN ${a}.calling_by END    AS calling_by,
  CASE WHEN ${claimActive(a)} THEN ${a}.calling_by_id END AS calling_by_id,
  CASE WHEN ${claimActive(a)} THEN ${a}.calling_since END AS calling_since`;

// alt_phone is a list. Accepts an array or a comma/space separated string,
// keeps only clean 10-digit numbers, drops duplicates and anything equal to the
// primary number, and returns null when nothing is left (so the column clears).
const normalizeAltPhones = (value, primary) => {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(/[,;/\s]+/);
  const primaryDigits = String(primary || "").replace(/\D/g, "");
  const out = [];
  for (const item of raw) {
    const digits = String(item ?? "").replace(/\D/g, "");
    if (!digits) continue;
    if (digits.length !== 10) return { error: "Each alternate number must be exactly 10 digits" };
    if (digits === primaryDigits || out.includes(digits)) continue;
    out.push(digits);
  }
  return { value: out.length ? out : null };
};

// Demographics. The desk types either a DOB or an age — DOB is the durable
// fact, so when it is given the age is derived from it and the typed age is
// ignored. Both stay optional; a blank clears the column.
const SEXES = ["Male", "Female", "Other"];

const normalizeDob = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return { value: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { error: "Date of birth must be a valid date" };
  const d = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return { error: "Date of birth must be a valid date" };
  if (d.getTime() > Date.now()) return { error: "Date of birth cannot be in the future" };
  return { value: raw };
};

const ageFromDob = (dob) => {
  if (!dob) return null;
  const b = new Date(`${dob}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - b.getUTCFullYear();
  const m = now.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < b.getUTCDate())) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
};

const normalizeAge = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return { value: null };
  if (!/^\d{1,3}$/.test(raw)) return { error: "Age must be a whole number of years" };
  const age = Number(raw);
  if (age > 120) return { error: "Age must be between 0 and 120" };
  return { value: age };
};

const normalizeSex = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return { value: null };
  const hit = SEXES.find((s) => s.toLowerCase() === raw.toLowerCase());
  return hit ? { value: hit } : { error: `Gender must be one of ${SEXES.join(", ")}` };
};

// Returns { dob, age, sex } or { error }. Age follows DOB when both arrive.
const normalizeDemographics = ({ dob, age, sex }) => {
  const d = normalizeDob(dob);
  if (d.error) return d;
  const a = normalizeAge(age);
  if (a.error) return a;
  const s = normalizeSex(sex);
  if (s.error) return s;
  return { dob: d.value, age: d.value ? ageFromDob(d.value) : a.value, sex: s.value };
};

const ROW_IDS_MAX = 50;
const rowIdsOf = (raw) =>
  [
    ...new Set(
      String(raw || "")
        .split(",")
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ].slice(0, ROW_IDS_MAX);

const SLOT_FIELDS = new Set(["time_slot", "preferred_time_slot"]);
const NO_SLOT_ACCESS = "You don't have access to assign time slots.";

const changesSlotWithoutAccess = async (req, appointmentId) => {
  const sent = [...SLOT_FIELDS].filter((k) => k in (req.body || {}));
  if (!sent.length || (await canAssignSlots(req.doctor))) return false;
  const cur = await pool.query(
    "SELECT time_slot, preferred_time_slot FROM appointments WHERE id=$1",
    [appointmentId],
  );
  const now = cur.rows[0] || {};
  return sent.some((k) => (req.body[k] || null) !== (now[k] || null));
};

const claimant = (req) => ({
  id: req.doctor?.doctor_id || null,
  name: (req.doctor?.short_name || req.doctor?.doctor_name || "").trim(),
});

// Close the live claim and keep what it was: the appointments columns hold one
// claim at a time, so without this row the fact that anyone called is lost the
// moment the flag clears. A session is only recorded when calling_since is set
// and the elapsed time is real, so clearing an already-empty flag writes nothing.
const closeClaimSession = (client, appointmentId, reason = "released") =>
  client.query(
    `INSERT INTO call_claim_sessions
       (appointment_id, patient_id, called_by, called_by_id, started_at, ended_at,
        duration_secs, ended_reason)
     SELECT a.id, a.patient_id, a.calling_by, a.calling_by_id, a.calling_since, e.ended_at,
            GREATEST(0, EXTRACT(EPOCH FROM (e.ended_at - a.calling_since))::int),
            CASE WHEN ${claimActive("a")} THEN $2 ELSE 'expired' END
       FROM appointments a
      CROSS JOIN LATERAL (
        SELECT LEAST(NOW(), a.calling_since + INTERVAL '${CALL_CLAIM_TTL}') AS ended_at
      ) e
      WHERE a.id = $1 AND a.calling_since IS NOT NULL
        -- 'expired' is only ever true of a claim past its TTL. Without this the
        -- next agent's claim attempt would file the current holder's call as
        -- finished while they are still on it.
        AND ($2 <> 'expired' OR NOT ${claimActive("a")})`,
    [appointmentId, reason],
  );

const endExpiredClaims = (ids) =>
  pool.query(
    `WITH ended AS (
       UPDATE appointments a
          SET calling_by = NULL, calling_by_id = NULL, calling_since = NULL
         FROM (SELECT id, patient_id, calling_by, calling_by_id, calling_since
                 FROM appointments
                WHERE id = ANY($1::int[])
                  AND calling_since IS NOT NULL
                  AND NOT ${claimActive("appointments")}
                FOR UPDATE SKIP LOCKED) old
        WHERE a.id = old.id
       RETURNING old.id, old.patient_id, old.calling_by, old.calling_by_id, old.calling_since
     )
     INSERT INTO call_claim_sessions
       (appointment_id, patient_id, called_by, called_by_id, started_at, ended_at,
        duration_secs, ended_reason)
     SELECT id, patient_id, calling_by, calling_by_id, calling_since,
            calling_since + INTERVAL '${CALL_CLAIM_TTL}',
            EXTRACT(EPOCH FROM INTERVAL '${CALL_CLAIM_TTL}')::int, 'expired'
       FROM ended`,
    [ids],
  );

const releaseClaim = async (client, appointmentId) => {
  await closeClaimSession(client, appointmentId);
  return client.query(
    `UPDATE appointments SET calling_by=NULL, calling_by_id=NULL, calling_since=NULL WHERE id=$1`,
    [appointmentId],
  );
};

// POST /api/ghm-appointments/active-calls — { appointment_ids:[...] }
// → { id: { calling_by, calling_by_id, calling_since } } for rows claimed now
router.post("/ghm-appointments/active-calls", async (req, res) => {
  try {
    const ids = (req.body?.appointment_ids || []).filter((x) => Number.isInteger(x));
    if (!ids.length) return res.json({});
    await endExpiredClaims(ids.filter((x) => x > 0));
    const r = await pool.query(
      `WITH req AS (SELECT unnest($1::int[]) AS rid)
       SELECT r.rid AS id, ${claimCols("a")}
         FROM req r
         JOIN appointments a
           ON a.id = r.rid
           OR (r.rid < 0 AND a.patient_id = -r.rid AND a.appointment_date IS NULL)
        WHERE ${claimActive("a")}`,
      [ids],
    );
    const out = {};
    for (const row of r.rows) {
      out[row.id] = {
        calling_by: row.calling_by,
        calling_by_id: row.calling_by_id,
        calling_since: row.calling_since,
      };
    }
    res.json(out);
  } catch (e) {
    handleError(res, e, "GHM active calls");
  }
});

// POST /api/ghm-appointments/:id/calling — take the claim
router.post("/ghm-appointments/:id/calling", async (req, res) => {
  try {
    const id = await resolveAppointmentId(req.params.id, { create: true });
    if (!id) return res.status(404).json({ error: NO_APPOINTMENT_ERROR });
    const me = claimant(req);
    if (!me.name) return res.status(401).json({ error: "Sign in to mark a call in progress" });
    const holder = await heldByOther(req, id);
    if (holder) return res.status(409).json({ error: `${holder} is already calling this patient` });

    const openFlags = await pool.query(
      `SELECT a.id, a.patient_name, a.file_no,
              (a.patient_id IS NOT DISTINCT FROM t.patient_id
               AND a.file_no IS NOT DISTINCT FROM t.file_no) AS same_patient,
              to_char(a.calling_since AT TIME ZONE 'Asia/Kolkata', 'DD Mon, HH12:MI AM') AS since_label
         FROM appointments a
         CROSS JOIN (SELECT patient_id, file_no FROM appointments WHERE id = $1) t
        WHERE a.calling_since IS NOT NULL
          AND ${claimActive("a")}
          AND a.id <> $1
          AND (a.calling_by_id = $2 OR ($2::int IS NULL AND a.calling_by = $3))
        ORDER BY a.calling_since DESC`,
      [id, me.id, me.name],
    );
    const otherPatients = openFlags.rows.filter((f) => !f.same_patient);
    if (otherPatients.length && !req.body?.release_previous) {
      const open = otherPatients[0];
      const who = [open.patient_name, open.file_no].filter(Boolean).join(" · ");
      return res.status(409).json({
        error: "still_calling",
        message: `You are still marked as calling ${who} (since ${open.since_label}). End that call before calling another patient.`,
        open: { id: open.id, patient_name: open.patient_name, file_no: open.file_no },
      });
    }
    for (const f of openFlags.rows) await releaseClaim(pool, f.id);

    // A claim that lapsed past the TTL is still a session that happened — record
    // it before overwriting it, marked as expired so its duration reads as a
    // floor rather than a measured call.
    await closeClaimSession(pool, id, "expired").catch(() => {});

    const r = await pool.query(
      `UPDATE appointments
          SET calling_by=$2, calling_by_id=$3, calling_since=NOW()
        WHERE id=$1
          AND (NOT ${claimActive("appointments")} OR calling_by_id IS NOT DISTINCT FROM $3)
        RETURNING id, calling_by, calling_by_id, calling_since`,
      [id, me.name, me.id],
    );
    if (r.rows.length) {
      await noteGhmEdit(id, me, "calling");
      return res.json(r.rows[0]);
    }

    const held = await pool.query(
      `SELECT a.id, ${claimCols("a")} FROM appointments a WHERE a.id=$1`,
      [id],
    );
    if (!held.rows.length) return res.status(404).json({ error: "Appointment not found" });
    return res.status(409).json({
      error: `${held.rows[0].calling_by} is already calling this patient`,
      holder: held.rows[0],
    });
  } catch (e) {
    handleError(res, e, "GHM call claim");
  }
});

// DELETE /api/ghm-appointments/:id/calling — drop your own claim
router.delete("/ghm-appointments/:id/calling", async (req, res) => {
  try {
    const id = await resolveAppointmentId(req.params.id);
    if (!id) return res.status(404).json({ error: NO_APPOINTMENT_ERROR });
    const me = claimant(req);

    const owns = await pool.query(
      `SELECT 1 FROM appointments
        WHERE id=$1 AND (calling_by_id IS NOT DISTINCT FROM $2 OR NOT ${claimActive("appointments")})`,
      [id, me.id],
    );
    if (!owns.rows.length)
      return res.status(403).json({ error: "This call is marked by another team member" });

    await closeClaimSession(pool, id);
    const r = await pool.query(
      `UPDATE appointments
          SET calling_by=NULL, calling_by_id=NULL, calling_since=NULL
        WHERE id=$1
        RETURNING id`,
      [id],
    );
    await signalGhm({ kind: "calling", appointmentId: id, actorId: me.id });
    res.json({ ok: true, id: r.rows[0]?.id ?? id });
  } catch (e) {
    handleError(res, e, "GHM call release");
  }
});

// ─── Call attempt history ──────────────────────────────────────────────────

// GET /api/call-attempts?appointment_id=X — full history, newest first.
// Keyed on the PATIENT, not the row: calls made before they had a booking live
// on their lead row, and those are the ones the next caller most needs to see.
// The appointment_id fallback covers attempts logged before patient_id existed.
router.get("/call-attempts", async (req, res) => {
  try {
    const { appointment_id } = req.query;
    if (!appointment_id) return res.status(400).json({ error: "appointment_id required" });
    const patientId = await patientOf(appointment_id);
    const r = await pool.query(
      `SELECT * FROM call_attempts
        WHERE ($2::int IS NOT NULL AND patient_id = $2::int) OR appointment_id = $1::int
        ORDER BY called_at DESC, id DESC`,
      [Number(appointment_id) > 0 ? Number(appointment_id) : 0, patientId],
    );
    res.json(r.rows);
  } catch (e) {
    handleError(res, e, "Call attempts list");
  }
});

// GET /api/call-sessions?appointment_id=X — every press of the Calling flag on
// this patient, newest first. Scoped to the patient like the attempt history is,
// so calls made before the booking existed still show.
router.get("/call-sessions", async (req, res) => {
  try {
    const { appointment_id } = req.query;
    if (!appointment_id) return res.status(400).json({ error: "appointment_id required" });
    const patientId = await patientOf(appointment_id);
    const r = await pool.query(
      `SELECT id, appointment_id, called_by, called_by_id, started_at,
              CASE WHEN ended_reason = 'expired'
                   THEN LEAST(ended_at, started_at + INTERVAL '${CALL_CLAIM_TTL}')
                   ELSE ended_at END AS ended_at,
              CASE WHEN ended_reason = 'expired'
                   THEN LEAST(duration_secs, EXTRACT(EPOCH FROM INTERVAL '${CALL_CLAIM_TTL}')::int)
                   ELSE duration_secs END AS duration_secs,
              ended_reason
         FROM call_claim_sessions
        WHERE ($2::int IS NOT NULL AND patient_id = $2::int) OR appointment_id = $1::int
        ORDER BY started_at DESC, id DESC
        LIMIT 100`,
      [Number(appointment_id) > 0 ? Number(appointment_id) : 0, patientId],
    );
    res.json(r.rows);
  } catch (e) {
    handleError(res, e, "Call sessions list");
  }
});

router.get("/call-sessions/unlogged", async (req, res) => {
  try {
    const me = claimant(req);
    if (!me.id) return res.json([]);
    const lapsed = await pool.query(
      `SELECT id FROM appointments
        WHERE calling_by_id = $1 AND calling_since IS NOT NULL
          AND NOT ${claimActive("appointments")}`,
      [me.id],
    );
    if (lapsed.rows.length) await endExpiredClaims(lapsed.rows.map((r) => r.id));
    const r = await pool.query(
      `SELECT * FROM (
         SELECT DISTINCT ON (s.appointment_id)
                s.appointment_id, s.ended_at, a.patient_name, a.file_no, a.phone
           FROM call_claim_sessions s
           JOIN appointments a ON a.id = s.appointment_id
          WHERE s.called_by_id = $1
            AND s.started_at >= ${IST_TODAY}::timestamp AT TIME ZONE 'Asia/Kolkata'
            AND NOT ${claimActive("a")}
            AND NOT EXISTS (
              SELECT 1 FROM appointments b
               WHERE (b.id = a.id OR (a.patient_id IS NOT NULL AND b.patient_id = a.patient_id))
                 AND COALESCE(b.call_status, 'pending') <> 'pending'
                 AND (b.call_status = 'no_call_needed' OR b.call_date >= ${IST_TODAY})
            )
          ORDER BY s.appointment_id, s.ended_at DESC
       ) u
       ORDER BY u.ended_at DESC
       LIMIT 50`,
      [me.id],
    );
    res.json(r.rows);
  } catch (e) {
    handleError(res, e, "Unlogged calls");
  }
});

// POST /api/call-attempts/counts — { appointment_ids:[...] } → { id: count }.
// Counted per patient for the same reason the history is: the badge has to
// carry the calls made before the booking existed. A negative id IS the
// patient (Patient Lookup rows for someone with no appointment).
router.post("/call-attempts/counts", async (req, res) => {
  try {
    const ids = (req.body?.appointment_ids || []).filter((x) => Number.isInteger(x));
    if (!ids.length) return res.json({});
    const r = await pool.query(
      `WITH req AS (SELECT unnest($1::int[]) AS rid),
       mapped AS (
         SELECT r.rid, CASE WHEN r.rid < 0 THEN -r.rid ELSE a.patient_id END AS pid
           FROM req r LEFT JOIN appointments a ON a.id = r.rid
       )
       SELECT m.rid,
              (SELECT COUNT(*)::int FROM call_attempts ca
                WHERE (m.pid IS NOT NULL AND ca.patient_id = m.pid)
                   OR (m.pid IS NULL AND ca.appointment_id = m.rid)) AS cnt
         FROM mapped m`,
      [ids],
    );
    const out = {};
    for (const row of r.rows) if (row.cnt) out[row.rid] = row.cnt;
    res.json(out);
  } catch (e) {
    handleError(res, e, "Call attempt counts");
  }
});

// POST /api/call-attempts — log one attempt + sync appointment summary
router.post("/call-attempts", async (req, res) => {
  const client = await pool.connect();
  try {
    const { outcome, notes, duration_mins, reschedule_date } = req.body;
    const actor = claimant(req);
    const called_by = String(req.body.called_by || "").trim() || actor.name || null;
    if (!req.body?.appointment_id)
      return res.status(400).json({ error: "appointment_id required" });
    if (!outcome) return res.status(400).json({ error: "outcome required" });
    const holder = await heldByOther(req, req.body.appointment_id);
    if (holder) return res.status(409).json({ error: lockedBy(holder) });

    await client.query("BEGIN");

    const appointment_id = await resolveAppointmentId(req.body.appointment_id, {
      create: true,
      db: client,
    });
    if (!appointment_id) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: NO_APPOINTMENT_ERROR });
    }

    // patient_id + next attempt number
    const appt = await client.query("SELECT patient_id FROM appointments WHERE id=$1", [
      appointment_id,
    ]);
    if (!appt.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Appointment not found" });
    }
    const patient_id = appt.rows[0].patient_id;
    const cnt = await client.query(
      "SELECT COUNT(*)::int AS c FROM call_attempts WHERE appointment_id=$1",
      [appointment_id],
    );
    const attempt_no = cnt.rows[0].c + 1;

    const ins = await client.query(
      `INSERT INTO call_attempts
       (appointment_id, patient_id, attempt_no, outcome, called_by, notes, duration_mins, reschedule_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        appointment_id,
        patient_id,
        attempt_no,
        outcome,
        called_by || null,
        notes || null,
        duration_mins || null,
        reschedule_date || null,
      ],
    );

    // Mirror latest attempt onto the appointment summary columns
    await client.query(
      `UPDATE appointments
       SET call_status = $1,
           call_made_by = COALESCE($2, call_made_by),
           call_date = CURRENT_DATE,
           call_notes = COALESCE($3, call_notes),
           call_reschedule_date = COALESCE($4, call_reschedule_date)
       WHERE id = $5`,
      [outcome, called_by || null, notes || null, reschedule_date || null, appointment_id],
    );

    await logAppointmentEvent(client, {
      appointmentId: appointment_id,
      field: "call_logged",
      label: "Call logged",
      newValue: [callLabel(outcome), called_by && `called by ${called_by}`, notes]
        .filter(Boolean)
        .join(" · "),
      actor,
    });

    // The call just happened, so the "calling now" flag has served its purpose.
    await releaseClaim(client, appointment_id);

    await client.query("COMMIT");
    await noteGhmEdit(appointment_id, actor, "call");
    res.status(201).json(ins.rows[0]);
  } catch (e) {
    await client.query("ROLLBACK");
    handleError(res, e, "Call attempt create");
  } finally {
    client.release();
  }
});

// DELETE /api/call-attempts/:id — remove an attempt, renumber the rest,
// and re-sync the appointment summary to the new latest attempt.
router.delete("/call-attempts/:id", async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      "SELECT appointment_id, outcome, called_by, called_at, notes FROM call_attempts WHERE id=$1",
      [req.params.id],
    );
    if (!found.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Call attempt not found" });
    }
    const apptId = found.rows[0].appointment_id;
    const holder = await heldByOther(req, apptId, client);
    if (holder) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: lockedBy(holder) });
    }
    const gone = found.rows[0];
    await logAppointmentEvent(client, {
      appointmentId: apptId,
      field: "call_log_deleted",
      label: "Call log deleted",
      oldValue: [
        callLabel(gone.outcome),
        gone.called_by && `called by ${gone.called_by}`,
        new Date(gone.called_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
        gone.notes,
      ]
        .filter(Boolean)
        .join(" · "),
      actor: claimant(req),
    });

    await client.query("DELETE FROM call_attempts WHERE id=$1", [req.params.id]);

    // Renumber remaining attempts sequentially by time
    await client.query(
      `WITH ordered AS (
         SELECT id, ROW_NUMBER() OVER (ORDER BY called_at ASC, id ASC) AS rn
         FROM call_attempts WHERE appointment_id=$1
       )
       UPDATE call_attempts c SET attempt_no = o.rn
       FROM ordered o WHERE c.id = o.id`,
      [apptId],
    );

    // Re-sync appointment summary to the latest remaining attempt (or reset)
    const latest = await client.query(
      `SELECT outcome, called_by, notes, reschedule_date, called_at
       FROM call_attempts WHERE appointment_id=$1
       ORDER BY called_at DESC, id DESC LIMIT 1`,
      [apptId],
    );
    if (latest.rows.length) {
      const l = latest.rows[0];
      await client.query(
        `UPDATE appointments
         SET call_status=$1, call_made_by=$2, call_notes=$3,
             call_reschedule_date=$4, call_date=$5::date
         WHERE id=$6`,
        [l.outcome, l.called_by, l.notes, l.reschedule_date, l.called_at, apptId],
      );
    } else {
      // no attempts left — clear the summary back to "not called"
      await client.query(
        `UPDATE appointments
         SET call_status='pending', call_made_by=NULL, call_notes=NULL,
             call_reschedule_date=NULL, call_date=NULL
         WHERE id=$1`,
        [apptId],
      );
    }

    await client.query("COMMIT");
    await noteGhmEdit(apptId, claimant(req), "call");
    res.json({ ok: true, appointment_id: apptId });
  } catch (e) {
    await client.query("ROLLBACK");
    handleError(res, e, "Call attempt delete");
  } finally {
    client.release();
  }
});

// GET /api/ghm-appointments/doctors — bookable doctors with appointment counts.
// Every ACTIVE doctor (from the doctors table) is included even with zero
// bookings, so a freshly-added doctor is immediately bookable. Legacy doctor
// names that only exist on past appointments are kept too.
const DOCTORS_CACHE_MS = 2 * 60 * 1000;
let doctorsCache = null;

router.get("/ghm-appointments/doctors", async (_req, res) => {
  try {
    if (doctorsCache && Date.now() - doctorsCache.at < DOCTORS_CACHE_MS) {
      return res.json(doctorsCache.rows);
    }
    const r = await pool.query(
      `WITH appt AS (
         SELECT doctor_name, COUNT(*)::int AS cnt
           FROM appointments
          WHERE doctor_name IS NOT NULL
          GROUP BY doctor_name
       )
       SELECT doctor_name, cnt FROM (
         -- active clinical doctors (consultant/MO), with their count if any.
         -- Non-clinical staff (nurse/lab/reception/etc.) are not bookable.
         SELECT d.name AS doctor_name, COALESCE(a.cnt, 0) AS cnt
           FROM doctors d
           LEFT JOIN appt a ON a.doctor_name = d.name
          WHERE d.is_active AND lower(d.role) IN ('consultant', 'mo')
         UNION
         -- legacy appointment names not matching an active doctor
         SELECT a.doctor_name, a.cnt
           FROM appt a
          WHERE a.doctor_name NOT IN ('N/A','Dr. Hospital Admin')
            AND NOT EXISTS (SELECT 1 FROM doctors d WHERE d.is_active AND d.name = a.doctor_name)
       ) u
       ORDER BY cnt DESC, doctor_name ASC`,
    );
    doctorsCache = { at: Date.now(), rows: r.rows };
    res.json(r.rows);
  } catch (e) {
    handleError(res, e, "GHM doctors list");
  }
});

// POST /api/ghm-appointments/biomarkers — latest 2 HbA1c & FBS per patient
// Body: { patient_ids: [1,2,3] } → { "1": { hba1c: [{v,d},..], fbs: [..] }, ... }
router.post("/ghm-appointments/biomarkers", async (req, res) => {
  try {
    const ids = (req.body?.patient_ids || []).filter((x) => Number.isInteger(x));
    if (!ids.length) return res.json({});

    const r = await pool.query(
      `SELECT patient_id, canonical_name, result, result_text, unit, test_date, rn
       FROM (
         SELECT lr.patient_id, lr.canonical_name, lr.result, lr.result_text, lr.unit, lr.test_date,
                ROW_NUMBER() OVER (
                  PARTITION BY lr.patient_id, lr.canonical_name
                  ORDER BY lr.test_date DESC NULLS LAST, lr.created_at DESC
                ) AS rn
         FROM lab_results lr
         WHERE lr.patient_id = ANY($1::int[])
           AND lr.canonical_name IN ('HbA1c','FBS')
       ) t
       WHERE rn <= 2
       ORDER BY patient_id, canonical_name, rn`,
      [ids],
    );

    const out = {};
    for (const row of r.rows) {
      const pid = row.patient_id;
      const key = row.canonical_name === "HbA1c" ? "hba1c" : "fbs";
      out[pid] = out[pid] || { hba1c: [], fbs: [] };
      out[pid][key].push({
        v: row.result ?? row.result_text,
        unit: row.unit || "",
        d: row.test_date,
      });
    }
    res.json(out);
  } catch (e) {
    handleError(res, e, "GHM biomarkers");
  }
});

router.post("/ghm-appointments/last-visit", async (req, res) => {
  try {
    const ids = (req.body?.patient_ids || []).filter((x) => Number.isInteger(x));
    if (!ids.length) return res.json({});
    const before = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.before || ""))
      ? req.body.before
      : null;

    const r = await pool.query(
      `WITH visits AS (
         SELECT a.patient_id, a.appointment_date::date AS d
           FROM appointments a
          WHERE a.patient_id = ANY($1::int[])
            AND a.status = ANY(${ATTENDED_STATUSES})
            AND a.appointment_date < COALESCE($2::date, ${IST_TODAY} + 1)
            AND (a.appointment_date < ${IST_TODAY} OR a.status = ANY(${FINISHED_STATUSES}))
            AND ${NOT_LAB_ONLY("a")}
         UNION ALL
         SELECT c.patient_id, c.visit_date::date
           FROM consultations c
          WHERE c.patient_id = ANY($1::int[])
            AND c.visit_date::date < COALESCE($2::date, ${IST_TODAY} + 1)
       ),
       last AS (
         SELECT patient_id, MAX(d) AS d FROM visits GROUP BY patient_id
       ),
       tests AS (
         SELECT a.patient_id, MAX(a.appointment_date)::date AS d
           FROM appointments a
          WHERE a.patient_id = ANY($1::int[])
            AND a.status = ANY(${ATTENDED_STATUSES})
            AND a.appointment_date < COALESCE($2::date, ${IST_TODAY} + 1)
            AND (a.appointment_date < ${IST_TODAY} OR a.status = ANY(${FINISHED_STATUSES}))
            AND NOT ${NOT_LAB_ONLY("a")}
          GROUP BY a.patient_id
       ),
       names AS (
         SELECT c.patient_id, TRIM(c.con_name) AS name, 'doctor' AS kind, 0 AS src_rank
           FROM consultations c JOIN last l ON l.patient_id = c.patient_id AND c.visit_date::date = l.d
          WHERE NULLIF(TRIM(c.con_name), '') IS NOT NULL
         UNION ALL
         SELECT c.patient_id, TRIM(c.mo_name), 'mo', 0
           FROM consultations c JOIN last l ON l.patient_id = c.patient_id AND c.visit_date::date = l.d
          WHERE NULLIF(TRIM(c.mo_name), '') IS NOT NULL
         UNION ALL
         SELECT v.patient_db_id, TRIM(fs.assigned_staff_name),
                CASE WHEN fs.assigned_role = 'mo' THEN 'mo' ELSE 'doctor' END, 1
           FROM flow_visit_steps fs
           JOIN flow_visits v ON v.id = fs.visit_id
           JOIN last l ON l.patient_id = v.patient_db_id AND v.visit_date::date = l.d
          WHERE fs.assigned_role IN ('mo', 'sd', 'chief', 'consultant', 'doctor')
            AND fs.status = 'completed'
            AND NULLIF(TRIM(fs.assigned_staff_name), '') IS NOT NULL
         UNION ALL
         SELECT a.patient_id, TRIM(a.doctor_name), 'doctor', 2
           FROM appointments a JOIN last l ON l.patient_id = a.patient_id AND a.appointment_date = l.d
          WHERE a.status = ANY(${ATTENDED_STATUSES})
            AND NULLIF(TRIM(a.doctor_name), '') IS NOT NULL
            AND TRIM(a.doctor_name) NOT IN ('N/A', 'Dr. Hospital Admin')
         UNION ALL
         SELECT a.patient_id, TRIM(a.assigned_mo), 'mo', 2
           FROM appointments a JOIN last l ON l.patient_id = a.patient_id AND a.appointment_date = l.d
          WHERE a.status = ANY(${ATTENDED_STATUSES})
            AND NULLIF(TRIM(a.assigned_mo), '') IS NOT NULL
       )
       SELECT COALESCE(l.patient_id, t.patient_id) AS patient_id, l.d::text AS date,
              CASE WHEN l.d IS NULL OR t.d > l.d THEN t.d::text END AS tests_date,
              (SELECT n.name FROM names n WHERE n.patient_id = l.patient_id AND n.kind = 'doctor'
                ORDER BY n.src_rank LIMIT 1) AS doctor,
              (SELECT n.name FROM names n WHERE n.patient_id = l.patient_id AND n.kind = 'mo'
                ORDER BY n.src_rank LIMIT 1) AS mo
         FROM last l
         FULL JOIN tests t ON t.patient_id = l.patient_id`,
      [ids, before],
    );

    res.json(
      Object.fromEntries(
        r.rows.map((row) => [
          row.patient_id,
          { date: row.date, doctor: row.doctor, mo: row.mo, testsDate: row.tests_date },
        ]),
      ),
    );
  } catch (e) {
    handleError(res, e, "GHM last visit");
  }
});

// GET /api/ghm-appointments/slot-counts?dates=YYYY-MM-DD,... — real bookings in
// each arrival hour of those dates, counted the same way as the Consultant slots
// panel (booked slot, cancelled and no-show left out). Keyed by the start hour.
router.get("/ghm-appointments/slot-counts", async (req, res) => {
  try {
    const dates = [
      ...new Set(
        String(req.query.dates || "")
          .split(",")
          .map((d) => d.trim())
          .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
      ),
    ];
    if (!dates.length) return res.json({});

    const booked = await pool.query(
      `SELECT a.appointment_date::text AS date,
              a.time_slot              AS slot,
              a.doctor_name            AS doctor,
              COUNT(*)::int            AS count
         FROM appointments a
        WHERE a.appointment_date = ANY($1::date[])
          AND a.status NOT IN ('cancelled', 'no_show')
        GROUP BY 1, 2, 3`,
      [dates],
    );

    const out = {};
    const add = (bucket, hour, count) => {
      bucket[hour] = (bucket[hour] || 0) + count;
    };
    for (const row of booked.rows) {
      const hour = slotStartHour(row.slot);
      if (hour === null) continue;
      const day = (out[row.date] = out[row.date] || { all: {}, doctors: {} });
      add(day.all, hour, row.count);
      const key = slotDoctorKey(row.doctor);
      if (key) add((day.doctors[key] = day.doctors[key] || {}), hour, row.count);
    }
    res.json(out);
  } catch (e) {
    handleError(res, e, "GHM slot counts");
  }
});

// GET /api/ghm-appointments/category-counts?date=YYYY-MM-DD
// How many of the DAY's visits sit in each discount category. Day-scoped on
// purpose: it is the day's mix, so it must not move when the sheet is filtered
// to one doctor.
router.get("/ghm-appointments/category-counts", async (req, res) => {
  try {
    const date = req.query.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || "")))
      return res.status(400).json({ error: "date=YYYY-MM-DD required" });

    // Read the scheme list from the table, not the shared seed: this module
    // runs on the server, where nothing hydrates that cache, so a scheme added
    // this morning would be counted as zero forever.
    const schemes = await listSchemes();
    const codes = schemes.map((s) => s.code);

    const r = await pool.query(
      `SELECT patient_category AS category, COUNT(*)::int AS count
         FROM appointments
        WHERE appointment_date = $1
          AND patient_category = ANY($2::text[])
        GROUP BY 1`,
      [date, codes],
    );

    const out = {};
    // The cap travels with the count so the sheet can render "ECHS 8/10" from
    // one response instead of joining two.
    for (const s of schemes) out[s.code] = { count: 0, cap: s.daily_cap ?? null };
    for (const row of r.rows) if (out[row.category]) out[row.category].count = row.count;
    res.json({ date, categories: out });
  } catch (e) {
    handleError(res, e, "GHM category counts");
  }
});

// Every pill on the /ghm summary bar is also a filter: clicking one narrows
// the list to exactly the rows it counts. Both sides come from this one
// registry — the key is the summary column the pill reads AND the bucket name
// the list accepts — so a pill's number and the rows it opens cannot drift
// apart. Each entry takes the row alias and the call-status expression to
// count against, because the list scopes call status to today (callStatusToday)
// while the raw column holds the last call whenever it was made.

const HAS_PREFERRED_SLOT = (a) =>
  `(${a}.preferred_date IS NOT NULL AND NULLIF(TRIM(${a}.preferred_time_slot), '') IS NOT NULL)`;
const BOOKED_DAY = (a) =>
  `CASE WHEN ${HAS_PREFERRED_SLOT(a)} THEN ${a}.preferred_date
        ELSE GREATEST(${a}.appointment_date, ${a}.preferred_date) END`;
const BOOKED_DATE = (a) => `(${BOOKED_DAY(a)})::text`;
const PREFERRED_BOOKING_ELSEWHERE = (a, d) =>
  `CASE WHEN ${HAS_PREFERRED_SLOT(a)} AND ${a}.preferred_date <> ${d}
             AND ${a}.preferred_date >= ${IST_TODAY}
        THEN ${a}.preferred_date END`;
const HAS_SLOT = (a) =>
  `COALESCE(NULLIF(TRIM(${a}.time_slot), ''), NULLIF(TRIM(${a}.reporting_time_slot), '')) IS NOT NULL`;
const BOOKED_ON_DAY = (a, d) => `COALESCE(${a}.appointment_date = ${d} AND ${HAS_SLOT(a)}, FALSE)`;
const PREFERRED_SLOT_FOR = (a, d) =>
  `COALESCE(COALESCE(${a}.preferred_date, ${ownFu(a)}) >= ${d} AND NULLIF(TRIM(${a}.preferred_time_slot), '') IS NOT NULL, FALSE)`;
const BOOKED_FOR = (a, d) => `(${PREFERRED_SLOT_FOR(a, d)} OR EXISTS (
  SELECT 1 FROM appointments b
   WHERE b.patient_id = ${a}.patient_id
     AND b.appointment_date >= ${d}
     AND ${HAS_SLOT("b")}
     AND b.status NOT IN ('cancelled', 'no_show')
     AND COALESCE(b.booking_status, '') <> 'cancelled'
     AND ${NOT_LAB_ONLY("b")}))`;
const NOT_BOOKED = (a, d) => `(NOT ${BOOKED_ON_DAY(a, d)} AND NOT ${BOOKED_FOR(a, d)})`;
const BOOKED_FOR_DAY = (a, d) =>
  `(${BOOKED_ON_DAY(a, d)} OR COALESCE(${a}.preferred_date = ${d}
     AND NULLIF(TRIM(${a}.preferred_time_slot), '') IS NOT NULL, FALSE))`;
const BOOKING_NO_SLOT = (a) =>
  `(COALESCE(${a}.booking_status, '') = 'booked' AND NOT ${HAS_PREFERRED_SLOT(a)}
    AND COALESCE(${BOOKED_DAY(a)} >= ${IST_TODAY}, FALSE))`;
const BOOKING_LAPSED = (a) =>
  `(COALESCE(${a}.booking_status, '') = 'booked'
    AND NOT COALESCE(${BOOKED_DAY(a)} >= ${IST_TODAY}, FALSE)
    AND NOT EXISTS (
      SELECT 1 FROM appointments kept
       WHERE (kept.id = ${a}.id OR kept.patient_id = ${a}.patient_id)
         AND kept.appointment_date >= ${BOOKED_DAY(a)}
         AND kept.status = ANY(${ATTENDED_STATUSES})
         AND ${NOT_LAB_ONLY("kept")}))`;

const ATTENDED_STATUSES = `'{"seen","completed","checkedin","in_visit","in-progress"}'::text[]`;
const FINISHED_STATUSES = `'{"seen","completed"}'::text[]`;

const CANCELLED_ROW = cancelledBooking;

const SHOWN_FOLLOW_UP = (a) => `COALESCE(
                  ${ownFu(a)},
                  (SELECT prev.follow_up_date
                   FROM appointments prev
                   WHERE prev.file_no = ${a}.file_no
                     AND prev.file_no IS NOT NULL
                     AND prev.follow_up_date IS NOT NULL
                     AND prev.appointment_date <= ${a}.appointment_date
                     AND prev.follow_up_date >= ${a}.appointment_date
                   ORDER BY prev.appointment_date DESC NULLS LAST
                   LIMIT 1)
                )`;

const SHOWN_PREFERRED = (a) =>
  `(SELECT ${latestPlan("date", a)} FROM (SELECT 1) AS one ${latestPlanJoin(a)})`;

const DUE_ON_DAY = (a, d) =>
  `(COALESCE(COALESCE(${SHOWN_PREFERRED(a)}, ${SHOWN_FOLLOW_UP(a)}, ${a}.appointment_date) = ${d}, FALSE)
    AND NOT COALESCE(${a}.preferred_date IS NULL AND ${a}.call_reschedule_date > ${d}, FALSE))`;

const MOVED_PAST_DAY = (a, d) =>
  `COALESCE(COALESCE(${a}.preferred_date, ${a}.call_reschedule_date) > ${d}, FALSE)`;

const SAME_PATIENT = (o, a) => `(${o}.patient_id = ${a}.patient_id OR ${o}.file_no = ${a}.file_no)`;

const WAS_BOOKED = (a, d) =>
  `(COALESCE(${a}.booking_status, '') = 'booked'
    OR EXISTS (
      SELECT 1 FROM appointments sib
       WHERE ${SAME_PATIENT("sib", a)}
         AND sib.id <> ${a}.id
         AND sib.booking_status = 'booked'
         AND (sib.preferred_date = ${d} OR sib.appointment_date = ${d}))
    OR EXISTS (
      SELECT 1 FROM appointments kept
        JOIN appointment_change_log kl ON kl.appointment_id = kept.id
       WHERE ${SAME_PATIENT("kept", a)}
         AND kl.field = 'booking_status'
         AND kl.old_value = 'booked'
         AND kl.changed_by = 'Visit completed'
         AND (kl.changed_at AT TIME ZONE 'Asia/Kolkata')::date = ${d}))`;

const CAME_ON_DAY = (a, d) =>
  `COALESCE(${a}.appointment_date = ${d} AND LOWER(${a}.status) = ANY(${ATTENDED_STATUSES}), FALSE)`;

const BARE_NAME = (value) =>
  `NULLIF(regexp_replace(
     regexp_replace(lower(${value}), '^\\s*(mr|mrs|ms|miss|dr|master|baby|smt)[.\\s]+', ''),
     '[^a-z]', '', 'g'), '')`;

// A patient whose follow-up fell on this day but whose date has since moved to a
// later day (by the desk or an approved app request). They stay in the day's full
// list marked Rescheduled, but every filter except Rescheduled leaves them out —
// they are not coming that day, so they don't belong in any worklist for it.
// Scheme filters are a patient attribute, not a worklist, so they keep them.
const MOVED_AWAY = (a, d) =>
  `(${NOT_ARRIVED(a, d)}
    AND COALESCE(${a}.appointment_date <> ${d}, TRUE)
    AND NOT ${livePreferredOn(a, d)}
    AND ${MOVED_PAST_DAY(a, d)})`;

const SHOWS_MOVED = "pending_rescheduled";

// The day summary works it out once per row in a subquery, as this column,
// rather than repeating MOVED_AWAY inside every pill's count.
const MOVED_COLUMN = "ghm_moved_away";

const filtersOutMoved = (name) => name !== SHOWS_MOVED && !CAT_BUCKET_RE.test(name);

const hideMovedFrom = (buckets, a, d, dayList) =>
  dayList && buckets.some(filtersOutMoved) && !buckets.includes(SHOWS_MOVED)
    ? ` AND NOT ${MOVED_AWAY(a, d)}`
    : "";

const STILL_DUE = (a, d, dayList) => (dayList ? DUE_ON_DAY(a, d) : `NOT ${MOVED_PAST_DAY(a, d)}`);

const NOT_ARRIVED = (a, d) =>
  `(NOT ${CANCELLED_ROW(a)} AND NOT COALESCE(${a}.appointment_date = ${d} AND LOWER(${a}.status) IN ('seen', 'completed', 'in_visit', 'checkedin', 'prepped', 'no_show'), FALSE))`;

const SUMMARY_BUCKETS = {
  came: (a) => `${a}.show_no_show = 'Show'`,
  no_show: (a) => `${a}.show_no_show = 'No Show'`,
  pending_show: (a, cs, d, dayList) => `(${NOT_ARRIVED(a, d)} AND ${STILL_DUE(a, d, dayList)})`,
  pending_booked: (a, cs, d, dayList) =>
    `(${a}.booking_status = 'booked' AND ${SUMMARY_BUCKETS.pending_show(a, cs, d, dayList)})`,
  pending_not_connected: (a, cs, d, dayList) =>
    `(COALESCE(${a}.booking_status, '') IN ('', 'not_connected') AND ${SUMMARY_BUCKETS.pending_show(a, cs, d, dayList)})`,
  pending_rescheduled: (a, cs, d, dayList) =>
    `(${NOT_ARRIVED(a, d)} AND NOT (COALESCE(${a}.booking_status, '') IN ('', 'booked', 'not_connected') AND ${STILL_DUE(a, d, dayList)}))`,
  not_called: (a, cs, d) =>
    `(CASE WHEN ${d}::date = ${IST_TODAY}
           THEN (${cs} IS NULL OR ${cs} IN ('', 'pending'))
                AND NOT COALESCE(${a}.appointment_date = ${d} AND ${a}.status = ANY(${ATTENDED_STATUSES}), FALSE)
           ELSE ${NOT_BOOKED(a, d)} END)`,
  called: (a, cs) => `${cs} = 'called'`,
  not_picked: (a, cs) => `${cs} = 'not_picked'`,
  unreachable: (a, cs) => `${cs} = ANY(${pgArray(UNREACHABLE_STATUSES)})`,
  rescheduled: (a, cs) => `${cs} = 'rescheduled'`,
  new_patient: (a, cs, d) => `NOT ${SUMMARY_BUCKETS.follow_up(a, cs, d)}`,
  follow_up: (a, cs, d) =>
    `((${a}.visit_type IS NOT NULL AND LOWER(${a}.visit_type) NOT LIKE 'new%') OR COALESCE(${a}.appointment_date < ${d}, FALSE))`,
  home_collection: (a) => `${a}.home_collection`,
  coming_today: (a, cs, d) =>
    `(NOT ${CANCELLED_ROW(a)} AND CASE WHEN ${a}.preferred_date IS NOT NULL
          THEN ${livePreferredOn(a, d)}
          ELSE COALESCE(${a}.own_follow_up_date = ${d} OR ${a}.appointment_date = ${d}, FALSE) END
      AND ${BOOKED_FOR_DAY(a, d)} AND ${WAS_BOOKED(a, d)})`,
  walk_in: (a, cs, d) => `(${CAME_ON_DAY(a, d)} AND NOT ${WAS_BOOKED(a, d)})`,
  // "Booked" means the patient HAS an appointment on this date — the sheet
  // booking itself counts, not only the ones a caller marked by hand. Keying it
  // on booking_status alone put 55 of 2 Sep's 59 confirmed appointments in the
  // "Not Booked" bucket, so the callers' worklist was mostly people already
  // coming. `d` is the SQL placeholder holding the date, which differs between
  // the day list ($1) and the lookup branch.
  // COALESCE on both sides on purpose: booking_status is NULL on most rows and
  // appointment_date can be NULL, and in SQL `NOT (false OR NULL)` is NULL —
  // which silently put those rows in NEITHER bucket, so the two pills stopped
  // summing to the day's total.
  booked: (a, cs, d) => `(${BOOKED_ON_DAY(a, d)} OR ${BOOKED_FOR(a, d)})`,
  not_booked: (a, cs, d) => NOT_BOOKED(a, d),
  not_booked_active: (a, cs, d) => `(${NOT_BOOKED(a, d)} AND NOT ${CANCELLED_ROW(a)})`,
  cancelled: (a) => CANCELLED_ROW(a),
  // One summary column per scheme. Built at import time from the seed, which is
  // why it is still the seed and not the table: `summaryCols` emits a fixed
  // column list into SQL and cannot await. The seed and the table hold the same
  // codes today; a scheme added later is filterable (see `summaryBucket`) but
  // does not get its own count column until the sheet is reworked to ask for
  // the list first. Noted in 33-PATIENT-SCHEME-PLAN.md.
  ...Object.fromEntries(
    CATEGORY_VALUES.map((v) => [`cat_${v}`, (a) => `${a}.patient_category = '${v}'`]),
  ),
};

// A scheme code is [a-z0-9_], so a `cat_` bucket for one the seed does not know
// is still safe to inline — and filtering by a newly added scheme has to work
// the day it is added, not the next deploy.
const CAT_BUCKET_RE = /^cat_([a-z0-9_]{2,32})$/;

// "Total" is the cleared state, not a bucket, so it filters nothing.
const summaryBucket = (v) => {
  const name = String(v ?? "");
  if (Object.hasOwn(SUMMARY_BUCKETS, name)) return name;
  return CAT_BUCKET_RE.test(name) ? name : null;
};

const CALL_BUCKETS = ["not_called", "called", "not_picked", "unreachable", "rescheduled"];

const bucketGroup = (name) =>
  CAT_BUCKET_RE.test(name) ? "category" : CALL_BUCKETS.includes(name) ? "calling" : "appointment";

const summaryBucketList = (v) =>
  Object.values(
    Object.fromEntries(
      String(v ?? "")
        .split(",")
        .map(summaryBucket)
        .filter(Boolean)
        .map((name) => [bucketGroup(name), name]),
    ),
  );

const bucketWhere = (name, a, callStat = null, dateParam = "$1", dayList = false) => {
  if (Object.hasOwn(SUMMARY_BUCKETS, name)) {
    return SUMMARY_BUCKETS[name](a, callStat || `${a}.call_status`, dateParam, dayList);
  }
  const m = CAT_BUCKET_RE.exec(name);
  if (m) return `${a}.patient_category = '${m[1]}'`;
  throw Object.assign(new Error(`Unknown bucket: ${name}`), { status: 400 });
};

const bucketsWhere = (names, a, callStat = null, dateParam = "$1", dayList = false) =>
  names.map((name) => bucketWhere(name, a, callStat, dateParam, dayList)).join(" AND ");

const summaryCols = (a, callStat = null, dateParam = "$1", buckets = [], dayList = false) => {
  const cs = callStat || `${a}.call_status`;
  const otherGroups = (name) => buckets.filter((b) => bucketGroup(b) !== bucketGroup(name));
  const scoped = (name, cond) => {
    const others = otherGroups(name);
    return others.length ? `${cond} AND ${bucketsWhere(others, a, cs, dateParam, dayList)}` : cond;
  };
  const moved = dayList ? `${a}.${MOVED_COLUMN}` : null;
  const shown = (name, cond) =>
    moved && filtersOutMoved(name) ? `(${cond}) AND NOT ${moved}` : cond;
  const hideInFiltered = moved && buckets.some(filtersOutMoved) && !buckets.includes(SHOWS_MOVED);
  return `
  COUNT(*)::int AS total,
  ${buckets.length ? `COUNT(*) FILTER (WHERE ${bucketsWhere(buckets, a, cs, dateParam, dayList)}${hideInFiltered ? ` AND NOT ${moved}` : ""})::int AS filtered,` : ""}
  ${Object.entries(SUMMARY_BUCKETS)
    .map(
      ([name, cond]) =>
        `COUNT(*) FILTER (WHERE ${shown(name, scoped(name, cond(a, cs, dateParam, dayList)))})::int AS ${name}`,
    )
    .join(",\n  ")}`;
};

// Hard ceiling for an export=1 response. Well above a real day's list (the
// busiest date in the table is a few hundred) and above every lookup result
// seen so far, so it only ever trips on a runaway query.
// Hide blocked patients from a list. Join-independent on purpose: the `where`
// built here is shared between the row query (which joins `patients`) and the
// summary count query (which does not), so it must not reference that join.
const NOT_BLOCKED = (a = "a") =>
  ` AND NOT EXISTS (SELECT 1 FROM patients bp WHERE bp.id = ${a}.patient_id AND bp.is_blocked)`;

const EXPORT_MAX = 5000;

// Every appointment-shaped column a lookup row carries, blanked. A patient
// whose history lives only in `consultations` has none of them, and the list
// reads these keys unconditionally, so they must be present and null rather
// than missing.
const NO_APPOINTMENT_ROW = {
  appointment_date: null,
  time_slot: null,
  reporting_time_slot: null,
  booking_status: null,
  visit_type: null,
  appointment_type: null,
  booking_source: null,
  booked_by_name: null,
  booking_date: null,
  booked_at: null,
  condition: null,
  chief_complaint: null,
  insurance_taken: null,
  how_did_you_know: null,
  referred_by_doctor_name: null,
  earlier_slot_given: null,
  show_no_show: null,
  status: null,
  requested_by_cc: null,
  cc_remark_date: null,
  misc_notes: null,
  reports_uploaded: null,
  will_get_test_at_gini: null,
  whatsapp_message: null,
  additional_whatsapp_msg: null,
  notes: null,
  is_walkin: null,
  age: null,
  sex: null,
  call_made_by: null,
  call_date: null,
  calling_by: null,
  calling_by_id: null,
  calling_since: null,
  call_notes: null,
  call_reschedule_date: null,
  pt_recovery: null,
  preferred_date: null,
  preferred_doctor: null,
  preferred_time_slot: null,
  home_collection: false,
  patient_category: null,
  healthray_follow_up: null,
  mode_of_appointment: null,
  assigned_mo: null,
  prescription_explained_by: null,
  call_status_any: null,
  call_status: null,
  via_preferred: false,
  is_booked: false,
  follow_up_date: null,
};

// GET /api/ghm-appointments — list by date + optional doctor
router.get("/ghm-appointments/display-settings", async (_req, res) => {
  try {
    res.json({ slots_from_schedule: await ghmSlotsFromSchedule() });
  } catch (e) {
    handleError(res, e, "GHM display settings");
  }
});

router.get("/ghm-appointments", async (req, res) => {
  try {
    const { date, doctor, status, mode, page = 1, limit = 50 } = req.query;
    const d = date || new Date().toISOString().split("T")[0];
    // export=1 returns the WHOLE list for the query in one response — the sheet
    // exports need every row of the date, and paging them out 100 at a time was
    // both slow and a chance to miss rows if the data shifted between pages. The
    // cap is a runaway guard, not a page size; the response says whether it hit.
    const exportAll = ["1", "true", "yes"].includes(String(req.query.export || "").toLowerCase());
    const effLimit = exportAll ? EXPORT_MAX : Math.min(100, Math.max(1, +limit || 50));
    const offset = exportAll ? 0 : (Math.max(1, +page) - 1) * effLimit;

    if (mode === "changes") {
      const { from, to } = changesRange(req.query.from, req.query.to);
      return res.json(
        await listStatusChanges(pool, {
          from,
          to,
          kind: String(req.query.kind || ""),
          q: req.query.q,
          doctor,
          by: String(req.query.by || "").trim() || null,
          limit: effLimit,
          offset,
        }),
      );
    }

    const params = [d];

    const homeOnly = ["1", "true", "yes"].includes(
      String(req.query.home_collection || "").toLowerCase(),
    );
    const homeSample = String(req.query.home_sample || "").toLowerCase();
    const homeOpts = { reception: await homeSamplesReady() };
    const homeCond =
      homeSample === "pending"
        ? ` AND a.home_collection IS TRUE AND ${BOOKING_HOME_SAMPLE_SQL("a", homeOpts)} IS NULL`
        : homeSample === "collected"
          ? ` AND a.home_collection IS TRUE AND ${BOOKING_HOME_SAMPLE_SQL("a", homeOpts)} IS NOT NULL`
          : homeOnly
            ? " AND a.home_collection IS TRUE"
            : "";
    const apptMode = String(req.query.appt_mode || "").toLowerCase();
    const modeCond =
      apptMode === "online"
        ? " AND LOWER(COALESCE(a.appointment_type, '')) = 'online'"
        : apptMode === "physical"
          ? " AND LOWER(COALESCE(a.appointment_type, '')) <> 'online'"
          : "";
    const meId = Number(req.doctor?.doctor_id) || 0;
    const assignment = (extra = "") =>
      `(SELECT 1 FROM obt_call_assignments oca
         WHERE oca.work_date = ${IST_TODAY} AND oca.patient_id = a.patient_id${extra})`;
    const callsParam = String(req.query.calls || "");
    const memberId = Number(callsParam.match(/^member:(\d+)$/)?.[1]) || 0;
    const callsCond = memberId
      ? ` AND EXISTS ${assignment(` AND oca.assigned_to_id = ${memberId}`)}`
      : {
          mine: ` AND EXISTS ${assignment(` AND oca.assigned_to_id = ${meId}`)}`,
          unassigned: ` AND NOT EXISTS ${assignment()}`,
        }[callsParam] || "";

    // Summary-pill filter, one pill per section (Appointments, Calling,
    // Categories), ANDed. Each section's pills keep their own section's split
    // and are counted within the other sections' active pills, so Booked +
    // Need to Call shows how many booked patients still need a call.
    const buckets = summaryBucketList(req.query.bucket);

    const baseCols = `a.id, a.appointment_date, a.time_slot, a.reporting_time_slot,
                a.doctor_name, a.patient_name, a.file_no, a.phone, a.alt_phone,
                a.booking_status,
                a.visit_type, a.appointment_type, a.booking_source,
                a.booked_by_name, a.booking_date, a.created_at AS booked_at,
                (a.appointment_date - (a.created_at AT TIME ZONE 'Asia/Kolkata')::date) AS booking_gap_days,
                (${IST_TODAY} - (a.created_at AT TIME ZONE 'Asia/Kolkata')::date) AS booked_days_ago,
                a.condition, a.chief_complaint,
                a.insurance_taken, a.how_did_you_know, a.referred_by_doctor_name,
                a.earlier_slot_given, a.show_no_show, a.status,
                a.requested_by_cc, a.cc_remark_date, a.misc_notes,
                a.reports_uploaded, a.will_get_test_at_gini,
                a.whatsapp_message, a.additional_whatsapp_msg,
                a.notes, a.is_walkin, a.age, a.sex,
                a.call_made_by, a.call_date,
                ${claimCols("a")},
                a.call_notes, a.call_reschedule_date, a.pt_recovery,
                ${latestPlan("date")} AS preferred_date,
                ${latestPlan("doctor")} AS preferred_doctor,
                ${latestPlan("time_slot")} AS preferred_time_slot,
                (CASE WHEN lp.stale THEN NULL ELSE lp.set_by END) AS preferred_set_by,
                (CASE WHEN lp.stale THEN NULL ELSE lp.set_by_id END) AS preferred_set_by_id,
                (CASE WHEN lp.stale THEN NULL ELSE lp.set_at END) AS preferred_set_at,
                COALESCE(a.home_collection, FALSE) AS home_collection,
                CASE WHEN a.home_collection IS TRUE THEN ${BOOKING_HOME_SAMPLE_SQL("a", homeOpts)} END
                  AS home_sample,
                CASE WHEN a.home_collection IS TRUE
                     THEN COALESCE(${BOOKING_HOME_SAMPLE_SQL("a", homeOpts)}->>'site', 'not_collected') END
                  AS home_sample_status,
                a.home_collection_refused_at, a.home_collection_refusal_reason,
                a.patient_category,
                (SELECT json_build_object('by', l.changed_by, 'at', l.changed_at)
                   FROM appointment_change_log l
                  WHERE l.appointment_id = a.id AND l.changed_by_id IS NOT NULL
                  ORDER BY l.changed_at DESC, l.id DESC
                  LIMIT 1) AS last_change,
                p.id AS patient_id, p.address, p.email,
                COALESCE(p.is_blocked, FALSE) AS is_blocked,
                p.dob AS disp_dob,
                COALESCE(a.age, p.age) AS disp_age,
                COALESCE(a.sex, p.sex) AS disp_sex,
                a.healthray_follow_up,
                ${ONLINE_CONSULT_COL("a")} AS online_consult,
                doctor_off_weekdays(a.doctor_id, a.doctor_name) AS doctor_off_weekdays,
                doctor_open_dates(a.doctor_id, a.doctor_name)::text[] AS doctor_open_dates,
                a.appointment_type AS mode_of_appointment,
                COALESCE(a.assigned_mo, c.mo_name) AS assigned_mo,
                COALESCE(NULLIF(a.prescription_explained_by, ''), NULLIF(st.rx_explained_by, ''),
                  (SELECT d.name
                     FROM giniflow_visits gv
                     JOIN giniflow_visit_events e
                       ON e.visit_id = gv.id AND e.meta->>'explained' = 'true'
                     JOIN doctors d ON d.id = e.actor_id
                    WHERE gv.patient_id = p.id AND gv.visit_date = a.appointment_date
                    ORDER BY e.occurred_at DESC
                    LIMIT 1)) AS prescription_explained_by`;
    const joins = `FROM appointments a
         LEFT JOIN patients p ON p.file_no = a.file_no
         LEFT JOIN consultations c ON c.id = a.consultation_id
         LEFT JOIN station_tracking st ON st.appointment_id = a.id
         ${latestPlanJoin("a")}`;

    if (mode === "missed") {
      const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
      const mParams = [isoDay(req.query.from), isoDay(req.query.to)];
      let mWhere = `WHERE TRUE${NOT_BLOCKED("a")}${homeCond}${modeCond}${callsCond}`;
      if (doctor) {
        mParams.push(`%${doctor}%`);
        mWhere += ` AND (a.doctor_name ILIKE $${mParams.length} OR a.preferred_doctor ILIKE $${mParams.length})`;
      }
      for (const t of String(req.query.q || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 6)) {
        mParams.push(`%${t}%`);
        mWhere += ` AND (a.patient_name ILIKE $${mParams.length} OR a.file_no ILIKE $${mParams.length} OR a.phone ILIKE $${mParams.length} OR alt_phone_text(a.alt_phone) ILIKE $${mParams.length})`;
      }
      const risk = RISK_LEVELS[String(req.query.risk || "")];
      if (risk) mWhere += ` AND ${risk}`;
      const mOrder =
        req.query.sort === "risk"
          ? "h.miss_total DESC, m.missed_date DESC, a.patient_name ASC, a.id ASC"
          : "m.missed_date DESC, a.patient_name ASC, a.id ASC";
      const range = `bounds AS (
          SELECT LEAST(COALESCE($2::date, ${IST_TODAY} - 1), ${IST_TODAY} - 1) AS t
        ),
        missed_range AS (
          SELECT GREATEST(COALESCE($1::date, t - 6), t - ${MISSED_MAX_DAYS - 1}) AS f, t FROM bounds
        )`;
      const pageFirst = req.query.sort !== "risk" && !risk;
      const limitIdx = mParams.length + 1;
      const pageCte = `paged AS MATERIALIZED (
          SELECT m.id, m.file_no, m.missed_date, m.missed_kind, COUNT(*) OVER () AS total_rows
            FROM missed m
            JOIN appointments a ON a.id = m.id
           ${mWhere}
           ORDER BY ${mOrder}
           LIMIT $${limitIdx} OFFSET $${limitIdx + 1}
        )`;
      const missedJoins = joins.replace(
        "FROM appointments a",
        `FROM ${pageFirst ? "paged" : "missed"} m
         JOIN history h ON h.file_no = m.file_no
         JOIN appointments a ON a.id = m.id`,
      );
      const { rows } = await pool.query(
        `WITH ${range},
              ${missedCte("(SELECT f FROM missed_range)", "(SELECT t FROM missed_range)")},
              ${pageFirst ? `${pageCte}, ${historyCte("paged")}` : historyCte()}
         SELECT ${baseCols},
                a.call_status AS call_status_any,
                ${callStatusToday("a")} AS call_status,
                FALSE AS via_preferred,
                FALSE AS is_booked,
                ${BOOKING_LAPSED("a")} AS booking_lapsed,
                ${BOOKING_NO_SLOT("a")} AS booking_no_slot,
                ${BOOKED_DATE("a")} AS booked_for_date,
                ${ownFu("a")} AS follow_up_date,
                m.missed_date::text AS missed_date,
                m.missed_kind,
                h.visit_count,
                h.cancelled_count,
                h.rescheduled_count,
                h.missed_count,
                CASE WHEN h.miss_total >= ${REPEATEDLY_MISSES_AT} THEN 'repeatedly'
                     WHEN h.miss_total >= ${OFTEN_MISSES_AT} THEN 'often' END AS miss_risk,
                (SELECT f::text FROM missed_range) AS range_from,
                (SELECT t::text FROM missed_range) AS range_to,
                ${pageFirst ? "m.total_rows" : "COUNT(*) OVER () AS total_rows"}
         ${missedJoins}
         ${pageFirst ? "" : mWhere}
         ORDER BY ${mOrder}
         ${pageFirst ? "" : `LIMIT $${limitIdx} OFFSET $${limitIdx + 1}`}`,
        [...mParams, effLimit, offset],
      );
      const total = Number(rows[0]?.total_rows || 0);
      return res.json({
        data: rows,
        total,
        summary: {},
        page: +page,
        limit: effLimit,
        totalPages: Math.ceil(total / effLimit),
      });
    }

    if (mode === "lookup") {
      const q = (req.query.q || "").trim();
      if (!q) {
        return res.json({
          data: [],
          total: 0,
          summary: {},
          page: +page,
          limit: effLimit,
          totalPages: 0,
        });
      }

      const tokens = q.split(/\s+/).filter(Boolean).slice(0, 6);
      const tokenConds = tokens
        .map(
          (_, i) =>
            `(a.patient_name ILIKE $${i + 1} OR a.file_no ILIKE $${i + 1} OR a.phone ILIKE $${i + 1} OR alt_phone_text(a.alt_phone) ILIKE $${i + 1})`,
        )
        .join(" AND ");
      // Lookup is still GHM ops, so blocked patients stay hidden here too — they
      // are reachable from /find and the admin Blocked tab.
      const searchWhere = `WHERE (${tokenConds})${homeCond}${modeCond}${NOT_BLOCKED("a")}`;
      const likeParams = tokens.map((t) => `%${t}%`);
      const dIdx = tokens.length + 1;

      const matchedCte = `matched AS (
        SELECT DISTINCT a.file_no
          FROM appointments a
          ${searchWhere} AND a.file_no IS NOT NULL
      )`;
      const upcomingCte = `${matchedCte},
      upcoming AS (
        SELECT file_no, MIN(x) AS next_date FROM (
          SELECT up.file_no, up.appointment_date AS x
            FROM appointments up
            JOIN matched m ON m.file_no = up.file_no
           WHERE up.appointment_date >= $${dIdx}
          UNION ALL
          SELECT fu.file_no, ${ownFu("fu")} AS x
            FROM appointments fu
            JOIN matched m ON m.file_no = fu.file_no
           WHERE ${ownFu("fu")} >= $${dIdx}
             AND ${isLatestFollowUpVisit("fu")}
        ) s GROUP BY file_no
      )`;

      const pickUpcoming = `ORDER BY COALESCE(a.file_no, a.id::text),
                 COALESCE(a.appointment_date >= $${dIdx}, FALSE) DESC,
                 CASE WHEN a.appointment_date >= $${dIdx} THEN a.appointment_date END ASC,
                 a.appointment_date DESC NULLS LAST, a.created_at DESC`;
      const [countR, dataR, noApptR] = await Promise.all([
        pool.query(
          `WITH ${upcomingCte}
           SELECT ${summaryCols("z", null, `$${dIdx}`, buckets)} FROM (
             SELECT DISTINCT ON (COALESCE(a.file_no, a.id::text))
                    a.id, a.file_no, a.updated_at, a.own_follow_up_date,
                    ${callStatusToday("a")} AS call_status,
                    a.show_no_show, a.visit_type, a.home_collection, a.patient_category,
                    a.appointment_date, a.booking_status, a.preferred_date, a.status,
                    a.call_reschedule_date, a.patient_id, a.time_slot, a.reporting_time_slot, a.preferred_time_slot,
                    a.follow_up_date, a.biomarkers, a.healthray_follow_up,
                    a.doctor_id, a.doctor_name
             FROM appointments a
             LEFT JOIN upcoming u ON u.file_no = a.file_no
             ${searchWhere}
             ${pickUpcoming}
           ) z`,
          [...likeParams, d],
        ),
        pool.query(
          `WITH ${upcomingCte},
           page AS MATERIALIZED (
             SELECT * FROM (
               SELECT DISTINCT ON (COALESCE(a.file_no, a.id::text))
                      ${baseCols},
                      a.updated_at, a.own_follow_up_date, a.biomarkers, a.doctor_id,
                      a.call_status AS call_status_any,
                      ${callStatusToday("a")} AS call_status,
                      FALSE AS via_preferred,
                      -- Lookup has no single date to compare against, so a
                      -- patient counts as booked when the row it picked is an
                      -- appointment still ahead of them.
                      ${BOOKED_FOR("a", `$${dIdx}`)} AS is_booked,
                      ${BOOKING_LAPSED("a")} AS booking_lapsed,
                      ${BOOKING_NO_SLOT("a")} AS booking_no_slot,
                      ${BOOKED_DATE("a")} AS booked_for_date,
                      u.next_date AS follow_up_date
               ${joins}
               LEFT JOIN upcoming u ON u.file_no = a.file_no
               ${searchWhere}
               ${pickUpcoming}
             ) t
             ${buckets.length ? `WHERE ${bucketsWhere(buckets, "t", null, `$${dIdx}`)}` : ""}
             -- file_no + id tiebreakers give a TOTAL order so OFFSET paging is
             -- stable — many patients share an identical name, and ordering by name
             -- alone lets rows repeat or be skipped across pages.
             ORDER BY t.patient_name ASC, t.file_no ASC NULLS LAST, t.id ASC
             LIMIT $${dIdx + 1} OFFSET $${dIdx + 2}
           )
           SELECT * FROM page
           ORDER BY patient_name ASC, file_no ASC NULLS LAST, id ASC`,
          [...likeParams, d, effLimit, offset],
        ),
        // Lookup is driven FROM appointments, so a patient whose visits only
        // ever reached `consultations` — older records never mirrored into the
        // appointments table — matches nothing here and the tab dead-ends on
        // "No patient found" while /find lists the same person with a full
        // visit history. They are fetched separately and merged into the same
        // list below.
        pool.query(
          `SELECT p.id AS patient_id, p.name AS patient_name, p.file_no, p.phone,
                  p.alt_phone, p.address, p.email, p.dob AS disp_dob,
                  p.age AS disp_age, p.sex AS disp_sex,
                  COALESCE(p.is_blocked, FALSE) AS is_blocked,
                  (SELECT c.con_name FROM consultations c
                    WHERE c.patient_id = p.id
                    ORDER BY c.visit_date DESC LIMIT 1) AS doctor_name
             FROM patients p
            WHERE (${tokens
              .map(
                (_, i) =>
                  `(p.name ILIKE $${i + 1} OR p.file_no ILIKE $${i + 1} OR p.phone ILIKE $${i + 1} OR EXISTS (SELECT 1 FROM unnest(COALESCE(p.alt_phone, '{}')) alt WHERE alt ILIKE $${i + 1}))`,
              )
              .join(" AND ")})
              AND NOT COALESCE(p.is_blocked, FALSE)
              -- Split rather than OR'd so each side can use its own index.
              AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id)
              AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.file_no = p.file_no)
            ORDER BY p.name ASC
            LIMIT 20`,
          likeParams,
        ),
      ]);
      const summary = countR.rows[0] || {};
      const total = (buckets.length ? summary.filtered : summary.total) || 0;
      // Merged into `data` so the list renders them as ordinary rows. The id is
      // the patient id negated: it keeps the rows distinct without ever naming
      // a real appointment, so a row-level edit 404s instead of writing to
      // someone else's booking. Page 1 only (the list pages appointments, not
      // these), and never under a summary-pill filter, whose buckets all count
      // appointment state these rows do not have.
      const noAppt =
        buckets.length || (!exportAll && +page > 1)
          ? []
          : noApptR.rows.map((p) => ({ ...NO_APPOINTMENT_ROW, ...p, id: -p.patient_id }));
      return res.json({
        data: [...dataR.rows, ...noAppt],
        total: total + noAppt.length,
        summary,
        page: exportAll ? 1 : +page,
        limit: effLimit,
        totalPages: exportAll ? 1 : Math.ceil(total / effLimit),
        ...(exportAll ? { exported: dataR.rows.length, truncated: total > EXPORT_MAX } : null),
      });
    }

    const bookedBeforeDays = Number(req.query.booked_before_days);
    const bookedLongAgo =
      Number.isInteger(bookedBeforeDays) && bookedBeforeDays >= 1 && bookedBeforeDays <= 60;
    const allUpcoming = bookedLongAgo && req.query.upcoming === "1";
    const dayRef = allUpcoming ? "a.appointment_date" : "$1";
    if (allUpcoming) params[0] = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

    const dayList = !allUpcoming && req.query.booked !== "today";

    let where;
    let orderBy = `ORDER BY a.time_slot ASC NULLS LAST, a.created_at ASC, a.id ASC`;
    // if (mode === "followup") {
    //   where = `WHERE (${ownFu("a")} = $1 OR a.preferred_date = $1)
    //          AND (
    //            a.preferred_date = $1
    //            OR a.file_no IS NULL
    //            OR a.appointment_date = (
    //              SELECT MAX(prev.appointment_date)
    //              FROM appointments prev
    //              WHERE prev.file_no = a.file_no
    //                AND ${ownFu("prev")} IS NOT NULL
    //            )
    //          )`;
    // } else {
    where = allUpcoming
      ? `WHERE a.appointment_date > $1::date`
      : req.query.booked === "today"
        ? `WHERE (a.created_at AT TIME ZONE 'Asia/Kolkata')::date = ${IST_TODAY}
             AND NOT (COALESCE(a.is_walkin, FALSE)
                      AND a.appointment_date <= (a.created_at AT TIME ZONE 'Asia/Kolkata')::date)`
        : dayWindowWhere("a");
    // }
    // Blocked patients are hidden from the ops day list entirely — nobody should
    // be calling or booking them, so they should not be in the working set at
    // all. They remain findable in /find and on the admin Blocked tab.
    //
    // NOT_BLOCKED, not a `p.is_blocked` test: this same `where` is reused by the
    // summary count query, which selects FROM appointments alone with no
    // `patients` join. Referencing `p` there is a missing-FROM-clause error that
    // takes the whole day list down.
    // See docs/PATIENT_BLOCKLIST_PLAN.md §4.3
    where += NOT_BLOCKED("a");
    where += NOT_REPLACED_CANCEL("a");
    where += homeCond;
    where += modeCond;
    where += callsCond;
    if (allUpcoming) {
      params.push(bookedBeforeDays);
      where += ` AND (a.created_at AT TIME ZONE 'Asia/Kolkata')::date <= ${IST_TODAY} - $${params.length}::int
                 AND ${PREFERRED_BOOKING_ELSEWHERE("a", dayRef)} IS NULL`;
      orderBy = `ORDER BY a.created_at ASC, a.appointment_date ASC, a.id ASC`;
    } else if (bookedLongAgo) {
      params.push(bookedBeforeDays);
      where += ` AND a.appointment_date = $1 AND (a.created_at AT TIME ZONE 'Asia/Kolkata')::date <= ${IST_TODAY} - $${params.length}::int
                 AND ${PREFERRED_BOOKING_ELSEWHERE("a", "$1")} IS NULL`;
      orderBy = `ORDER BY (a.appointment_date - (a.created_at AT TIME ZONE 'Asia/Kolkata')::date) ASC, a.time_slot ASC NULLS LAST, a.id ASC`;
    }
    if (doctor) {
      params.push(`%${doctor}%`);
      where += ` AND (a.doctor_name ILIKE $${params.length} OR a.preferred_doctor ILIKE $${params.length})`;
    }
    if (status) {
      params.push(status);
      where += ` AND a.status = $${params.length}`;
    }
    const q = (req.query.q || "").trim();
    if (q) {
      for (const t of q.split(/\s+/).filter(Boolean).slice(0, 6)) {
        params.push(`%${t}%`);
        where += ` AND (a.patient_name ILIKE $${params.length} OR a.file_no ILIKE $${params.length} OR a.phone ILIKE $${params.length} OR a.condition ILIKE $${params.length} OR EXISTS (SELECT 1 FROM unnest(COALESCE(a.alt_phone, '{}')) alt WHERE alt ILIKE $${params.length}))`;
      }
    }

    const onlyIds = rowIdsOf(req.query.ids);
    const idsCond = onlyIds.length ? ` AND a.id = ANY($${params.length + 3}::int[])` : "";
    const rowWhere =
      (buckets.length
        ? `${where} AND ${bucketsWhere(buckets, "a", callStatusToday("a"), dayRef, dayList)}`
        : where) +
      hideMovedFrom(buckets, "a", dayRef, dayList) +
      idsCond;

    const appConfirmations = await confirmationsReady().catch(() => false);
    const appServices = await serviceRequestsReady().catch(() => false);
    const [countR, dataR] = await Promise.all([
      pool.query(
        `SELECT ${summaryCols("a", callStatusToday("a"), dayRef, buckets, dayList)}
           FROM ${dayList ? `(SELECT a.*, ${MOVED_AWAY("a", dayRef)} AS ${MOVED_COLUMN} FROM appointments a ${where}) a` : `appointments a ${where}`}`,
        params,
      ),
      pool.query(
        `SELECT ${baseCols},
                a.call_status AS call_status_any,
                ${callStatusToday("a")} AS call_status,
                (${livePreferredOn("a", dayRef)} AND a.appointment_date <> ${dayRef}) AS via_preferred,
                ${dayList ? MOVED_AWAY("a", dayRef) : "FALSE"} AS moved_away,
                ${
                  appConfirmations
                    ? `(SELECT c.confirmed_at FROM app_visit_confirmations c
                         WHERE c.patient_id = a.patient_id AND c.visit_date = ${dayRef})`
                    : "NULL::timestamptz"
                } AS app_confirmed_at,
                -- Booked from a patient's app request: which service, and any
                -- new day they have asked for since, so the caller knows first.
                ${
                  appServices
                    ? `(SELECT json_build_object('service', r.service_name,
                                                 'new_date', r.new_date::text)
                          FROM app_service_requests r
                         WHERE r.appointment_id = a.id AND r.status = 'accepted'
                         ORDER BY r.id DESC LIMIT 1)`
                    : "NULL::json"
                } AS app_service,
                -- The row IS an appointment on this date, so the patient is
                -- booked whether or not anyone ticked the dropdown.
                (${BOOKED_ON_DAY("a", dayRef)} OR ${BOOKED_FOR("a", dayRef)}) AS is_booked,
                ${BOOKING_LAPSED("a")} AS booking_lapsed,
                ${BOOKING_NO_SLOT("a")} AS booking_no_slot,
                ${BOOKED_DATE("a")} AS booked_for_date,
                COALESCE(${upcomingBookingElsewhere("a")}, ${PREFERRED_BOOKING_ELSEWHERE("a", dayRef)}) AS booked_on,
                ${replacedBookingDoctor("a")} AS replaced_doctor,
                -- Follow-up date shown for THIS visit:
                --   1. the visit's OWN effective follow-up date (column, synced
                --      HealthRay appointment value, or prescription-extracted date —
                --      see ownFu above). This covers freshly-seen patients whose
                --      column hasn't been backfilled yet.
                --   2. else the latest PRIOR visit's effective follow-up — but only
                --      if it is still pending (>= this visit's date). A prior
                --      follow-up that already passed before this appointment is
                --      stale (e.g. an upcoming/unseen visit would otherwise show a
                --      months-old follow-up date).
                ${SHOWN_FOLLOW_UP("a")} AS follow_up_date
         ${joins}
         ${rowWhere}
         ${orderBy}
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, effLimit, onlyIds.length ? 0 : offset, ...(onlyIds.length ? [onlyIds] : [])],
      ),
    ]);

    const summary = countR.rows[0] || {};
    const total = (buckets.length ? summary.filtered : summary.total) || 0;
    res.json({
      data: dataR.rows,
      total,
      summary,
      page: exportAll ? 1 : +page,
      limit: effLimit,
      totalPages: exportAll ? 1 : Math.ceil(total / effLimit),
      ...(exportAll ? { exported: dataR.rows.length, truncated: total > EXPORT_MAX } : null),
    });
  } catch (e) {
    handleError(res, e, "GHM appointments list");
  }
});

// POST /api/ghm-appointments — create with full GHM fields + auto WhatsApp
// Exported so an accepted app service request books through this exact path:
// the same blocklist, duplicate, availability and scheme-cap checks, change log
// and slot count as a booking made by hand.
export async function createGhmAppointment(req, res) {
  try {
    const {
      patient_name,
      file_no,
      phone,
      doctor_name,
      appointment_date,
      time_slot,
      visit_type = "New",
      appointment_type = "Physical",
      booking_source = "OBT",
      booked_by_name: bookedByInput,
      booking_date,
      insurance_taken,
      how_did_you_know,
      referred_by_doctor_name,
      earlier_slot_given = false,
      condition,
      chief_complaint,
      misc_notes,
      reports_uploaded = false,
      will_get_test_at_gini,
      requested_by_cc,
      cc_remark_date,
      notes,
      is_walkin = false,
      home_collection = false,
      address,
      alt_phone,
      dob,
      age,
      sex,
    } = req.body;

    if (!patient_name || !appointment_date || !doctor_name)
      return res
        .status(400)
        .json({ error: "patient_name, appointment_date, doctor_name required" });
    if (
      !isOnlineRow({ appointment_type }) &&
      !String(time_slot || "").trim() &&
      // A patient's app request can be booked before a slot is known: the team
      // calls to settle it. Set on the server only, never read from the body.
      !req.appServiceRequest &&
      (await canAssignSlots(req.doctor))
    )
      return res.status(400).json({ error: "Select a time slot before booking." });

    const booked_by_name = String(bookedByInput || "").trim() || claimant(req).name || null;

    const altPhones = normalizeAltPhones(alt_phone, phone);
    if (altPhones.error) return res.status(400).json({ error: altPhones.error });
    const cleanAltPhone = altPhones.value;

    const demo = normalizeDemographics({ dob, age, sex });
    if (demo.error) return res.status(400).json({ error: demo.error });

    // Resolve patient_id — by file_no, then phone. If still none, register a
    // brand-new patient (auto-generates a GNI-xxxxx file_no).
    let patient_id = null;
    let resolved_file_no = file_no || null;
    const cleanAddress = String(address || "").trim() || null;

    // "Someone else on this number" — the desk has stated this booking is for a
    // person with no chart yet, so the phone must NOT resolve to one. A number
    // belongs to a whole family, and without this the fallback below silently
    // re-attaches the visit to whichever relative it finds first, putting one
    // sibling's consultation, labs and prescriptions on the other's record. An
    // explicit File No still wins: that names a chart on purpose.
    const forceNewPatient =
      !file_no && ["1", "true", "yes"].includes(String(req.body.new_patient ?? "").toLowerCase());

    if (file_no) {
      const pr = await pool.query("SELECT id FROM patients WHERE file_no=$1 LIMIT 1", [file_no]);
      patient_id = pr.rows[0]?.id || null;
    }
    if (!patient_id && phone && !forceNewPatient) {
      const pr = await pool.query(
        `SELECT id, file_no FROM patients WHERE phone=$1 OR $1 = ANY(alt_phone)
          ORDER BY COALESCE(is_blocked, false),
                   COALESCE(NULLIF(file_no, '') IS NOT NULL
                            AND ${BARE_NAME("name")} = ${BARE_NAME("$2::text")}, false) DESC,
                   id LIMIT 1`,
        [phone, patient_name || null],
      );
      if (pr.rows[0]) {
        patient_id = pr.rows[0].id;
        resolved_file_no = resolved_file_no || pr.rows[0].file_no;
      }
    }
    // Blocklist. Sits between identity resolution and chart creation so a
    // blocked patient is never laundered into a fresh chart, and so the
    // demographics UPDATE below never runs for a refused booking.
    //
    // "Someone else on this number" is exactly the laundering route that
    // sentence warns about, so it is still checked against the chart the phone
    // points at. A relative of a blocked patient is therefore refused too —
    // deliberately, since nothing here can tell them apart from the blocked
    // patient re-booking under another name — and an admin overrides with
    // force, the same as any other refusal.
    const blockCheckId =
      patient_id ||
      (forceNewPatient && phone
        ? await resolvePatientId({ fileNo: null, phone, blockedFirst: true })
        : null);
    const blockedPatient = await checkPatientBlocked({
      patientId: blockCheckId,
      force: req.body.force,
      role: req.doctor?.role,
      actor: blockActor(req),
    });
    if (blockedPatient) return res.status(409).json(blockedResponse(blockedPatient));

    const full = await slotFullFor({
      doctorName: doctor_name,
      date: appointment_date,
      slot: time_slot,
      patientId: patient_id,
      fileNo: resolved_file_no,
      walkin: is_walkin,
      visitType: patient_id || isWithin3VisitType(visit_type) ? visit_type : null,
    });
    if (full) return res.status(409).json(slotFullResponse(full));

    // New patient — create a master record so they're tracked permanently
    if (!patient_id) {
      let identity = null;
      if (req.body.registration === "desk") {
        const check = await checkNewPatientIdentity(req.body);
        if (!check.identity) return identityFailure(res, check);
        identity = check;
      }
      let newFileNo = file_no;
      if (!newFileNo) {
        const seq = await pool.query(
          `SELECT COALESCE(MAX(CAST(SUBSTRING(file_no FROM 'GNI-([0-9]+)') AS INTEGER)), 0) + 1 AS next
           FROM patients WHERE file_no ~ '^GNI-[0-9]+$'`,
        );
        newFileNo = `GNI-${String(seq.rows[0].next).padStart(5, "0")}`;
      }
      const created = await pool.query(
        `INSERT INTO patients (name, phone, file_no, address, alt_phone, dob, age, sex,
                               scheme_code, scheme_ref, aadhaar, govt_id, govt_id_type, id_pending)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id, file_no`,
        [
          patient_name,
          phone || null,
          newFileNo,
          cleanAddress,
          cleanAltPhone,
          demo.dob,
          demo.age,
          demo.sex,
          identity?.identity.scheme_code || null,
          sealIdentity(identity?.identity.scheme_ref),
          sealIdentity(identity?.identity.aadhaar),
          identity?.identity.govt_id || null,
          identity?.identity.govt_id_type || null,
          Boolean(identity?.requiredScan),
        ],
      );
      patient_id = created.rows[0].id;
      resolved_file_no = created.rows[0].file_no;
    } else if (cleanAddress || cleanAltPhone || demo.dob || demo.age != null || demo.sex) {
      // The patient already has a chart. Demographics FILL BLANKS ONLY —
      // COALESCE(dob, $n), not COALESCE($n, dob) — because a booking resolves to
      // an existing chart by phone, and a phone belongs to a whole family. A
      // typed DOB or gender must never overwrite an established record on the
      // strength of a shared number; corrections go through the Edit Patient
      // form, which targets one appointment's own patient deliberately.
      await pool.query(
        `UPDATE patients
            SET address = COALESCE($1, address),
                alt_phone = COALESCE($2, alt_phone),
                dob = COALESCE(dob, $3),
                age = COALESCE(age, $4),
                sex = COALESCE(sex, $5)
          WHERE id = $6`,
        [cleanAddress, cleanAltPhone, demo.dob, demo.age, demo.sex, patient_id],
      );
    }

    // Availability gate (no-op unless SCHEDULE_ENFORCEMENT=warn|strict). Only
    // catalog slots are enforced; unknown doctor/slot passes through.
    const gateDoctorId = await resolveDoctorIdByName(doctor_name);
    const avail = await checkBookingAvailability({
      doctorId: gateDoctorId,
      date: appointment_date,
      slot: time_slot,
      force: req.body.force,
      role: req.doctor?.role,
    });
    if (avail?.blocked) {
      return res.status(409).json({
        error: "doctor_unavailable",
        reason: avail.reason,
        detail: avail.detail || null,
      });
    }

    // Scheme daily cap (no-op unless SCHEME_CAP_ENFORCEMENT=warn|strict). Its
    // own switch, because SCHEDULE_ENFORCEMENT is off in production and a cap
    // that inherited a disabled guard would never fire.
    //
    // The scheme is the explicit one if the booking form set it, otherwise the
    // patient's — the same snapshot rule the INSERT below applies, evaluated
    // here so the count and the row agree.
    const bookingScheme =
      req.body.patient_category ??
      (patient_id
        ? (await pool.query(`SELECT scheme_code FROM patients WHERE id = $1`, [patient_id])).rows[0]
            ?.scheme_code
        : null);
    const capState = await checkSchemeCap({
      schemeCode: bookingScheme,
      date: appointment_date,
      force: req.body.force,
      role: req.doctor?.role,
    });
    if (capState?.blocked) {
      return res.status(409).json({
        error: "scheme_cap_full",
        reason: capState.reason,
        detail: capState.detail,
        // Never a dead end: the desk is told which days still have room (D4).
        alternatives: capState.alternatives,
        booked: capState.booked,
        cap: capState.cap,
      });
    }
    if (capState?.overridden) {
      await logCapOverride({
        schemeCode: bookingScheme,
        date: appointment_date,
        booked: capState.booked,
        cap: capState.cap,
        actorId: req.doctor?.doctor_id ?? null,
        actorName: req.doctor?.short_name || req.doctor?.doctor_name || null,
      });
    }

    const visited = await pool.query(
      `SELECT id, doctor_name, time_slot, status
         FROM appointments
        WHERE (file_no = $1 OR patient_id = $2)
          AND appointment_date = $3
          AND status = ANY(${ATTENDED_STATUSES})
          AND ${NOT_LAB_ONLY("appointments")}
        LIMIT 1`,
      [resolved_file_no || null, patient_id || null, appointment_date],
    );
    if (visited.rows[0]) {
      return res.status(409).json({
        error: "already_visited",
        detail: {
          id: visited.rows[0].id,
          doctor_name: visited.rows[0].doctor_name,
          time_slot: visited.rows[0].time_slot,
          status: visited.rows[0].status,
        },
      });
    }

    const existing = resolved_file_no
      ? await pool.query(
          `SELECT id, doctor_name, time_slot, booked_by_name, source
             FROM appointments
            WHERE file_no = $1 AND appointment_date = $2
              AND status NOT IN ('cancelled', 'no_show')
            ORDER BY doctor_name NULLS FIRST, created_at
            LIMIT 1`,
          [resolved_file_no, appointment_date],
        )
      : { rows: [] };
    // A patient called before they had any booking carries a LEAD row — dateless,
    // holding that call history. Booking them fills the date into that same row
    // instead of leaving the calls stranded on a row nothing shows any more.
    const lead =
      !existing.rows.length && patient_id
        ? await pool.query(
            `SELECT id, doctor_name, time_slot, booked_by_name, source
               FROM appointments WHERE patient_id=$1 AND appointment_date IS NULL LIMIT 1`,
            [patient_id],
          )
        : { rows: [] };
    const priorRow = existing.rows[0] || lead.rows[0] || null;
    const placeholder = priorRow && !priorRow.doctor_name;

    if (priorRow && !placeholder && !req.body.allow_duplicate) {
      return res.status(409).json({
        error: "duplicate_booking",
        detail: {
          id: priorRow.id,
          doctor_name: priorRow.doctor_name,
          time_slot: priorRow.time_slot,
          booked_by_name: priorRow.booked_by_name,
        },
      });
    }

    // Auto-generate reporting slot and WhatsApp message
    const reporting_time_slot = REPORTING_MAP[time_slot] || time_slot;
    const { whatsapp_message, additional_whatsapp_msg } = buildWhatsappMessage({
      patient_name,
      doctor_name,
      appointment_date,
      time_slot,
      visit_type,
    });

    const r = placeholder
      ? await pool.query(
          `UPDATE appointments SET
             patient_id=COALESCE($1, patient_id), patient_name=$2, phone=COALESCE($3, phone),
             doctor_name=$4, time_slot=$5, reporting_time_slot=$6,
             visit_type=$7, appointment_type=$8, booking_source=$9,
             booked_by_name=$10, booking_date=$11, insurance_taken=$12,
             how_did_you_know=$13, referred_by_doctor_name=$14,
             earlier_slot_given=$15, condition=$16, chief_complaint=$17,
             misc_notes=$18, reports_uploaded=$19, will_get_test_at_gini=$20,
             requested_by_cc=$21, cc_remark_date=$22, notes=$23, is_walkin=$24,
             whatsapp_message=$25, additional_whatsapp_msg=$26, home_collection=$27,
             status='scheduled', alt_phone=COALESCE($28, alt_phone),
             age=COALESCE($29, age), sex=COALESCE($30, sex),
             appointment_date=$32::date, file_no=COALESCE(file_no, $33),
             booking_status=CASE WHEN $32::date IS NULL THEN booking_status ELSE 'booked' END
           WHERE id=$31 RETURNING *`,
          [
            patient_id,
            patient_name,
            phone,
            doctor_name,
            time_slot,
            reporting_time_slot,
            visit_type,
            appointment_type,
            booking_source,
            booked_by_name,
            booking_date || appointment_date,
            insurance_taken,
            how_did_you_know,
            referred_by_doctor_name,
            earlier_slot_given,
            condition,
            chief_complaint,
            misc_notes,
            reports_uploaded,
            will_get_test_at_gini,
            requested_by_cc,
            cc_remark_date,
            notes,
            is_walkin,
            whatsapp_message,
            additional_whatsapp_msg,
            home_collection,
            cleanAltPhone,
            demo.age,
            demo.sex,
            priorRow.id,
            appointment_date,
            resolved_file_no,
          ],
        )
      : await pool.query(
          `INSERT INTO appointments (
        patient_id, patient_name, file_no, phone, doctor_name,
        appointment_date, time_slot, reporting_time_slot,
        visit_type, appointment_type, booking_source,
        booked_by_name, booking_date, insurance_taken,
        how_did_you_know, referred_by_doctor_name,
        earlier_slot_given, condition, chief_complaint,
        misc_notes, reports_uploaded, will_get_test_at_gini,
        requested_by_cc, cc_remark_date, notes, is_walkin,
        whatsapp_message, additional_whatsapp_msg, home_collection, alt_phone,
        age, sex, status, booking_status,
        -- Snapshot of the patient's scheme at creation (§2). The sheet can still
        -- override it per visit — a CGHS patient who comes private today — but
        -- the default means a tagged patient never arrives untagged.
        patient_category
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
        $15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,
        $31,$32,'scheduled',
        CASE WHEN $6::date IS NULL THEN NULL ELSE 'booked' END,
        (SELECT scheme_code FROM patients WHERE id = $1)
      ) RETURNING *`,
          [
            patient_id,
            patient_name,
            resolved_file_no,
            phone,
            doctor_name,
            appointment_date,
            time_slot,
            reporting_time_slot,
            visit_type,
            appointment_type,
            booking_source,
            booked_by_name,
            booking_date || appointment_date,
            insurance_taken,
            how_did_you_know,
            referred_by_doctor_name,
            earlier_slot_given,
            condition,
            chief_complaint,
            misc_notes,
            reports_uploaded,
            will_get_test_at_gini,
            requested_by_cc,
            cc_remark_date,
            notes,
            is_walkin,
            whatsapp_message,
            additional_whatsapp_msg,
            home_collection,
            cleanAltPhone,
            demo.age,
            demo.sex,
          ],
        );

    await logBookingCreated(pool, r.rows[0], claimant(req));

    // Increment slot booked_count
    if (time_slot && doctor_name) {
      await pool.query(
        `UPDATE appointment_slots
         SET booked_count = booked_count + 1
         WHERE doctor_name=$1 AND slot_date=$2 AND time_slot=$3`,
        [doctor_name, appointment_date, time_slot],
      );
    }

    if (avail?.warn && r.rows[0]) {
      r.rows[0]._availability_warning = { reason: avail.reason, detail: avail.detail || null };
      console.warn(
        `[GHM] availability WARN: ${doctor_name} ${appointment_date} ${time_slot} -> ${avail.reason}`,
      );
    }
    if (r.rows[0]) await noteGhmEdit(r.rows[0].id, claimant(req), "booking");
    res.status(201).json(r.rows[0]);
  } catch (e) {
    handleError(res, e, "GHM appointment create");
  }
}

router.post("/ghm-appointments", createGhmAppointment);

router.patch(
  "/ghm-appointments/:id/online-consult",
  validate(ghmOnlineConsultSchema),
  async (req, res) => {
    try {
      const holder = await heldByOther(req, req.params.id);
      if (holder) return res.status(409).json({ error: lockedBy(holder) });
      const id = Number(req.params.id);
      const visit = Number.isInteger(id) && id > 0 ? await visitOfAppointment(id) : null;
      if (!visit) {
        return res
          .status(404)
          .json({ error: "This booking has no Gini Flow visit to set an online consultation on." });
      }
      const saved = await atSide(visit.key.side, () =>
        saveVisitDates(
          visit.visitId,
          { onlineConsultDate: req.body.date ?? null, onlineConsultNote: req.body.note ?? null },
          { actorId: req.doctor?.doctor_id ?? null },
        ),
      );
      await noteGhmEdit(id, claimant(req), "online_consult");
      res.json({ id, online_consult: saved.onlineConsult });
    } catch (e) {
      handleError(res, e, "GHM online consultation");
    }
  },
);

// PATCH /api/ghm-appointments/:id — update GHM fields
export async function patchGhmAppointment(req, res) {
  try {
    const holder = await heldByOther(req, req.params.id);
    if (holder) return res.status(409).json({ error: lockedBy(holder) });
    const id = await resolveAppointmentId(req.params.id, { create: opensLead(req.body) });
    if (!id) return res.status(404).json({ error: NO_APPOINTMENT_ERROR });
    if (await changesSlotWithoutAccess(req, id)) {
      return res.status(403).json({ error: NO_SLOT_ACCESS });
    }
    const sentKeys = new Set(Object.keys(req.body));
    const allowed = [
      "time_slot",
      "reporting_time_slot",
      "doctor_name",
      "appointment_date",
      "visit_type",
      "appointment_type",
      "booking_source",
      "booked_by_name",
      "booking_date",
      "insurance_taken",
      "how_did_you_know",
      "referred_by_doctor_name",
      "earlier_slot_given",
      "condition",
      "chief_complaint",
      "misc_notes",
      "reports_uploaded",
      "will_get_test_at_gini",
      "requested_by_cc",
      "cc_remark_date",
      "show_no_show",
      "status",
      "notes",
      "call_status",
      "call_made_by",
      "call_date",
      "call_notes",
      "call_reschedule_date",
      "pt_recovery",
      "preferred_date",
      "preferred_doctor",
      "preferred_time_slot",
      "home_collection",
      "home_collection_note",
      "assigned_mo",
      "prescription_explained_by",
      "patient_category",
      "alt_phone",
      "booking_status",
      "patient_name",
      "phone",
      "age",
      "sex",
      "whatsapp_message",
      "additional_whatsapp_msg",
    ];

    // Validated against the table, not the shared seed — same reason as the
    // counts above: a scheme created a minute ago must be accepted now.
    if (
      "patient_category" in req.body &&
      !(await isKnownScheme(req.body.patient_category || null))
    ) {
      return res.status(400).json({ error: `Unknown category: ${req.body.patient_category}` });
    }

    const onlineRow =
      "appointment_type" in req.body
        ? isOnlineRow(req.body)
        : ["preferred_date", "booking_status", "time_slot", "preferred_time_slot"].some(
            (k) => k in req.body,
          ) &&
          isOnlineRow(
            (await pool.query("SELECT appointment_type FROM appointments WHERE id=$1", [id]))
              .rows[0],
          );

    if (req.body.preferred_date) {
      const { rows: booked } = await pool.query(
        "SELECT doctor_id, doctor_name, preferred_doctor FROM appointments WHERE id=$1",
        [id],
      );
      const doctorName =
        req.body.preferred_doctor || booked[0]?.preferred_doctor || booked[0]?.doctor_name || null;
      const doctorId = doctorName === booked[0]?.doctor_name ? booked[0]?.doctor_id : null;
      const { offWeekdays, openDates } = await offDaysFor({ doctorId, doctorName }, pool);
      if (isOffDay(req.body.preferred_date, offWeekdays, openDates)) {
        const day = new Date(`${req.body.preferred_date}T00:00:00Z`).toLocaleDateString("en-IN", {
          weekday: "long",
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        });
        return res.status(400).json({
          error: `${doctorName} does not see patients on ${day}. Pick another preferred date.`,
        });
      }
      if (onlineRow) {
        const { rows: who } = await pool.query("SELECT patient_id FROM appointments WHERE id=$1", [
          id,
        ]);
        try {
          await assertOnlineRoom(pool, {
            date: String(req.body.preferred_date).slice(0, 10),
            patientId: who[0]?.patient_id,
          });
        } catch (e) {
          if (e.status === 409) return res.status(409).json({ error: e.message });
          throw e;
        }
      }
    }

    // Patient details the desk corrects after the booking. They live on the
    // appointment and on the patient master, so both are written together —
    // dob and address exist on the master only.
    if ("patient_name" in req.body) {
      const name = String(req.body.patient_name || "").trim();
      if (!name) return res.status(400).json({ error: "Patient name is required" });
      if (!/^[A-Za-z.\s'-]+$/.test(name))
        return res.status(400).json({ error: "Patient name should contain letters only" });
      req.body.patient_name = name;
    }

    if ("phone" in req.body) {
      const digits = String(req.body.phone || "").replace(/\D/g, "");
      if (digits && digits.length !== 10)
        return res.status(400).json({ error: "Mobile number must be exactly 10 digits" });
      req.body.phone = digits || null;
    }

    const editsDemographics = ["dob", "age", "sex"].some((k) => k in req.body);
    let demo = null;
    if (editsDemographics) {
      demo = normalizeDemographics(req.body);
      if (demo.error) return res.status(400).json({ error: demo.error });
      if ("age" in req.body || "dob" in req.body) req.body.age = demo.age;
      if ("sex" in req.body) req.body.sex = demo.sex;
    }

    const cleanAddress =
      "address" in req.body ? String(req.body.address || "").trim() || null : null;

    if ("alt_phone" in req.body) {
      const current =
        "phone" in req.body
          ? { rows: [{ phone: req.body.phone }] }
          : await pool.query("SELECT phone FROM appointments WHERE id=$1", [id]);
      const alts = normalizeAltPhones(req.body.alt_phone, current.rows[0]?.phone);
      if (alts.error) return res.status(400).json({ error: alts.error });
      req.body.alt_phone = alts.value;
    }

    const bookingMove = await bookingMoveFor(id, req.body);
    if (bookingMove) {
      Object.assign(req.body, bookingMove);
      for (const key of Object.keys(bookingMove)) sentKeys.add(key);
    }

    if (
      String(req.body.preferred_time_slot || "").trim() &&
      !("time_slot" in req.body) &&
      !("preferred_date" in req.body)
    ) {
      const own = await pool.query(
        `SELECT appointment_date IS NOT NULL
                AND appointment_date >= ${IST_TODAY}
                AND COALESCE(status, '') NOT IN ('completed', 'seen', 'in_visit', 'in-progress', 'cancelled', 'no_show')
                AND (preferred_date IS NULL OR preferred_date = appointment_date) AS moves_booking
           FROM appointments WHERE id = $1`,
        [id],
      );
      if (own.rows[0]?.moves_booking) {
        req.body.time_slot = req.body.preferred_time_slot;
        sentKeys.add("time_slot");
      }
    }

    if (
      "booking_status" in req.body ||
      "time_slot" in req.body ||
      "preferred_time_slot" in req.body ||
      (onlineRow && "preferred_date" in req.body)
    ) {
      const cur = await pool.query(
        `SELECT time_slot, preferred_time_slot, booking_status,
                ${callStatusToday("appointments")} AS call_status_today,
                (COALESCE(appointment_date < ${IST_TODAY}, FALSE)
                  OR COALESCE(status, '') IN ('completed', 'seen', 'in_visit', 'in-progress')) AS past
           FROM appointments WHERE id=$1`,
        [id],
      );
      const past = "appointment_date" in req.body ? false : !!cur.rows[0]?.past;
      const slotField = past ? "preferred_time_slot" : "time_slot";
      const slot = String(
        (slotField in req.body ? req.body[slotField] : cur.rows[0]?.[slotField]) || "",
      ).trim();
      const wasBooked = cur.rows[0]?.booking_status === "booked";
      if (req.body.booking_status === "booked" && !wasBooked && !slot && !onlineRow)
        return res.status(400).json({
          error: past
            ? "Choose the patient's time slot before marking them booked."
            : "Allocate a time slot before marking this patient booked.",
        });
      if (onlineRow && "preferred_date" in req.body && !("booking_status" in req.body)) {
        const date = String(req.body.preferred_date || "").trim();
        if (date && !wasBooked) req.body.booking_status = "booked";
        if (!date && wasBooked && past) req.body.booking_status = "";
        if ("booking_status" in req.body) sentKeys.add("booking_status");
      } else if (!onlineRow && slotField in req.body && !("booking_status" in req.body)) {
        if (slot && !wasBooked) req.body.booking_status = "booked";
        if (!slot && wasBooked) req.body.booking_status = "";
        if ("booking_status" in req.body) sentKeys.add("booking_status");
      }
      if (
        req.body.booking_status === "booked" &&
        !wasBooked &&
        !("call_status" in req.body) &&
        OPEN_CALL_STATUSES.includes(cur.rows[0]?.call_status_today || "pending")
      ) {
        const actor = claimant(req);
        req.body.call_status = "called";
        req.body.call_date = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
        sentKeys.add("call_status");
        sentKeys.add("call_date");
        if (actor.name) {
          req.body.call_made_by = actor.name;
          sentKeys.add("call_made_by");
        }
      }
    }

    const moved = await checkBookingChange(id, req.body, {
      force: req.body.force,
      role: req.doctor?.role,
    });
    if (moved?.blocked)
      return res.status(409).json({
        error: "doctor_unavailable",
        reason: moved.reason,
        detail: moved.detail || null,
      });

    const full =
      (await slotFullAfterChange(id, req.body)) || (await sheetBookingFull(id, req.body));
    if (full) return res.status(409).json(slotFullResponse(full));

    // The reporting time and the WhatsApp message are generated at booking from
    // the date, slot, doctor, name and visit type. Editing any of those makes
    // the stored message wrong — and it is what the desk sends the patient — so
    // regenerate both here, unless the caller set them itself.
    const MESSAGE_INPUTS = [
      "appointment_date",
      "time_slot",
      "doctor_name",
      "visit_type",
      "patient_name",
    ];
    const regenerate =
      MESSAGE_INPUTS.some((k) => k in req.body) &&
      !("whatsapp_message" in req.body) &&
      !("reporting_time_slot" in req.body);
    if (regenerate) {
      const prev = await pool.query(
        `SELECT ${MESSAGE_INPUTS.join(",")} FROM appointments WHERE id=$1`,
        [id],
      );
      if (!prev.rows.length) return res.status(404).json({ error: "Not found" });
      // DATE columns come back as plain YYYY-MM-DD strings (see config/db.js),
      // so the stored date needs no reformatting before it goes in the message.
      const merged = { ...prev.rows[0] };
      for (const k of MESSAGE_INPUTS) if (k in req.body) merged[k] = req.body[k];
      const msg = buildWhatsappMessage(merged);
      req.body.reporting_time_slot = REPORTING_MAP[merged.time_slot] || merged.time_slot;
      req.body.whatsapp_message = msg.whatsapp_message;
      req.body.additional_whatsapp_msg = msg.additional_whatsapp_msg;
    }

    const sets = [];
    const vals = [];
    for (const key of allowed) {
      if (key in req.body) {
        // Empty string → NULL so DATE/numeric columns can be cleared
        const v = req.body[key] === "" ? null : req.body[key];
        vals.push(v);
        sets.push(`${key}=$${vals.length}`);
      }
    }
    const patientOnly = "dob" in req.body || "address" in req.body;
    if (!sets.length && !patientOnly) return res.status(400).json({ error: "Nothing to update" });

    // Every editable column is audited, so any cell the desk changes leaves a
    // trace. Derived fields the handler fills in itself (the regenerated
    // WhatsApp message and reporting slot) are excluded via sentKeys — only
    // what the caller actually sent is a real edit.
    const TRACK = {
      time_slot: "Time Slot",
      reporting_time_slot: "Reporting Time",
      doctor_name: "Assigned Doctor",
      appointment_date: "Appointment Date",
      visit_type: "Visit Type",
      appointment_type: "Mode",
      booking_source: "Booking Source",
      booked_by_name: "Booked By",
      booking_date: "Booking Date",
      insurance_taken: "Insurance Taken",
      how_did_you_know: "How Did You Know",
      referred_by_doctor_name: "Referred By Doctor",
      earlier_slot_given: "Earlier Slot Given",
      condition: "Condition",
      chief_complaint: "Chief Complaint",
      misc_notes: "Misc Notes",
      reports_uploaded: "Reports Uploaded",
      will_get_test_at_gini: "Test At Gini",
      requested_by_cc: "Requested By CC",
      cc_remark_date: "CC Remark Date",
      show_no_show: "Show / No Show",
      status: "Status",
      notes: "Notes",
      call_status: "Call Status",
      call_made_by: "Called By",
      call_date: "Call Date",
      call_notes: "Call Notes",
      call_reschedule_date: "Call Reschedule Date",
      pt_recovery: "Patient Recovery",
      preferred_date: "Preferred Date",
      preferred_doctor: "Preferred Doctor",
      preferred_time_slot: "Time Slot",
      home_collection: "Home Collection",
      home_collection_note: "Home Collection Remark",
      assigned_mo: "Assigned MO",
      prescription_explained_by: "Prescription Explained By",
      patient_category: "Category",
      alt_phone: "Alt Numbers",
      booking_status: "Booking Status",
      patient_name: "Patient Name",
      phone: "Phone",
      age: "Age",
      sex: "Gender",
      whatsapp_message: "WhatsApp Message",
      additional_whatsapp_msg: "Additional WhatsApp Message",
      dob: "Date of Birth",
      address: "Address",
    };
    const PATIENT_TRACKED = ["dob", "address"];
    const trackingNow = allowed.filter((k) => sentKeys.has(k) && TRACK[k]);
    const trackingPatient = PATIENT_TRACKED.filter((k) => sentKeys.has(k));
    let before = {};
    if (trackingNow.length || trackingPatient.length) {
      const prev = await pool.query(
        `SELECT patient_id${trackingNow.length ? `, ${trackingNow.join(",")}` : ""}
           FROM appointments WHERE id=$1`,
        [id],
      );
      before = prev.rows[0] || {};
      if (trackingPatient.length && before.patient_id) {
        const prevPt = await pool.query(
          `SELECT ${trackingPatient.join(",")} FROM patients WHERE id=$1`,
          [before.patient_id],
        );
        before = { ...before, ...(prevPt.rows[0] || {}) };
      }
    }

    const touchesSheetBooking = SHEET_BOOKING_FIELDS.some((k) => k in req.body);
    const sheetWasLive = touchesSheetBooking ? await sheetBookingLive(id) : false;

    vals.push(id);
    const r = sets.length
      ? await pool.query(
          `UPDATE appointments SET ${sets.join(",")} WHERE id=$${vals.length} RETURNING *`,
          vals,
        )
      : await pool.query("SELECT * FROM appointments WHERE id=$1", [id]);
    if (!r.rows.length) return res.status(404).json({ error: "Not found" });

    // Keep the patient's master record in step, so the number is there for the
    // next booking and for the phone lookup in the New Appointment form.
    const patientSets = [];
    const patientVals = [];
    const putPatient = (col, value) => {
      patientVals.push(value);
      patientSets.push(`${col}=$${patientVals.length}`);
    };
    if ("alt_phone" in req.body) putPatient("alt_phone", req.body.alt_phone);
    if ("patient_name" in req.body) putPatient("name", req.body.patient_name);
    if ("phone" in req.body) putPatient("phone", req.body.phone);
    if ("address" in req.body) putPatient("address", cleanAddress);
    if (demo) {
      if ("dob" in req.body) putPatient("dob", demo.dob);
      if ("age" in req.body || "dob" in req.body) putPatient("age", demo.age);
      if ("sex" in req.body) putPatient("sex", demo.sex);
    }
    if (patientSets.length && r.rows[0].patient_id) {
      patientVals.push(r.rows[0].patient_id);
      await pool.query(
        `UPDATE patients SET ${patientSets.join(",")} WHERE id=$${patientVals.length}`,
        patientVals,
      );
    }

    if ("home_collection" in req.body) await followBookingTag(r.rows[0]);

    // Log doctor changes. Values are normalised to text first — home_collection
    // is a boolean, and `false || ""` would otherwise read as "no value" and
    // silently skip the very transition the log exists to record.
    const logValue = (v) => {
      if (v === null || v === undefined) return "";
      if (typeof v === "boolean") return v ? "Yes" : "No";
      if (Array.isArray(v)) return v.join(", ");
      if (v instanceof Date) return v.toISOString();
      const s = typeof v === "object" ? JSON.stringify(v) : String(v);
      return s.length > 2000 ? `${s.slice(0, 2000)}…` : s;
    };
    const actor = claimant(req);
    if (req.body.call_status && req.body.call_status !== "pending" && actor.id) {
      const held = await pool.query(
        `SELECT a.id FROM appointments a
          WHERE a.calling_since IS NOT NULL AND a.calling_by_id = $2
            AND (a.id = $1 OR (a.file_no IS NOT NULL AND a.file_no = $3))`,
        [id, actor.id, r.rows[0].file_no],
      );
      for (const h of held.rows) await releaseClaim(pool, h.id);
    }
    for (const k of [...trackingNow, ...trackingPatient]) {
      const oldV = logValue(before[k]);
      const newV = logValue(req.body[k] === "" ? null : req.body[k]);
      if (oldV !== newV) {
        await pool.query(
          `INSERT INTO appointment_change_log
             (appointment_id, field, field_label, old_value, new_value, changed_by, changed_by_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [id, k, TRACK[k], oldV || null, newV || null, actor.name || null, actor.id],
        );
      }
    }

    if (bookingMove) {
      try {
        await releaseMovedFloorVisit(id, before.appointment_date, bookingMove.appointment_date);
      } catch (e) {
        console.error(`[GHM] floor visit release failed for appointment ${id}:`, e.message);
      }
    }
    if (touchesSheetBooking) {
      try {
        const bookingId = await syncSheetBooking(id, actor, { wasLive: sheetWasLive });
        if (bookingId) await noteGhmEdit(bookingId, actor, "booking");
      } catch (e) {
        console.error(`[GHM] sheet booking sync failed for appointment ${id}:`, e.message);
      }
    }
    await noteGhmEdit(id, actor);
    res.json(r.rows[0]);
  } catch (e) {
    handleError(res, e, "GHM appointment update");
  }
}

router.patch("/ghm-appointments/:id", patchGhmAppointment);

// GET /api/appointment-changes?appointment_id=X — doctor change history
router.get("/appointment-changes", async (req, res) => {
  try {
    const { appointment_id } = req.query;
    if (!appointment_id) return res.status(400).json({ error: "appointment_id required" });
    const rowId = Number(appointment_id) > 0 ? Number(appointment_id) : 0;
    const patientId = await patientOf(appointment_id);
    const r = await pool.query(
      `WITH rows AS (
         SELECT a.* FROM appointments a
          WHERE a.id = $1
             OR ($2::int IS NOT NULL AND a.patient_id = $2::int)
             OR a.file_no = (SELECT file_no FROM appointments WHERE id = $1)
       ),
       superseding AS (
         SELECT DISTINCT ON (p.id) p.id AS appointment_id, p.appointment_date AS visit_date,
                p.preferred_date, nb.appointment_date AS booked_date, ${bookedAt("nb")} AS booked_at,
                COALESCE((SELECT bl.changed_by FROM appointment_change_log bl
                           WHERE bl.appointment_id = nb.id AND bl.field = 'booking_created'
                           ORDER BY bl.changed_at DESC LIMIT 1),
                         NULLIF(nb.booked_by_name, ''),
                         CASE nb.source WHEN 'sheets' THEN 'Booking sheet'
                                        WHEN 'healthray' THEN 'HealthRay' END) AS booked_by
           FROM rows p
           JOIN appointments nb
             ON nb.file_no = p.file_no
            AND nb.id <> p.id
            AND nb.appointment_date IS DISTINCT FROM p.preferred_date
            AND COALESCE(nb.status, '') <> 'cancelled'
            AND COALESCE(nb.booking_status, '') <> 'cancelled'
            AND ${bookedAt("nb")} > ${preferredSetAt("p")}
          WHERE p.preferred_date IS NOT NULL
          ORDER BY p.id, booked_at ASC
       )
       SELECT l.id, l.appointment_id, r.appointment_date AS visit_date,
              CASE WHEN l.field = ANY($3::text[]) THEN 'audit' ELSE 'change' END AS kind,
              l.field, l.field_label, l.old_value, l.new_value, l.changed_at,
              l.changed_by, l.changed_by_id
         FROM appointment_change_log l JOIN rows r ON r.id = l.appointment_id
        WHERE l.field <> 'booking_created'
       UNION ALL
       SELECT NULL, r.id, r.appointment_date, 'booking',
              'appointment_date', 'Appointment booked', NULL,
              CONCAT_WS(' · ', r.appointment_date::text, NULLIF(r.time_slot, '')),
              COALESCE(bl.changed_at, r.created_at),
              COALESCE(NULLIF(bl.changed_by, ''), NULLIF(r.booked_by_name, ''),
                       CASE r.source WHEN 'sheets' THEN 'Booking sheet'
                                     WHEN 'healthray' THEN 'HealthRay' END),
              bl.changed_by_id
         FROM rows r
         LEFT JOIN LATERAL (
           SELECT l.changed_at, l.changed_by, l.changed_by_id
             FROM appointment_change_log l
            WHERE l.appointment_id = r.id AND l.field = 'booking_created'
            ORDER BY l.changed_at DESC LIMIT 1
         ) bl ON TRUE
        WHERE r.appointment_date IS NOT NULL
       UNION ALL
       SELECT NULL, al.entity_id, (al.details->>'appointment_date')::date, 'audit',
              'appointment_deleted', 'Appointment deleted', NULL,
              al.details->>'booking', al.created_at, al.details->>'deleted_by', al.doctor_id
         FROM audit_log al
        WHERE al.action = 'delete_appointment'
          AND (al.details->>'file_no' = (SELECT file_no FROM appointments WHERE id = $1)
               OR ($2::int IS NOT NULL AND (al.details->>'patient_id')::int = $2::int))
       UNION ALL
       SELECT NULL, s.appointment_id, s.visit_date, 'superseded',
              'preferred_date', 'Preferred Date superseded', s.preferred_date::text,
              CONCAT('Booked for ', s.booked_date::text), s.booked_at, s.booked_by, NULL
         FROM superseding s
       ORDER BY changed_at DESC NULLS LAST, id DESC NULLS LAST`,
      [rowId, patientId, [...AUDIT_FIELDS]],
    );
    res.json(r.rows);
  } catch (e) {
    handleError(res, e, "Appointment changes list");
  }
});

// DELETE /api/appointment-changes/:id — remove a doctor-change log entry
// Columns that may be reverted when their change log is deleted
const REVERTIBLE_FIELDS = new Set([
  "doctor_name",
  "preferred_doctor",
  "preferred_date",
  "preferred_time_slot",
  "call_made_by",
]);

router.delete("/appointment-changes/:id", async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT appointment_id, field, field_label, old_value, new_value, changed_at, changed_by
         FROM appointment_change_log WHERE id=$1`,
      [req.params.id],
    );
    if (!found.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Change log not found" });
    }
    const { appointment_id, field, old_value, changed_at } = found.rows[0];
    const holder = await heldByOther(req, appointment_id, client);
    if (holder) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: lockedBy(holder) });
    }
    if (SLOT_FIELDS.has(field) && !(await canAssignSlots(req.doctor, client))) {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: NO_SLOT_ACCESS });
    }
    if (AUDIT_FIELDS.has(field)) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "This history entry is a permanent record." });
    }

    await client.query("DELETE FROM appointment_change_log WHERE id=$1", [req.params.id]);
    const removed = found.rows[0];
    await logAppointmentEvent(client, {
      appointmentId: appointment_id,
      field: "history_deleted",
      label: "History entry deleted",
      oldValue: [
        removed.field_label || removed.field,
        `${removed.old_value || "—"} → ${removed.new_value || "—"}`,
        removed.changed_by && `by ${removed.changed_by}`,
      ]
        .filter(Boolean)
        .join(" · "),
      actor: claimant(req),
    });

    // Undo the change: if this was the LATEST change for that field, revert the
    // appointment's value back to what it was before (old_value).
    if (REVERTIBLE_FIELDS.has(field)) {
      const newer = await client.query(
        `SELECT 1 FROM appointment_change_log
         WHERE appointment_id=$1 AND field=$2 AND changed_at > $3
         LIMIT 1`,
        [appointment_id, field, changed_at],
      );
      if (!newer.rows.length) {
        await client.query(`UPDATE appointments SET ${field} = $1 WHERE id = $2`, [
          old_value || null,
          appointment_id,
        ]);
      }
    }

    await client.query("COMMIT");
    await noteGhmEdit(appointment_id, claimant(req), "history");
    res.json({ ok: true, reverted_field: field, appointment_id });
  } catch (e) {
    await client.query("ROLLBACK");
    handleError(res, e, "Appointment change delete");
  } finally {
    client.release();
  }
});

// GET /api/ghm-appointments/whatsapp-preview — preview generated message
router.get("/ghm-appointments/whatsapp-preview", (req, res) => {
  const { patient_name, doctor_name, appointment_date, time_slot, visit_type } = req.query;
  if (!patient_name || !doctor_name || !appointment_date || !time_slot)
    return res
      .status(400)
      .json({ error: "patient_name, doctor_name, appointment_date, time_slot required" });
  const msgs = buildWhatsappMessage({
    patient_name,
    doctor_name,
    appointment_date,
    time_slot,
    visit_type,
  });
  res.json({ ...msgs, reporting_time_slot: REPORTING_MAP[time_slot] || time_slot });
});

export default router;
