import { patientAgeSql } from "../services/patientAgeSql.js";
import { Router } from "express";
import { createRequire } from "module";
import pool from "../config/db.js";
import { withNewFileNo } from "../services/patientFileNo.js";
import { isWithin3VisitType, patientTypeSql } from "../../shared/slotCapacity.js";
import {
  slotFullAfterChange,
  slotFullFor,
  slotFullResponse,
} from "../services/slots/capacityGuard.js";
import { handleError } from "../utils/errorHandler.js";
import { validate } from "../middleware/validate.js";
import { recordIdGuard } from "../middleware/recordIdGuard.js";
import {
  actorOf,
  logBookingCreated,
  logFieldChanges,
  describeBooking,
} from "../services/appointmentHistory.js";
import { checkSchemeCap, logCapOverride } from "../services/schemeCap.js";
import { appointmentCreateSchema, appointmentUpdateSchema } from "../schemas/index.js";
import {
  resolveDoctorIdByName,
  checkBookingAvailability as checkAvailability,
} from "../services/bookingGuard.js";
import { checkPatientBlocked, blockedResponse, blockActor } from "../services/patientBlockGuard.js";
import {
  bookableDoctors,
  doctorsById,
  rankAvailable,
  verdictsAcrossDates,
} from "../services/availability.js";
import { labelSpan } from "../services/slots/dayView.js";
import { preferredSuperseded } from "../services/ghmDayWindow.js";
import { ASSIGNED_TODAY_SQL } from "../services/assistedDoctor.js";
import { resolveStaffFilter, appointmentStaffSql } from "../services/staffFilter.js";

// Blocked patients are hidden from working lists — nobody should be calling,
// booking or preparing for them. They stay findable in /find and on the admin
// Blocked tab. See docs/PATIENT_BLOCKLIST_PLAN.md §4.3
const NOT_BLOCKED = (a = "a") =>
  ` AND NOT EXISTS (SELECT 1 FROM patients bp WHERE bp.id = ${a}.patient_id AND bp.is_blocked)`;

const require = createRequire(import.meta.url);
// Outbound Genie sync removed 2026-05-01 — dual-DB routing replaces it.
const noop = () => Promise.resolve();
const syncAppointmentToGenie = noop;
const syncCareTeamToGenie = noop;

const router = Router();
router.param("id", recordIdGuard);

