// ── Google Sheets Cron — imports upcoming OPD appointments from sheet tabs ──

import { readUpcomingAppointments, parseSheetDate } from "../sheets/reader.js";
import pool from "../../config/db.js";
import { ownFu, IST_TODAY } from "../ghmDayWindow.js";
import { noteSyncedWhileBlocked } from "../patientBlockGuard.js";
import { SHEET_SYNC_ACTOR, logAppointmentEvent, logBookingCreated } from "../appointmentHistory.js";
import { createLogger } from "../logger.js";
import { tryAcquireCronLock, CRON_LOCK_KEYS } from "./lowPriority.js";

const { log, error } = createLogger("Sheets Sync");

// ── Ensure source column exists ────────────────────────────────────────────
let columnsReady = false;
async function ensureSheetColumns() {
  if (columnsReady) return;
  await pool.query(`
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS source TEXT;
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS sheet_condition TEXT;
  `);
  columnsReady = true;
}

// ── Parse DOB from formats like "21/May/1979", "29 yrs", etc. ──────────────
function parseDOB(raw) {
  if (!raw) return { dob: null, age: null };
  const s = raw.toString().trim();

  // "29 yrs" or "65 yrs" → age only
  const ageMatch = s.match(/^(\d{1,3})\s*yrs?$/i);
  if (ageMatch) return { dob: null, age: +ageMatch[1] };

  // "21/May/1979"
  const dobMatch = s.match(/^(\d{1,2})\/([A-Za-z]+)\/(\d{4})$/);
  if (dobMatch) {
    const [, day, monStr, year] = dobMatch;
    const monthNums = {
      jan: "01",
      feb: "02",
      mar: "03",
      apr: "04",
      may: "05",
      jun: "06",
      jul: "07",
      aug: "08",
      sep: "09",
      oct: "10",
      nov: "11",
      dec: "12",
    };
    const monthIdx = {
      jan: 0,
      feb: 1,
      mar: 2,
      apr: 3,
      may: 4,
      jun: 5,
      jul: 6,
      aug: 7,
      sep: 8,
      oct: 9,
      nov: 10,
      dec: 11,
    };
    const key = monStr.toLowerCase().slice(0, 3);
    const mon = monthNums[key];
    if (mon) {
      const dob = `${year}-${mon}-${day.padStart(2, "0")}`;
      const now = new Date();
      let age = now.getFullYear() - +year;
      const mi = monthIdx[key];
      if (now.getMonth() < mi || (now.getMonth() === mi && now.getDate() < +day)) age--;
      return { dob, age: age > 0 ? age : null };
    }
  }

  return { dob: null, age: null };
}

// ── Map sheet visit type codes → our visit types ───────────────────────────
function mapSheetVisitType(code) {
  if (!code) return "OPD";
  const c = code.toUpperCase().trim();
  if (c === "FU" || c === "FOLLOW-UP" || c === "FOLLOW UP") return "Follow-Up";
  if (c === "NEW") return "New Patient";
  if (c === "TELE" || c === "ONLINE") return "Tele";
  return "OPD";
}