// List appointments (paginated)
router.get("/appointments", async (req, res) => {
  try {
    const { date, doctor, status } = req.query;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;
    const d = date || new Date().toISOString().split("T")[0];

    let where = `WHERE a.appointment_date = $1` + NOT_BLOCKED("a");
    const params = [d];
    const staff = await resolveStaffFilter(req.query.doctor_id);
    if (staff) {
      params.push(staff.id, staff.ownNames);
      where += ` AND ${appointmentStaffSql("a", `$${params.length - 1}`, `$${params.length}`)}`;
    } else if (doctor) {
      params.push(`%${doctor}%`);
      where += ` AND (a.doctor_name ILIKE $${params.length} OR a.doctor_name IN (SELECT short_name FROM doctors WHERE name ILIKE $${params.length}))`;
    }
    if (req.rxMoId) {
      params.push(req.rxMoId);
      where += ` AND ${ASSIGNED_TODAY_SQL("a.patient_id", `$${params.length}`)}`;
    }
    if (status) {
      params.push(status);
      where += ` AND a.status = $${params.length}`;
    }
    const orderBy = ` ORDER BY a.time_slot ASC NULLS LAST, a.created_at ASC`;

    const countIdx = params.length + 1;
    const [countResult, dataResult] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS total FROM appointments a ${where}`, params),
      pool.query(
        `SELECT a.*, COALESCE(p.id, a.patient_id) AS patient_id, ${patientAgeSql("p")} AS age, p.sex
         FROM appointments a
         LEFT JOIN patients p
           ON (a.file_no IS NOT NULL AND p.file_no = a.file_no)
           OR (a.file_no IS NULL AND p.id = a.patient_id)
         ${where}${orderBy} LIMIT $${countIdx} OFFSET $${countIdx + 1}`,
        [...params, limit, offset],
      ),
    ]);

    const total = countResult.rows[0]?.total || 0;
    res.json({
      data: dataResult.rows,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    });
  } catch (e) {
    handleError(res, e, "Appointments list");
  }
});

// Appointments whose assigned doctor is now UNAVAILABLE for that date+slot
// (the doctor went on leave/break/etc. after the patient was booked). Returns
// each with the current ("previous") doctor, the reason, and suggested doctors.
// MUST be declared before "/appointments/:id" so "conflicts" isn't read as an id.
const CONFLICT_ROW_COLUMNS = `a.alt_phone, a.visit_type, a.booking_status, a.patient_category,
              a.appointment_type, a.call_status, a.call_made_by, a.call_date, a.call_notes,
              COALESCE(a.age, ${patientAgeSql("p")}) AS disp_age, COALESCE(a.sex, p.sex) AS disp_sex`;

router.get("/appointments/conflicts", async (req, res) => {
  try {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const start = req.query.from || req.query.date || today;
    const end = req.query.to || req.query.date || null;

    const [{ rows }, plans, candidates] = await Promise.all([
      pool.query(
        `SELECT a.id, a.patient_id, a.patient_name, a.file_no, a.phone,
              a.appointment_date::text AS appointment_date, a.time_slot, a.doctor_name,
              COALESCE(a.doctor_id, resolve_doctor_id(a.doctor_name)) AS doctor_id, a.status,
              ${CONFLICT_ROW_COLUMNS}, ${patientTypeSql("a")} AS patient_type
         FROM appointments a
         LEFT JOIN patients p ON p.id = a.patient_id
        WHERE a.appointment_date >= $1::date
          AND ($2::date IS NULL OR a.appointment_date <= $2::date)
          AND a.doctor_name IS NOT NULL AND a.time_slot IS NOT NULL
          AND LOWER(COALESCE(a.status,'')) NOT IN
              ('cancelled','no_show','completed','seen','in_visit','checkedin')
        ORDER BY a.appointment_date, a.time_slot`,
        [start, end],
      ),
      pool.query(
        `SELECT a.id, a.patient_id, a.patient_name, a.file_no, a.phone, a.status,
              a.preferred_date::text AS appointment_date, a.preferred_time_slot AS time_slot,
              pd.doctor_name, COALESCE(resolve_doctor_id(pd.doctor_name), a.doctor_id) AS doctor_id,
              ${CONFLICT_ROW_COLUMNS}, ${patientTypeSql("a")} AS patient_type
         FROM appointments a
         LEFT JOIN patients p ON p.id = a.patient_id
        CROSS JOIN LATERAL (
          SELECT COALESCE(NULLIF(TRIM(a.preferred_doctor), ''), a.doctor_name) AS doctor_name
        ) pd
        WHERE a.preferred_date >= $1::date
          AND ($2::date IS NULL OR a.preferred_date <= $2::date)
          AND NULLIF(TRIM(a.preferred_time_slot), '') IS NOT NULL
          AND pd.doctor_name IS NOT NULL
          AND COALESCE(a.status, '') <> 'cancelled'
          AND COALESCE(a.booking_status, '') <> 'cancelled'
          AND NOT (a.preferred_date = a.appointment_date
                   AND a.time_slot IS NOT DISTINCT FROM a.preferred_time_slot
                   AND pd.doctor_name = a.doctor_name)
          AND NOT (SELECT ${preferredSuperseded("a")})
        ORDER BY a.preferred_date, a.preferred_time_slot`,
        [start, end],
      ),
      bookableDoctors(),
    ]);

    const items = [
      ...rows.map((a) => ({ ...a, plan: "booking" })),
      ...plans.rows.map((a) => ({ ...a, plan: "preferred" })),
    ]
      .filter((a) => a.doctor_id)
      .sort(
        (x, y) =>
          x.appointment_date.localeCompare(y.appointment_date) ||
          String(x.time_slot).localeCompare(String(y.time_slot)),
      );
    const conflicts = [];
    if (items.length) {
      const owners = await doctorsById([...new Set(items.map((a) => a.doctor_id))]);
      const everyone = [
        ...new Map([...candidates, ...owners.values()].map((d) => [d.id, d])).values(),
      ];
      const dates = [...new Set(items.map((a) => a.appointment_date))];
      const verdict = await verdictsAcrossDates(everyone, dates);
      for (const a of items) {
        const owner = owners.get(a.doctor_id);
        if (!owner) continue;
        const av = verdict(owner, a.appointment_date, a.time_slot);
        if (av.available) continue;
        if (["unknown_slot", "full", "unknown_doctor"].includes(av.reason)) continue;
        const scheduleGap =
          av.reason === "not_working" || (av.reason === "break" && !av.time_off_id);
        if (scheduleGap && (a.plan === "preferred" || !labelSpan(a.time_slot))) continue;
        conflicts.push({
          appointment_id: a.id,
          plan: a.plan,
          patient_id: a.patient_id,
          patient_name: a.patient_name,
          file_no: a.file_no,
          phone: a.phone,
          appointment_date: a.appointment_date,
          time_slot: a.time_slot,
          current_doctor: a.doctor_name,
          status: a.status,
          alt_phone: a.alt_phone,
          disp_age: a.disp_age,
          disp_sex: a.disp_sex,
          visit_type: a.visit_type,
          booking_status: a.booking_status,
          patient_category: a.patient_category,
          appointment_type: a.appointment_type,
          call_status: a.call_status,
          call_made_by: a.call_made_by,
          call_date: a.call_date,
          call_notes: a.call_notes,
          reason: av.reason,
          detail: av.detail || null,
          suggested_doctors: rankAvailable(
            candidates.filter((d) => d.id !== a.doctor_id),
            (d) => verdict(d, a.appointment_date, a.time_slot),
            { patientType: a.patient_type },
          ),
        });
      }
    }
    res.json({ from: start, to: end, count: conflicts.length, conflicts });
  } catch (e) {
    handleError(res, e, "Appointment conflicts");
  }
});

// Create appointment — auto-matches patient by file_no/phone if patient_id not provided
router.post("/appointments", validate(appointmentCreateSchema), async (req, res) => {
  try {
    let {
      patient_id,
      patient_name,
      file_no,
      phone,
      doctor_name,
      appointment_date,
      time_slot,
      visit_type,
      notes,
      category,
      is_walkin,
    } = req.body;

    // Auto-match patient if patient_id not provided
    if (!patient_id && patient_name && file_no) {
      const match = await pool.query(`SELECT id FROM patients WHERE file_no = $1 LIMIT 1`, [
        file_no,
      ]);
      if (match.rows[0]) {
        patient_id = match.rows[0].id;
      }
    }

    // Blocklist. Checked once identity is resolved and BEFORE the auto-create
    // below, so a blocked patient is never laundered into a fresh chart.
    const blocked = await checkPatientBlocked({
      patientId: patient_id,
      force: req.body.force,
      role: req.doctor?.role,
      actor: blockActor(req),
    });
    if (blocked) return res.status(409).json(blockedResponse(blocked));

    const full = await slotFullFor({
      doctorName: doctor_name,
      date: appointment_date,
      slot: time_slot,
      patientId: patient_id,
      fileNo: file_no,
      walkin: is_walkin,
      visitType: patient_id || isWithin3VisitType(visit_type) ? visit_type : null,
    });
    if (full) return res.status(409).json(slotFullResponse(full));

    // Auto-create patient if still unmatched — a genuinely new person with an
    // auto-generated file_no.
    if (!patient_id && patient_name) {
      const typedFileNo = file_no || null;
      const insertPatient = (fileNo, db) =>
        db.query(
          `INSERT INTO patients (name, phone, file_no, file_no_auto)
           VALUES ($1, $2, $3, $4) RETURNING id, file_no`,
          [patient_name, phone || null, fileNo, !typedFileNo],
        );
      try {
        const newPt = typedFileNo
          ? await insertPatient(typedFileNo, pool)
          : await withNewFileNo(insertPatient);
        patient_id = newPt.rows[0].id;
        file_no = newPt.rows[0].file_no;
      } catch (dupErr) {
        const existing = await pool.query(
          `SELECT id, file_no FROM patients WHERE file_no = $1 LIMIT 1`,
          [typedFileNo],
        );
        if (existing.rows[0]) {
          patient_id = existing.rows[0].id;
          file_no = existing.rows[0].file_no;
        }
      }
    }

    const apptDate = appointment_date || new Date().toISOString().split("T")[0];
    const apptSlot = time_slot || null;
    const apptDoctor = doctor_name || null;
    const apptDoctorId = await resolveDoctorIdByName(apptDoctor);

    // Availability enforcement (no-op unless SCHEDULE_ENFORCEMENT=warn|strict).
    const avail = await checkAvailability({
      doctorId: apptDoctorId,
      date: apptDate,
      slot: apptSlot,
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

    // Scheme daily cap. The scheme comes from the patient, because this path has
    // no category field of its own — the INSERT below snapshots the same value.
    const capScheme = patient_id
      ? (await pool.query(`SELECT scheme_code FROM patients WHERE id = $1`, [patient_id])).rows[0]
          ?.scheme_code
      : null;
    const capState = await checkSchemeCap({
      schemeCode: capScheme,
      date: apptDate,
      force: req.body.force,
      role: req.doctor?.role,
    });
    if (capState?.blocked) {
      return res.status(409).json({
        error: "scheme_cap_full",
        reason: capState.reason,
        detail: capState.detail,
        alternatives: capState.alternatives,
        booked: capState.booked,
        cap: capState.cap,
      });
    }
    if (capState?.overridden) {
      await logCapOverride({
        schemeCode: capScheme,
        date: apptDate,
        booked: capState.booked,
        cap: capState.cap,
        actorId: req.doctor?.doctor_id ?? null,
        actorName: req.doctor?.short_name || req.doctor?.doctor_name || null,
      });
    }

    // Walk-in inserts always start scheduled — must match the index predicate
    // so the ON CONFLICT arbiter is found.
    const apptStatus = "scheduled";
    // ON CONFLICT DO NOTHING against idx_appt_patient_day_slot_doc_status —
    // a double-click or concurrent insert with the same (file_no, date, slot,
    // doctor, status) returns the existing row instead of creating a duplicate.
    // Different time_slot OR different doctor OR different status still creates
    // a new row — that lets a cancelled stub + real visit coexist, and a
    // patient seeing two doctors back-to-back is allowed.
    let { rows } = await pool.query(
      `INSERT INTO appointments (patient_id, patient_name, file_no, phone, doctor_name, appointment_date, time_slot, visit_type, notes, category, is_walkin, status, doctor_id,
        -- Snapshot of the patient's scheme at creation, never a live join: a
        -- card that lapses later must not rewrite this booking's billing or the
        -- day's cap count (33-PATIENT-SCHEME-PLAN.md §2).
        patient_category)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,
               (SELECT scheme_code FROM patients WHERE id = $1))
       ON CONFLICT (file_no, appointment_date, time_slot, doctor_name, status)
         WHERE file_no IS NOT NULL AND appointment_date IS NOT NULL
           AND time_slot IS NOT NULL AND doctor_name IS NOT NULL
           AND status IS NOT NULL
         DO NOTHING
       RETURNING *`,
      [
        patient_id || null,
        patient_name,
        file_no || null,
        phone || null,
        apptDoctor,
        apptDate,
        apptSlot,
        visit_type || "OPD",
        notes || null,
        category || null,
        is_walkin || false,
        apptStatus,
        apptDoctorId,
      ],
    );
    if (rows[0]) await logBookingCreated(pool, rows[0], actorOf(req));
    if (!rows[0] && file_no && apptDate && apptSlot && apptDoctor) {
      const existing = await pool.query(
        `SELECT * FROM appointments
          WHERE file_no = $1 AND appointment_date = $2 AND time_slot = $3
            AND doctor_name = $4 AND status = $5
          LIMIT 1`,
        [file_no, apptDate, apptSlot, apptDoctor, apptStatus],
      );
      rows = existing.rows;
    }
    if (rows[0]?.patient_id) {
      syncAppointmentToGenie(rows[0].patient_id, pool).catch((e) =>
        console.warn("[Appt] Appointment push skipped:", e.message),
      );
      if (rows[0].doctor_name) {
        syncCareTeamToGenie(rows[0].patient_id, pool).catch((e) =>
          console.warn("[Appt] Care team push skipped:", e.message),
        );
      }
    }
    // In 'warn' mode surface why this would have been blocked (still inserted).
    if (avail?.warn && rows[0]) {
      rows[0]._availability_warning = { reason: avail.reason, detail: avail.detail || null };
      console.warn(
        `[Appt] availability WARN: ${apptDoctor} ${apptDate} ${apptSlot} -> ${avail.reason}`,
      );
    }
    res.json(rows[0]);
  } catch (e) {
    handleError(res, e, "Appointment create");
  }
});

// Get single appointment
router.get("/appointments/:id", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.*, COALESCE(p.id, a.patient_id) AS patient_id,
              COALESCE(a.age, ${patientAgeSql("p")}) AS age, COALESCE(a.sex, p.sex) AS sex
       FROM appointments a
       LEFT JOIN patients p
         ON (a.file_no IS NOT NULL AND p.file_no = a.file_no)
         OR (a.file_no IS NULL AND p.id = a.patient_id)
       WHERE a.id=$1`,
      [req.params.id],
    );
    if (!rows[0]) return res.status(404).json({ error: "Not found" });
    res.json(rows[0]);
  } catch (e) {
    handleError(res, e, "Appointment get");
  }
});

// Update appointment
router.put("/appointments/:id", validate(appointmentUpdateSchema), async (req, res) => {
  try {
    const { doctor_name, appointment_date, time_slot, visit_type, status, notes } = req.body;
    const before = (
      await pool.query(
        `SELECT doctor_name, appointment_date::text AS appointment_date, time_slot,
                visit_type, status, notes
           FROM appointments WHERE id=$1`,
        [req.params.id],
      )
    ).rows[0];

    // Enforce availability when the assignment target (doctor/date/slot) changes.
    let newDoctorId;
    if (doctor_name != null || appointment_date != null || time_slot != null) {
      const cur = await pool.query(
        "SELECT patient_id, doctor_name, appointment_date, time_slot FROM appointments WHERE id=$1",
        [req.params.id],
      );
      if (!cur.rows[0]) return res.status(404).json({ error: "Not found" });

      // Moving a blocked patient to a new doctor/date/slot is a new booking in
      // all but name. Status-only updates are left alone — staff must still be
      // able to cancel or complete an existing appointment.
      const blocked = await checkPatientBlocked({
        patientId: cur.rows[0].patient_id,
        force: req.body.force,
        role: req.doctor?.role,
        actor: blockActor(req),
      });
      if (blocked) return res.status(409).json(blockedResponse(blocked));

      const effDoctor = doctor_name ?? cur.rows[0].doctor_name;
      const effDate = appointment_date ?? cur.rows[0].appointment_date;
      const effSlot = time_slot ?? cur.rows[0].time_slot;
      const effDoctorId = await resolveDoctorIdByName(effDoctor);
      if (doctor_name != null) newDoctorId = effDoctorId;
      const avail = await checkAvailability({
        doctorId: effDoctorId,
        date: effDate,
        slot: effSlot,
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
    }

    const full = await slotFullAfterChange(req.params.id, {
      doctor_name: doctor_name ?? undefined,
      appointment_date: appointment_date ?? undefined,
      time_slot: time_slot ?? undefined,
      visit_type: visit_type ?? undefined,
      status: status ?? undefined,
    });
    if (full) return res.status(409).json(slotFullResponse(full));

    const { rows } = await pool.query(
      `UPDATE appointments SET doctor_name=COALESCE($2,doctor_name), appointment_date=COALESCE($3,appointment_date),
       time_slot=COALESCE($4,time_slot), visit_type=COALESCE($5,visit_type), status=COALESCE($6,status),
       notes=COALESCE($7,notes), doctor_id=COALESCE($8,doctor_id), updated_at=NOW() WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        doctor_name,
        appointment_date,
        time_slot,
        visit_type,
        status,
        notes,
        newDoctorId ?? null,
      ],
    );
    if (!rows[0]) return res.status(404).json({ error: "Not found" });
    await logFieldChanges(
      pool,
      rows[0].id,
      before,
      { doctor_name, appointment_date, time_slot, visit_type, status, notes },
      {
        doctor_name: "Assigned Doctor",
        appointment_date: "Appointment Date",
        time_slot: "Time Slot",
        visit_type: "Visit Type",
        status: "Status",
        notes: "Notes",
      },
      actorOf(req),
    );
    if (rows[0].patient_id) {
      syncAppointmentToGenie(rows[0].patient_id, pool).catch((e) =>
        console.warn("[Appt] Appointment push skipped:", e.message),
      );
      if (doctor_name) {
        syncCareTeamToGenie(rows[0].patient_id, pool).catch((e) =>
          console.warn("[Appt] Care team push skipped:", e.message),
        );
      }
    }
    res.json(rows[0]);
  } catch (e) {
    handleError(res, e, "Appointment update");
  }
});

// Delete appointment
router.delete("/appointments/:id", async (req, res) => {
  try {
    const gone = (
      await pool.query(
        `DELETE FROM appointments WHERE id=$1
         RETURNING id, patient_id, file_no, patient_name, appointment_date::text AS appointment_date,
                   time_slot, doctor_name, status`,
        [req.params.id],
      )
    ).rows[0];
    if (gone) {
      const actor = actorOf(req);
      await pool.query(
        `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
         VALUES ($1, 'delete_appointment', 'appointment', $2, $3)`,
        [
          actor.id,
          gone.id,
          JSON.stringify({ ...gone, deleted_by: actor.name, booking: describeBooking(gone) }),
        ],
      );
    }
    res.json({ success: true });
  } catch (e) {
    handleError(res, e, "Appointment delete");
  }
});

export default router;