// ── Map sheet time slot "11 AM to 12 PM" → "11:00", "2:30 PM to 3 PM" → "14:30"
function mapSheetTimeSlot(slot) {
  if (!slot) return null;
  const match = slot.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i);
  if (!match) return slot;
  let h = +match[1];
  const min = match[2] || "00";
  if (match[3].toUpperCase() === "PM" && h !== 12) h += 12;
  if (match[3].toUpperCase() === "AM" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${min}`;
}

// ── Clean phone (strip notes like "calling", "whts", extra numbers) ────────
function cleanPhone(raw) {
  if (!raw) return null;
  // Take the first 10-digit number
  const match = raw.match(/(\d{10})/);
  return match ? match[1] : raw.replace(/[^\d+]/g, "").slice(0, 15) || null;
}

// ── Import a single patient row into appointments ──────────────────────────
async function importSheetPatient(patient, tabDate) {
  const fileNo = (patient["File No (Mandatory)"] || "").trim();
  const name = (patient["Patient Name (req for File No)"] || "").replace(/\n.*/, "").trim();
  const apptDateRaw = patient["Appointment Date"];
  const gender = (patient["Gender"] || "").trim();
  const dobRaw = patient["DOB (DD/MMM/YYYY)"];
  const phoneRaw = patient["Mobile Number (req for File No)"];
  const address = (patient["Address"] || "").trim();
  const email = (patient["Email ID (req for File No)"] || "").trim();
  const condition = (patient["Condition (req for File No)"] || "").trim();
  const visitTypeCode = patient["Standard Instruction for Visit Type"];
  const timeSlotRaw = patient["Reporting Time Slot"];

  // Skip invalid rows (no file number or name, or #N/A data)
  if (!name || name === "#N/A") return null;
  if (!fileNo || fileNo === "#N/A" || !fileNo.startsWith("P_")) return null;

  const apptDate = parseSheetDate(apptDateRaw) || tabDate;
  if (!apptDate) return null;

  const { dob, age } = parseDOB(dobRaw);
  const phone = cleanPhone(phoneRaw);
  const visitType = mapSheetVisitType(visitTypeCode);
  const timeSlot = mapSheetTimeSlot(timeSlotRaw);
  const sex = gender || null;

  // ── Upsert patient ──
  let patientId = null;

  // Match by file_no only (hospital-unique). Phone is unreliable because
  // family members frequently share a number.
  const byFileNo = fileNo
    ? await pool.query(
        `SELECT id, phone, address, email, dob, age, sex FROM patients WHERE file_no = $1`,
        [fileNo],
      )
    : { rows: [] };

  const existingPatient = byFileNo.rows[0] || null;

  if (existingPatient) {
    patientId = existingPatient.id;
    const p = existingPatient;

    // Update missing patient details from sheet data
    const updates = [];
    const values = [patientId];
    let idx = 2;

    if (!p.phone && phone) {
      updates.push(`phone = $${idx++}`);
      values.push(phone);
    }
    if (!p.address && address) {
      updates.push(`address = $${idx++}`);
      values.push(address);
    }
    if (!p.email && email) {
      updates.push(`email = $${idx++}`);
      values.push(email);
    }
    if (!p.dob && dob) {
      updates.push(`dob = $${idx++}::date`);
      values.push(dob);
    }
    if (!p.age && age) {
      updates.push(`age = $${idx++}`);
      values.push(age);
    }
    if (!p.sex && sex) {
      updates.push(`sex = $${idx++}`);
      values.push(sex);
    }

    if (updates.length > 0) {
      await pool
        .query(
          `UPDATE patients SET ${updates.join(", ")}, updated_at = NOW() WHERE id = $1`,
          values,
        )
        .catch(() => {}); // Ignore constraint errors on update (e.g. phone already taken)
    }
  } else {
    try {
      const res = await pool.query(
        `INSERT INTO patients (name, phone, file_no, age, sex, address, dob, email)
         VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8)
         RETURNING id`,
        [name, phone, fileNo, age, sex, address || null, dob, email || null],
      );
      patientId = res.rows[0].id;
    } catch (e) {
      if (e.code === "23505") {
        // Phone conflict (family members sharing a number) — insert without phone
        try {
          const res2 = await pool.query(
            `INSERT INTO patients (name, file_no, age, sex, address, dob, email)
             VALUES ($1, $2, $3, $4, $5, $6::date, $7)
             ON CONFLICT (file_no) DO UPDATE SET name = EXCLUDED.name
             RETURNING id`,
            [name, fileNo, age, sex, address || null, dob, email || null],
          );
          patientId = res2.rows[0].id;
        } catch {
          // Last resort: find by file_no
          const dup = await pool.query(`SELECT id FROM patients WHERE file_no = $1`, [fileNo]);
          patientId = dup.rows[0]?.id || null;
        }
      } else {
        throw e;
      }
    }
  }

  if (!patientId) return null;

  // ── Check if appointment already exists for this patient + date ──
  const existing = await pool.query(
    `SELECT id, source, healthray_id FROM appointments
     WHERE file_no = $1 AND appointment_date = $2
     LIMIT 1`,
    [fileNo, apptDate],
  );

  if (existing.rows[0]) {
    // Already exists — if it was healthray-imported, don't overwrite; if sheet, update basic fields
    const row = existing.rows[0];
    if (row.healthray_id) return { id: row.id, action: "skip-healthray" };

    await pool.query(
      `UPDATE appointments SET
        patient_id = COALESCE($2, patient_id),
        patient_name = COALESCE(NULLIF(patient_name, ''), $3),
        phone = COALESCE(NULLIF(phone, ''), $4),
        time_slot = COALESCE(NULLIF(time_slot, ''), $5),
        visit_type = COALESCE(NULLIF(visit_type, ''), $6),
        age = COALESCE(age, $7), sex = COALESCE(NULLIF(sex, ''), $8),
        sheet_condition = $9, updated_at = NOW()
       WHERE id = $1`,
      [row.id, patientId, name, phone, timeSlot, visitType, age, sex, condition],
    );
    await linkPendingFollowUp(fileNo, apptDate, row.id);
    return { id: row.id, action: "updated" };
  }

  // ── Insert new appointment from sheet ──
  // ON CONFLICT guards against the SELECT-then-INSERT race when overlapping
  // sheets/today's-show runs both miss the existing-row check. The index has
  // a doctor_name column too, but the sheets path doesn't write doctor_name,
  // so the conflict can never fire here — kept as a no-op for symmetry with
  // the other insert paths and to surface any schema drift early.
  const { rows } = await pool.query(
    `INSERT INTO appointments
       (patient_id, patient_name, file_no, phone,
        appointment_date, time_slot, visit_type, status,
        is_walkin, age, sex, sheet_condition, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'scheduled', false, $8, $9, $10, 'sheets')
     ON CONFLICT (file_no, appointment_date, time_slot, doctor_name, status)
       WHERE file_no IS NOT NULL AND appointment_date IS NOT NULL
         AND time_slot IS NOT NULL AND doctor_name IS NOT NULL
         AND status IS NOT NULL
       DO NOTHING
     RETURNING id`,
    [patientId, name, fileNo, phone, apptDate, timeSlot, visitType, age, sex, condition],
  );
  noteSyncedWhileBlocked(patientId, "sheets_sync");

  if (rows[0]) {
    await logBookingCreated(
      pool,
      { id: rows[0].id, appointment_date: apptDate, time_slot: timeSlot },
      SHEET_SYNC_ACTOR,
    );
    await linkPendingFollowUp(fileNo, apptDate, rows[0].id);
    return { id: rows[0].id, action: "created" };
  }

  // Lost the race — another worker inserted the row first. Look it up so
  // downstream callers still get an id, mirroring the existing-row branch.
  const lookup = await pool.query(
    `SELECT id FROM appointments
      WHERE file_no = $1 AND appointment_date = $2 AND time_slot IS NOT DISTINCT FROM $3
      LIMIT 1`,
    [fileNo, apptDate, timeSlot],
  );
  return lookup.rows[0]
    ? { id: lookup.rows[0].id, action: "skip-race" }
    : { id: null, action: "skip-race" };
}

// ── Link a fresh booking to the follow-up it satisfies ──────────────────────
// A patient whose follow-up falls due on the 3rd, rung by the team and booked
// for the 1st, used to sit on BOTH days: the booking row on the 1st and the old
// visit still saying "due the 3rd". The callers rang them twice and the second
// call had nothing to offer. Stamping the booking's date onto that visit's
// preferred_date moves it to the day the patient is actually coming — the day
// window treats preferred_date as authoritative — and booking_status marks both
// rows Booked so the caller can see at a glance there is nothing left to do.
// The booking row gets its own date as preferred_date as well, so the column
// reads the same on whichever of the two days the caller is looking at.
//
// Only ever touches a follow-up that is still pending and unclaimed: a row the
// desk already gave a preferred_date to is somebody's decision, and a cancelled
// booking_status is not overwritten by an import.
async function linkPendingFollowUp(fileNo, apptDate, bookingId) {
  if (!fileNo || !apptDate) return null;

  const { rows } = await pool.query(
    `UPDATE appointments a SET preferred_date = $2,
            booking_status = COALESCE(a.booking_status, 'booked'),
            updated_at = NOW()
      WHERE id = (
        SELECT fu.id FROM appointments fu
         WHERE fu.file_no = $1
           AND fu.id <> $3
           AND fu.preferred_date IS NULL
           AND fu.appointment_date < $2
           AND ${ownFu("fu")} IS NOT NULL
           AND ${ownFu("fu")} <> $2
           AND ${ownFu("fu")} >= ${IST_TODAY}
         ORDER BY fu.appointment_date DESC NULLS LAST
         LIMIT 1
      )
      RETURNING a.id, (SELECT booking_status FROM appointments WHERE id = a.id) AS old_status`,
    [fileNo, apptDate, bookingId],
  );
  if (!rows[0]) return null;

  await logAppointmentEvent(pool, {
    appointmentId: rows[0].id,
    field: "preferred_date",
    label: "Preferred Date",
    newValue: apptDate,
    actor: SHEET_SYNC_ACTOR,
  });
  if (!rows[0].old_status) {
    await logAppointmentEvent(pool, {
      appointmentId: rows[0].id,
      field: "booking_status",
      label: "Booking Status",
      newValue: "booked",
      actor: SHEET_SYNC_ACTOR,
    });
  }

  const booking = await pool.query(
    `UPDATE appointments SET booking_status = 'booked',
            preferred_date = COALESCE(preferred_date, $2), updated_at = NOW()
      WHERE id = $1 AND booking_status IS NULL
        AND COALESCE(status, '') NOT IN ('completed', 'seen')
      RETURNING id`,
    [bookingId, apptDate],
  );
  if (booking.rows[0]) {
    await logAppointmentEvent(pool, {
      appointmentId: bookingId,
      field: "booking_status",
      label: "Booking Status",
      newValue: "booked",
      actor: SHEET_SYNC_ACTOR,
    });
  }
  return rows[0].id;
}

// ── Main sync: read all 3 tabs & import ────────────────────────────────────
export async function syncFromSheets() {
  const startTime = Date.now();
  log("Sync", "Reading upcoming appointment tabs...");

  // Per-family advisory lock — overlapping runs would race the SELECT-then-
  // INSERT path and produce duplicate appointment rows.
  const releaseLock = await tryAcquireCronLock("Sheets Sync", CRON_LOCK_KEYS.SHEETS_SYNC);
  if (!releaseLock) return { totalCreated: 0, totalUpdated: 0, totalSkipped: 0, totalErrors: 0 };

  try {
    await ensureSheetColumns();
    const tabsData = await readUpcomingAppointments();

    let totalCreated = 0,
      totalUpdated = 0,
      totalSkipped = 0,
      totalErrors = 0;

    for (const [tabName, tabInfo] of Object.entries(tabsData)) {
      const { date: tabDateRaw, patients } = tabInfo;
      const tabDate = parseSheetDate(tabDateRaw);

      log("Sync", `${tabName}: ${patients.length} rows, date=${tabDate || tabDateRaw}`);

      for (const patient of patients) {
        try {
          const result = await importSheetPatient(patient, tabDate);
          if (!result) {
            totalSkipped++;
            continue;
          }
          if (result.action === "created") totalCreated++;
          else if (result.action === "updated") totalUpdated++;
          else totalSkipped++;
        } catch (e) {
          totalErrors++;
          error("Sync", `Row error: ${e.message}`);
        }
      }
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    log(
      "Sync",
      `Done in ${elapsed}s — created: ${totalCreated}, updated: ${totalUpdated}, skipped: ${totalSkipped}, errors: ${totalErrors}`,
    );

    return { totalCreated, totalUpdated, totalSkipped, totalErrors };
  } catch (e) {
    error("Sync", `Fatal: ${e.message}`);
    throw e;
  } finally {
    await releaseLock();
  }
}

// ── Cron schedule: run every 30 min ────────────────────────────────────────
const SYNC_INTERVAL_MS = 30 * 60 * 1000;
let intervalId = null;

export const upcomingSheetSyncEnabled = () =>
  ["on", "1", "true", "yes"].includes(String(process.env.SHEETS_UPCOMING_SYNC || "").toLowerCase());

export function startSheetsCron() {
  if (!upcomingSheetSyncEnabled()) {
    log("Cron", "Upcoming appointments sheet sync is OFF (set SHEETS_UPCOMING_SYNC=on to enable)");
    return;
  }
  log("Cron", "Starting upcoming appointments sync (every 30 min)");

  // Run once on startup
  syncFromSheets().catch((e) => error("Cron", `Initial run failed: ${e.message}`));

  // Then every 30 minutes
  intervalId = setInterval(() => {
    syncFromSheets().catch((e) => error("Cron", `Scheduled run failed: ${e.message}`));
  }, SYNC_INTERVAL_MS);
}

export function stopSheetsCron() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
    log("Cron", "Stopped");
  }
}
