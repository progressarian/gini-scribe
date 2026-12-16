import pool from "../../config/db.js";
import { noteSyncedWhileBlocked } from "../patientBlockGuard.js";
import { SUPABASE_URL, SUPABASE_SERVICE_KEY, STORAGE_BUCKET } from "../../config/storage.js";
import { mapRecordType, toISTDate } from "./mappers.js";
import { createLogger } from "../logger.js";
import { applySyncedStatus } from "../appointmentStatus.js";
import { followRebookingToLabOnly } from "../giniflow/labOnlyVisits.js";
import { normalizeTestName } from "../../utils/labNormalization.js";
import { parseLabDate, collectNoteDates } from "../../utils/labDate.js";
import { stripFormPrefix, canonicalMedKey, routeForForm } from "../medication/normalize.js";
import { enrichMedWithDays } from "../medication/daysOfWeek.js";
import { findEarliestStartDates, resolveStartedDate } from "../medication/historicalStart.js";
import { markMedicationVisitStatus } from "../medication/visitStatus.js";
import { savePrescriptionForVisit, buildVisitPayloadFromDb } from "../prescriptionAutoSave.js";
import { notesReadFor, HEALTHRAY_NOTES_SQL, SCRIBE_NOTES_SQL } from "./notesRead.js";
import { normalizeWhenToTake } from "../../schemas/index.js";
import { keepStartingMedicines, keysHeldByOther } from "../giniflow/consultMedicines.js";
import { healthrayConsult, ownMedicines, saveHealthrayMedicines } from "./consultSync.js";
async function saveRxAfterSeen(patientId, appointmentId, consultationId) {
  if (!patientId) return;
  if (appointmentId) {
    const { rows } = await pool.query(
      `SELECT
         COALESCE(jsonb_array_length(healthray_medications), 0) AS hr_meds,
         COALESCE(jsonb_array_length(healthray_diagnoses), 0)   AS hr_dx,
         COALESCE(jsonb_array_length(opd_medications), 0)       AS opd_meds,
         COALESCE(jsonb_array_length(opd_diagnoses), 0)         AS opd_dx,
         opd_backfilled_at IS NOT NULL                          AS note_parsed
       FROM appointments WHERE id = $1`,
      [appointmentId],
    );
    const r = rows[0] || {};
    const hasClinical =
      r.note_parsed || (r.hr_meds || 0) + (r.hr_dx || 0) + (r.opd_meds || 0) + (r.opd_dx || 0) > 0;
    if (!hasClinical) {
      log(
        "autoSavePrescription",
        `appt=${appointmentId} pid=${patientId}: defer — clinical data not yet extracted`,
      );
      return;
    }
    if (!(await notesReadFor(appointmentId))) {
      log(
        "autoSavePrescription",
        `appt=${appointmentId} pid=${patientId}: defer — today's HealthRay notes not read yet`,
      );
      return;
    }
  }

  const payload = await buildVisitPayloadFromDb(patientId, { appointmentId });
  if (!payload) return;
  await savePrescriptionForVisit(patientId, payload, {
    appointmentId,
    consultationId,
    source: "visit",
    titlePrefix: "Prescription — Visit",
    overwrite: true,
  });
}

const rxSavesInFlight = new Map();

function autoSavePrescriptionAfterSeen(patientId, appointmentId, consultationId) {
  const key = `${patientId}:${appointmentId ?? ""}:${consultationId ?? ""}`;
  const running = rxSavesInFlight.get(key);
  if (running) {
    running.again = true;
    return running.promise;
  }
  const entry = { again: false };
  entry.promise = (async () => {
    try {
      do {
        entry.again = false;
        await saveRxAfterSeen(patientId, appointmentId, consultationId);
      } while (entry.again);
    } finally {
      rxSavesInFlight.delete(key);
    }
  })();
  rxSavesInFlight.set(key, entry);
  return entry.promise;
}

export async function maybeAutoSavePrescription(appointmentId) {
  if (!appointmentId) return;
  const { rows } = await pool.query(
    `SELECT patient_id, consultation_id, status FROM appointments WHERE id = $1`,
    [appointmentId],
  );
  const a = rows[0];
  if (!a || !a.patient_id || !a.consultation_id) return;
  if (!["seen", "completed"].includes(a.status)) return;
  await autoSavePrescriptionAfterSeen(a.patient_id, appointmentId, a.consultation_id).catch((e) =>
    console.warn("[maybeAutoSavePrescription] failed:", e.message),
  );
}
const { log, error } = createLogger("HealthRay Sync");
export async function downloadAndStore(
  patientId,
  docId,
  fileUrl,
  fileName,
  attachmentId,
  recordType,
  medicalRecordId,
) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    log("DB", `downloadAndStore skip: storage not configured`);
    return null;
  }

  let buffer, contentType;
  if (attachmentId) {
    try {
      const { downloadMedicalRecordFile } = await import("./client.js");
      const result = await downloadMedicalRecordFile(
        attachmentId,
        recordType || "Prescription/Rx",
        medicalRecordId || null,
      );
      if (result?.buffer?.length > 0) {
        buffer = result.buffer;
        contentType = result.contentType;
        log(
          "DB",
          `downloadAndStore: got actual file via download endpoint — ${buffer.length} bytes (${contentType}) for doc ${docId}`,
        );
      }
    } catch (e) {
      log("DB", `downloadAndStore: download endpoint failed for doc ${docId}: ${e.message}`);
    }
  }

  // 2. Fallback: download from the thumbnail/file URL
  if (!buffer && fileUrl) {
    try {
      const fileRes = await fetch(fileUrl);
      if (fileRes.ok) {
        buffer = Buffer.from(await fileRes.arrayBuffer());
        contentType = fileRes.headers.get("content-type")?.split(";")[0].trim();
      } else {
        log("DB", `downloadAndStore: thumbnail fetch failed ${fileRes.status} for doc ${docId}`);
      }
    } catch (e) {
      log("DB", `downloadAndStore: thumbnail fetch error for doc ${docId}: ${e.message}`);
    }
  }

  if (!buffer || buffer.length === 0) return null;

  if (contentType === "application/json" || buffer.slice(0, 1).toString() === "{") {
    log("DB", `downloadAndStore: rejecting JSON response for doc ${docId} (HealthRay error body)`);
    return null;
  }

  if (!contentType || contentType === "application/octet-stream") {
    const urlPath = (fileUrl || "").split("?")[0];
    const urlExt = urlPath.split(".").pop().toLowerCase();
    const extMime = {
      pdf: "application/pdf",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
    };
    contentType =
      extMime[urlExt] || extMime[fileName?.split(".").pop().toLowerCase()] || "application/pdf";
  }
  log("DB", `downloadAndStore: storing ${buffer.length} bytes (${contentType}) for doc ${docId}`);

  try {
    const extMap = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
    const ext = extMap[contentType] || fileName?.split(".").pop() || "pdf";
    const storageName = fileName?.replace(/\.[^.]+$/, `.${ext}`) || `healthray_${docId}.${ext}`;
    const storagePath = `patients/${patientId}/healthray/${storageName}`;

    const uploadRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${storagePath}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
          "Content-Type": contentType,
          "x-upsert": "true",
        },
        body: buffer,
      },
    );
    if (!uploadRes.ok) {
      const errText = await uploadRes.text().catch(() => "");
      error(
        "downloadAndStore",
        `Supabase upload failed ${uploadRes.status} for doc ${docId}: ${errText.slice(0, 200)}`,
      );
      return null;
    }

    await pool.query(`UPDATE documents SET storage_path = $1, mime_type = $2 WHERE id = $3`, [
      storagePath,
      contentType,
      docId,
    ]);
    return storagePath;
  } catch (e) {
    error("downloadAndStore", `Failed for doc ${docId}: ${e.message}`);
    return null;
  }
}

// ── Ensure sync columns exist ───────────────────────────────────────────────
let columnsReady = false;

const SYNC_COLUMNS = [
  ["appointments", "healthray_id"],
  ["appointments", "healthray_clinical_notes"],
  ["appointments", "healthray_diagnoses"],
  ["appointments", "healthray_medications"],
  ["appointments", "healthray_previous_medications"],
  ["appointments", "healthray_labs"],
  ["appointments", "healthray_advice"],
  ["appointments", "healthray_investigations"],
  ["appointments", "healthray_follow_up"],
  ["appointments", "bill_paid"],
  ["appointments", "bill_created"],
  ["appointments", "healthray_patient_id"],
  ["doctors", "healthray_id"],
  ["vitals", "appointment_id"],
  ["vitals", "waist"],
  ["vitals", "body_fat"],
  ["vitals", "muscle_mass"],
  ["vitals", "pulse"],
  ["vitals", "bp_standing_sys"],
  ["vitals", "bp_standing_dia"],
  ["vitals", "source"],
  ["medications", "parent_medication_id"],
  ["medications", "support_condition"],
];
const SYNC_INDEXES = [
  "idx_appt_healthray",
  "idx_doc_healthray",
  "idx_medications_parent",
  "idx_appt_patient_day_slot_doc_status",
];

async function syncSchemaPresent() {
  const { rows } = await pool.query(
    `SELECT
       (SELECT count(*)::int FROM information_schema.columns c
         JOIN unnest($1::text[], $2::text[]) AS want(t, col)
           ON c.table_schema = 'public' AND c.table_name = want.t AND c.column_name = want.col)
         AS columns,
       (SELECT count(*)::int FROM pg_indexes
         WHERE schemaname = 'public' AND indexname = ANY($3::text[])) AS indexes`,
    [SYNC_COLUMNS.map(([t]) => t), SYNC_COLUMNS.map(([, c]) => c), SYNC_INDEXES],
  );
  return rows[0].columns === SYNC_COLUMNS.length && rows[0].indexes === SYNC_INDEXES.length;
}

export async function ensureSyncColumns() {
  if (columnsReady) return;
  if (await syncSchemaPresent()) {
    columnsReady = true;
    return;
  }
  await pool.query(`
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_id TEXT;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_clinical_notes TEXT;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_diagnoses JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_medications JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_previous_medications JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_labs JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_advice TEXT;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_investigations JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_follow_up JSONB;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS bill_paid TEXT;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS bill_created BOOLEAN;
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS healthray_patient_id TEXT;
    ALTER TABLE doctors
      ADD COLUMN IF NOT EXISTS healthray_id INTEGER;
    ALTER TABLE vitals
      ADD COLUMN IF NOT EXISTS appointment_id INTEGER;
    ALTER TABLE vitals
      ADD COLUMN IF NOT EXISTS waist REAL;
    ALTER TABLE vitals
      ADD COLUMN IF NOT EXISTS body_fat REAL;
    ALTER TABLE vitals
      ADD COLUMN IF NOT EXISTS muscle_mass REAL;
    ALTER TABLE vitals
      ADD COLUMN IF NOT EXISTS pulse REAL;
    ALTER TABLE vitals
      ADD COLUMN IF NOT EXISTS bp_standing_sys REAL;
    ALTER TABLE vitals
      ADD COLUMN IF NOT EXISTS bp_standing_dia REAL;
    ALTER TABLE vitals
      ADD COLUMN IF NOT EXISTS source TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_appt_healthray
      ON appointments(healthray_id) WHERE healthray_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_healthray
      ON doctors(healthray_id) WHERE healthray_id IS NOT NULL;
    ALTER TABLE medications
      ADD COLUMN IF NOT EXISTS parent_medication_id INTEGER REFERENCES medications(id) ON DELETE SET NULL;
    ALTER TABLE medications
      ADD COLUMN IF NOT EXISTS support_condition TEXT;
    CREATE INDEX IF NOT EXISTS idx_medications_parent
      ON medications(parent_medication_id);
  `);

  try {
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_appt_patient_day_slot_doc_status
        ON appointments(file_no, appointment_date, time_slot, doctor_name, status)
        WHERE file_no IS NOT NULL
          AND appointment_date IS NOT NULL
          AND time_slot IS NOT NULL
          AND doctor_name IS NOT NULL
          AND status IS NOT NULL;
    `);
  } catch (e) {
    console.warn(
      `[ensureSyncColumns] Skipping idx_appt_patient_day_slot_doc_status (existing duplicates block creation): ${e.message}`,
    );
  }

  columnsReady = true;
}

export async function findAppointmentWithNotes(fileNo, _phone, excludeHealthrayId) {
  if (!fileNo) return { rows: [] };
  return pool.query(
    `SELECT healthray_id FROM appointments
     WHERE ${HEALTHRAY_NOTES_SQL("appointments")} AND LENGTH(healthray_clinical_notes) > 20
       AND healthray_id != $2
       AND file_no = $1
     ORDER BY appointment_date DESC NULLS LAST LIMIT 1`,
    [fileNo, excludeHealthrayId],
  );
}

export async function getAppointmentEnrichmentCounts(appointmentId) {
  if (!appointmentId) return null;
  const { rows } = await pool.query(
    `SELECT
       jsonb_array_length(COALESCE(healthray_diagnoses, '[]'::jsonb))             AS dx,
       jsonb_array_length(COALESCE(healthray_medications, '[]'::jsonb))           AS meds,
       jsonb_array_length(COALESCE(healthray_previous_medications, '[]'::jsonb))  AS prev_meds
       FROM appointments
      WHERE id = $1`,
    [appointmentId],
  );
  return rows[0] || null;
}

export async function syncFollowUpDate(appointmentId, followUpDate) {
  if (!appointmentId || !followUpDate) return false;
  const { rowCount } = await pool.query(
    `UPDATE appointments
        SET biomarkers = jsonb_set(COALESCE(biomarkers, '{}'::jsonb), '{followup}', to_jsonb($2::text), true),
            updated_at = NOW()
      WHERE id = $1
        AND COALESCE(biomarkers->>'followup', '') <> $2`,
    [appointmentId, followUpDate],
  );
  return rowCount > 0;
}

export async function findAppointment(healthrayId, fileNo, apptDate) {
  // First try exact healthray_id match
  const { rows } = await pool.query(
    `SELECT id, patient_id, healthray_clinical_notes, compliance, source, healthray_investigations, healthray_follow_up,
            to_jsonb(appointments)->>'notes_read_status' AS notes_read_status,
            to_jsonb(appointments)->>'notes_read_at' AS notes_read_at
       FROM appointments WHERE healthray_id = $1`,
    [healthrayId],
  );
  if (rows[0]) return rows[0];

  // Then try matching a sheet-imported appointment by file_no + date
  if (fileNo && apptDate) {
    const { rows: sheetRows } = await pool.query(
      `SELECT id, patient_id, healthray_clinical_notes, compliance, source,
            to_jsonb(appointments)->>'notes_read_status' AS notes_read_status,
            to_jsonb(appointments)->>'notes_read_at' AS notes_read_at
       FROM appointments
       WHERE file_no = $1 AND appointment_date = $2 AND healthray_id IS NULL
       LIMIT 1`,
      [fileNo, apptDate],
    );
    if (sheetRows[0]) return sheetRows[0];
  }

  return null;
}

async function releaseFileNoFromOthers(fileNo, keepPatientId) {
  if (!fileNo) return;
  if (keepPatientId) {
    await pool.query(
      `UPDATE patients SET file_no = NULL, updated_at = NOW() WHERE file_no = $1 AND id <> $2`,
      [fileNo, keepPatientId],
    );
  } else {
    await pool.query(`UPDATE patients SET file_no = NULL, updated_at = NOW() WHERE file_no = $1`, [
      fileNo,
    ]);
  }
}

const normName = (s) =>
  (s || "")
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|dr|master|baby|smt|shri|km|kumari)\b\.?/g, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const joinedName = (s) => normName(s).replace(/ /g, "");

export const isSameNamedPerson = (existing, incomingName, incomingSex) =>
  !(existing.sex && incomingSex && existing.sex !== incomingSex) &&
  !!joinedName(existing.name) &&
  joinedName(existing.name) === joinedName(incomingName);

function personLooksSame(existing, incomingName, incomingSex) {
  if (existing.sex && incomingSex && existing.sex !== incomingSex) return false;
  const a = normName(existing.name);
  const b = normName(incomingName);
  if (!a || !b) return true; // can't compare names — rely on the sex gate above
  if (a === b || joinedName(a) === joinedName(b)) return true;
  const ta = a.split(" ");
  const tb = b.split(" ");
  if (ta[0] === tb[0]) return true; // same given name
  const setB = new Set(tb);
  return ta.some((t) => setB.has(t)); // share at least one name token
}

export function sharesGivenName(existing, incomingName, incomingSex) {
  if (isSameNamedPerson(existing, incomingName, incomingSex)) return true;
  if (existing.sex && incomingSex && existing.sex !== incomingSex) return false;
  const [existingGiven] = normName(existing.name).split(" ");
  const [incomingGiven] = normName(incomingName).split(" ");
  return existingGiven.length > 1 && existingGiven === incomingGiven;
}

async function matchIdentitylessByPhone(phone, name, sex) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  const local10 = digits.slice(-10);

  const { rows } = await pool.query(
    `SELECT id, name, sex FROM patients
      WHERE health_id IS NULL
        AND (file_no IS NULL OR file_no ~ '^GNI-[0-9]+$')
        AND right(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1
      ORDER BY id`,
    [local10],
  );
  const alike = rows.filter((row) =>
    sharesGivenName({ name: row.name, sex: row.sex === "Other" ? null : row.sex }, name, sex),
  );
  if (alike.length === 1) return alike[0].id;
  const sameName = alike.filter((row) => joinedName(row.name) === joinedName(name));
  return sameName.length === 1 ? sameName[0].id : null;
}

const GNI_FILE_NO = "^GNI-[0-9]+$";

export async function carryUhidToBookings(patientId, db = pool) {
  const { rows } = await db.query(
    `WITH moved AS (
       UPDATE appointments a
          SET file_no = p.file_no, updated_at = NOW()
         FROM patients p, appointments old
        WHERE p.id = $1 AND a.patient_id = p.id AND old.id = a.id
          AND a.file_no ~ $2
          AND p.file_no IS NOT NULL AND p.file_no !~ $2
       RETURNING a.id, old.file_no AS old_no, a.file_no AS new_no
     ), logged AS (
       INSERT INTO appointment_change_log
         (appointment_id, field, field_label, old_value, new_value, changed_by)
       SELECT id, 'file_no', 'UHID', old_no, new_no, 'HealthRay sync' FROM moved
     )
     SELECT id, old_no, new_no FROM moved`,
    [patientId, GNI_FILE_NO],
  );
  if (rows.length) {
    log(
      "DB",
      `patient ${patientId}: ${rows.length} booking(s) moved from ${rows[0].old_no} to ${rows[0].new_no}`,
    );
  }
  return rows.length;
}

export async function findUnlinkedBooking(patientId, apptDate) {
  if (!patientId || !apptDate) return null;
  const { rows } = await pool.query(
    `SELECT id FROM appointments
      WHERE patient_id = $1 AND appointment_date = $2 AND healthray_id IS NULL
        AND COALESCE(status, '') NOT IN ('cancelled', 'no_show')
      ORDER BY id LIMIT 1`,
    [patientId, apptDate],
  );
  return rows[0]?.id || null;
}

export async function upsertPatient({
  name,
  phone,
  fileNo,
  age,
  sex,
  address,
  dob,
  email,
  bloodGroup,
  abhaId,
  healthId,
}) {
  if (!healthId) {
    log(
      "DB",
      `upsertPatient: no health_id for file_no=${fileNo || "?"} (${name}) — file_no match only`,
    );
  }

  if (healthId) {
    const byHealth = await pool.query(`SELECT id FROM patients WHERE health_id = $1 LIMIT 1`, [
      healthId,
    ]);
    if (byHealth.rows[0]) {
      const id = byHealth.rows[0].id;
      if (fileNo) await releaseFileNoFromOthers(fileNo, id);
      await pool.query(
        `UPDATE patients SET
           name = COALESCE($2, name),
           phone = COALESCE($3, phone),
           file_no = COALESCE($4, file_no),
           age = COALESCE($5, age),
           sex = COALESCE($6, sex),
           address = COALESCE($7, address),
           dob = COALESCE($8::date, dob),
           email = COALESCE($9, email),
           blood_group = COALESCE($10, blood_group),
           abha_id = COALESCE($11, abha_id),
           updated_at = NOW()
         WHERE id = $1`,
        [id, name, phone, fileNo, age, sex, address, dob, email, bloodGroup, abhaId],
      );
      if (fileNo) await carryUhidToBookings(id);
      return id;
    }
  }
  if (fileNo) {
    const byFile = await pool.query(
      `SELECT id, health_id, name, sex FROM patients WHERE file_no = $1 ORDER BY id LIMIT 1`,
      [fileNo],
    );
    const row = byFile.rows[0];
    if (row) {
      const definiteSame = healthId != null && row.health_id === healthId;
      const adoptLegacy =
        row.health_id == null && (healthId == null || personLooksSame(row, name, sex));
      const noIncomingId = healthId == null && row.health_id != null; // can't tell — keep existing
      if (definiteSame || adoptLegacy || noIncomingId) {
        await pool.query(
          `UPDATE patients SET
             health_id = COALESCE(health_id, $2),
             name = COALESCE($3, name),
             phone = COALESCE(phone, $4),
             age = COALESCE(age, $5),
             sex = COALESCE(sex, $6),
             address = COALESCE(address, $7),
             dob = COALESCE(dob, $8::date),
             email = COALESCE(email, $9),
             blood_group = COALESCE(blood_group, $10),
             abha_id = COALESCE(abha_id, $11),
             updated_at = NOW()
           WHERE id = $1`,
          [row.id, healthId, name, phone, age, sex, address, dob, email, bloodGroup, abhaId],
        );
        await carryUhidToBookings(row.id);
        return row.id;
      }
      // Reassignment: this UHID now belongs to a different person.
      log(
        "DB",
        `file_no ${fileNo} reassigned: "${row.name}" → "${name}" — creating a separate patient`,
      );
    }
    // Free the UHID from its previous owner before the new person claims it.
    await releaseFileNoFromOthers(fileNo, null);
  }

  const identitylessId = await matchIdentitylessByPhone(phone, name, sex);
  if (identitylessId) {
    if (fileNo) await releaseFileNoFromOthers(fileNo, identitylessId);
    await pool.query(
      `UPDATE patients SET
         health_id = COALESCE(health_id, $2),
         file_no = CASE WHEN file_no IS NULL OR file_no ~ '^GNI-[0-9]+$'
                        THEN COALESCE($3, file_no) ELSE file_no END,
         name = COALESCE($4, name),
         phone = COALESCE(phone, $5),
         age = COALESCE($6, age),
         sex = COALESCE(NULLIF(sex, 'Other'), $7),
         address = COALESCE(address, $8),
         dob = COALESCE(dob, $9::date),
         email = COALESCE(email, $10),
         blood_group = COALESCE(blood_group, $11),
         abha_id = COALESCE(abha_id, $12),
         updated_at = NOW()
       WHERE id = $1`,
      [
        identitylessId,
        healthId,
        fileNo,
        name,
        phone,
        age,
        sex,
        address,
        dob,
        email,
        bloodGroup,
        abhaId,
      ],
    );
    log(
      "DB",
      `adopted identity-less patient ${identitylessId} for file_no=${fileNo || "?"} (${name}) — phone match`,
    );
    if (fileNo) await carryUhidToBookings(identitylessId);
    return identitylessId;
  }

  // 3) New person → insert.
  try {
    const res = await pool.query(
      `INSERT INTO patients (name, phone, file_no, age, sex, address, dob, email, blood_group, abha_id, health_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10, $11)
       RETURNING id`,
      [name, phone, fileNo, age, sex, address, dob, email, bloodGroup, abhaId, healthId],
    );
    return res.rows[0].id;
  } catch (e) {
    if (e.code === "23505") {
      // Lost a race, or a unique field already exists. Prefer person, then UHID.
      if (healthId) {
        const r = await pool.query(`SELECT id FROM patients WHERE health_id = $1 LIMIT 1`, [
          healthId,
        ]);
        if (r.rows[0]) return r.rows[0].id;
      }
      if (fileNo) {
        const r = await pool.query(`SELECT id FROM patients WHERE file_no = $1 LIMIT 1`, [fileNo]);
        if (r.rows[0]) return r.rows[0].id;
      }
      const res2 = await pool
        .query(
          `INSERT INTO patients (name, phone, file_no, age, sex, address, dob, email, blood_group, health_id)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9, $10)
           RETURNING id`,
          [name, phone, fileNo, age, sex, address, dob, email, bloodGroup, healthId],
        )
        .catch(() => null);
      return res2?.rows[0]?.id || null;
    }
    throw e;
  }
}
export async function syncDoctors(rayDoctors) {
  const mapping = new Map();

  const { rows: localRows } = await pool.query(
    `SELECT id, name, short_name, phone, healthray_id FROM doctors`,
  );

  const stripName = (s) =>
    (s || "")
      .replace(/^Dr\.?\s*/i, "")
      .trim()
      .toLowerCase();

  const byHrid = new Map();
  const byPhone = new Map();
  const normalizedLocals = localRows.map((r) => {
    const n1 = stripName(r.name);
    const n2 = (r.short_name || "").trim().toLowerCase();
    if (r.healthray_id != null) byHrid.set(String(r.healthray_id), r);
    if (r.phone) byPhone.set(String(r.phone), r);
    return { row: r, n1, n2 };
  });

  for (const rd of rayDoctors) {
    if (rd.is_deactivated) continue;

    const hrid = rd.id;
    const rayName = rd.doctor_name;
    const specialty = rd.specialty_name || null;
    const phone = rd.mobile_no || null;

    let local = byHrid.get(String(hrid)) || null;
    if (!local && phone) local = byPhone.get(String(phone)) || null;
    if (!local) {
      const needle = stripName(rayName);
      if (needle) {
        const hit = normalizedLocals.find(
          (x) => (x.n1 && x.n1.includes(needle)) || (x.n2 && x.n2.includes(needle)),
        );
        if (hit) local = hit.row;
      }
    }

    if (local) {
      await pool.query(
        `UPDATE doctors SET healthray_id = $2, specialty = COALESCE(specialty, $3) WHERE id = $1`,
        [local.id, hrid, specialty],
      );
      mapping.set(hrid, local.name);
    } else {
      const res = await pool.query(
        `INSERT INTO doctors (name, specialty, phone, role, healthray_id, is_active)
         VALUES ($1, $2, $3, 'consultant', $4, true)
         ON CONFLICT DO NOTHING
         RETURNING id, name`,
        [rayName, specialty, phone, hrid],
      );
      if (res.rows[0]) {
        mapping.set(hrid, res.rows[0].name);
        log("DB", `New doctor created: ${rayName}`);
      } else {
        mapping.set(hrid, rayName);
      }
    }
  }

  return mapping;
}

async function realignVisitToAppointment(appointmentId) {
  if (!appointmentId) return;

  const { rowCount } = await pool.query(
    `UPDATE giniflow_visits v
        SET patient_id = a.patient_id, updated_at = NOW()
       FROM appointments a
      WHERE a.id = $1
        AND v.appointment_id = a.id
        AND v.visit_date = a.appointment_date
        AND a.patient_id IS NOT NULL
        AND v.patient_id IS DISTINCT FROM a.patient_id
        AND NOT EXISTS (
          SELECT 1 FROM giniflow_visits w
           WHERE w.patient_id = a.patient_id AND w.visit_date = a.appointment_date
        )`,
    [appointmentId],
  );
  if (rowCount) {
    log("DB", `realigned ${rowCount} giniflow visit(s) to appointment ${appointmentId}`);
    return;
  }

  const { rows } = await pool.query(
    `SELECT v.id FROM giniflow_visits v
       JOIN appointments a ON a.id = v.appointment_id AND v.visit_date = a.appointment_date
      WHERE a.id = $1 AND v.patient_id IS DISTINCT FROM a.patient_id`,
    [appointmentId],
  );
  if (rows.length) {
    log(
      "DB",
      `appointment ${appointmentId} left visit ${rows[0].id} behind — target patient already holds a visit that day, needs merge`,
    );
  }
}

// ── Insert or update appointment ────────────────────────────────────────────
const HEALTHRAY_ID_UNIQUE = "appointments_healthray_id_key";

export async function upsertAppointment(existingId, data) {
  const {
    patientId,
    name,
    fileNo,
    phone,
    localDoctorName,
    apptDate,
    timeSlot,
    visitType,
    status,
    isWalkin,
    age,
    sex,
    notes,
    healthrayId,
    opdVitals,
    biomarkers,
    compliance,
    clinicalRaw,
    healthrayDiagnoses,
    healthrayMedications,
    healthrayLabs,
    healthrayAdvice,
    healthrayInvestigations,
    healthrayFollowUp,
    healthrayPreviousMedications,
    healthrayFollowUpWith,
    familyMemberId,
  } = data;

  if (existingId) {
    const { rows } = await pool.query(
      `UPDATE appointments SET
        patient_id = COALESCE($11, patient_id),
        patient_name = COALESCE($12, patient_name),
        phone = COALESCE($13, phone),
        doctor_name = CASE WHEN doctor_set_manually_at IS NOT NULL THEN doctor_name
                           ELSE COALESCE($14, doctor_name) END,
        time_slot = COALESCE($15, time_slot),
        visit_type = COALESCE($16, visit_type),
        is_walkin = COALESCE($17, is_walkin),
        age = COALESCE($18, age),
        sex = COALESCE($19, sex),
        notes = COALESCE($20, notes),
        healthray_id = COALESCE($21, healthray_id),
        source = COALESCE(source, 'healthray'),
        opd_vitals = $2::jsonb, biomarkers = $3::jsonb, compliance = $10::jsonb,
        healthray_clinical_notes = CASE
          WHEN $4::text IS NULL AND ${SCRIBE_NOTES_SQL("appointments")}
            THEN appointments.healthray_clinical_notes
          ELSE $4::text END,
        healthray_diagnoses = $5::jsonb,
        healthray_medications = $6::jsonb, healthray_labs = $7::jsonb,
        healthray_advice = $8, status = COALESCE(status, NULLIF($9, 'no_show')),
        healthray_investigations = $22::jsonb,
        healthray_follow_up = COALESCE($23::jsonb, healthray_follow_up),
        healthray_previous_medications = $24::jsonb,
        follow_up_with = COALESCE($25, follow_up_with),
        family_member_id = COALESCE($26, family_member_id),
        file_no = COALESCE($27, file_no),
        updated_at = NOW()
       FROM (SELECT id AS prior_id, doctor_name AS prior_doctor
               FROM appointments WHERE id = $1 FOR UPDATE) prior
       WHERE appointments.id = prior.prior_id
       RETURNING appointments.id, appointments.patient_id, prior.prior_doctor`,
      [
        existingId,
        JSON.stringify(opdVitals),
        JSON.stringify(biomarkers),
        clinicalRaw,
        JSON.stringify(healthrayDiagnoses),
        JSON.stringify(healthrayMedications),
        JSON.stringify(healthrayLabs),
        healthrayAdvice,
        status,
        JSON.stringify(compliance),
        patientId,
        name,
        phone,
        localDoctorName,
        timeSlot,
        visitType,
        isWalkin,
        age,
        sex,
        notes,
        healthrayId,
        JSON.stringify(healthrayInvestigations || []),
        healthrayFollowUp ? JSON.stringify(healthrayFollowUp) : null,
        JSON.stringify(healthrayPreviousMedications || []),
        healthrayFollowUpWith || null,
        familyMemberId || null,
        fileNo || null,
      ],
    );
    if (status) await applySyncedStatus(rows[0].id, status);
    await realignVisitToAppointment(rows[0].id);
    await followRebookingToLabOnly(pool, {
      appointmentId: rows[0].id,
      previousDoctor: rows[0].prior_doctor,
    });
    return rows[0].id;
  }

  const inserted = await pool
    .query(
      `INSERT INTO appointments
       (patient_id, patient_name, file_no, phone, doctor_name,
        appointment_date, time_slot, visit_type, status, is_walkin,
        age, sex, notes, healthray_id, opd_vitals, biomarkers, compliance,
        healthray_clinical_notes, healthray_diagnoses, healthray_medications,
        healthray_labs, healthray_advice, healthray_investigations, healthray_follow_up,
        healthray_previous_medications, follow_up_with, family_member_id,
        -- The scheme the patient holds, SNAPSHOTTED here rather than joined at
        -- read time (33-PATIENT-SCHEME-PLAN.md §2). HealthRay and the Sheets
        -- sync insert appointments without passing a booking route, so without
        -- this a tagged patient's synced booking would arrive untagged and the
        -- daily cap — counted off these rows — would undercount.
        patient_category)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18,$19::jsonb,$20::jsonb,$21::jsonb,$22,$23::jsonb,$24::jsonb,$25::jsonb,$26,$27,
             (SELECT scheme_code FROM patients WHERE id = $1))
     RETURNING id`,
      [
        patientId,
        name,
        fileNo,
        phone,
        localDoctorName,
        apptDate,
        timeSlot,
        visitType,
        status,
        isWalkin,
        age,
        sex,
        notes,
        healthrayId,
        JSON.stringify(opdVitals),
        JSON.stringify(biomarkers),
        JSON.stringify(compliance),
        clinicalRaw,
        JSON.stringify(healthrayDiagnoses),
        JSON.stringify(healthrayMedications),
        JSON.stringify(healthrayLabs),
        healthrayAdvice,
        JSON.stringify(healthrayInvestigations || []),
        healthrayFollowUp ? JSON.stringify(healthrayFollowUp) : null,
        JSON.stringify(healthrayPreviousMedications || []),
        healthrayFollowUpWith || null,
        familyMemberId || null,
      ],
    )
    .catch((e) => {
      if (e.code === "23505" && e.constraint === HEALTHRAY_ID_UNIQUE) return null;
      throw e;
    });
  if (!inserted) {
    const { rows: taken } = await pool.query(
      `SELECT id FROM appointments WHERE healthray_id = $1`,
      [healthrayId],
    );
    return upsertAppointment(taken[0].id, data);
  }
  noteSyncedWhileBlocked(patientId, "healthray_sync");
  return inserted.rows[0].id;
}

const SOURCE_PRIORITY = {
  opd: 1,
  report_extract: 2,
  lab_healthray: 3,
  vitals_sheet: 4,
  prescription_parsed: 5,
  healthray: 6,
};

function normalizeCanonicalName(name) {
  return normalizeTestName(name);
}

const NON_LAB_CANONICALS = new Set(
  [
    "BP",
    "Blood Pressure",
    "Systolic BP",
    "Diastolic BP",
    "Height",
    "Weight",
    "BMI",
    "W.C",
    "WC",
    "Waist",
    "BF",
    "Body Fat",
    "PULSE",
    "Pulse",
    "SpO2",
    "age",
    "AGE",
    "Age",
  ].map((s) => s.toLowerCase()),
);
const COPIED_BLOCK_MIN = 2;

async function carriedForwardLabs(patientId, todayLabs) {
  if (!todayLabs.length) return new Set();
  const { rows } = await pool.query(
    `WITH x AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(canonical_name text, test_date date, val numeric)
     ),
     matched AS (
       SELECT DISTINCT x.canonical_name, x.test_date, r.test_date AS source_date
         FROM x JOIN lab_results r
           ON r.patient_id = $1 AND r.canonical_name = x.canonical_name
          AND r.test_date < x.test_date AND r.result = x.val
     ),
     copied_from AS (
       SELECT source_date FROM matched GROUP BY source_date
       HAVING count(DISTINCT canonical_name) >= $3
     )
     SELECT DISTINCT m.canonical_name, m.test_date::text AS test_date
       FROM matched m JOIN copied_from c ON c.source_date = m.source_date`,
    [
      patientId,
      JSON.stringify(
        todayLabs.map((entry) => ({
          canonical_name: entry.canonicalName,
          test_date: entry.labDate,
          val: entry.val,
        })),
      ),
      COPIED_BLOCK_MIN,
    ],
  );
  return new Set(rows.map((row) => `${row.canonical_name}|${row.test_date}`));
}

export async function syncLabResults(patientId, apptId, apptDate, labs, rawText = null) {
  if (!patientId || labs.length === 0) return;

  const allowedDates = rawText ? collectNoteDates(rawText) : null;

  await pool.query(`DELETE FROM lab_results WHERE appointment_id = $1 AND source = 'healthray'`, [
    apptId,
  ]);
  const seen = new Map();
  const dedupedLabs = [];
  for (const lab of labs) {
    const v = parseFloat(lab.value);
    if (isNaN(v)) continue;
    const cn = normalizeCanonicalName(lab.test);
    const key = `${cn}|${v}`;
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, { lab, index: dedupedLabs.length });
      dedupedLabs.push(lab);
    } else if (!prev.lab.date && lab.date) {
      // Replace fallback-date entry with specific-date entry
      dedupedLabs[prev.index] = lab;
      seen.set(key, { lab, index: prev.index });
    }
    // If prev already has a specific date, keep it (skip current)
  }

  const bySlot = new Map();
  for (const lab of dedupedLabs) {
    const val = parseFloat(lab.value);
    if (isNaN(val)) continue;
    const canonicalName = normalizeCanonicalName(lab.test);
    if (NON_LAB_CANONICALS.has(String(canonicalName).toLowerCase())) {
      log(
        "syncLabResults",
        `Patient ${patientId} appt ${apptId}: dropping "${lab.test}" — vital/demographic, not a lab result`,
      );
      continue;
    }
    // the real recent value.
    if (!lab.date) continue;
    const labDate = parseLabDate(lab.date, apptDate);
    if (!labDate) continue;
    const saysToday = /\btoday\b/i.test(String(lab.date)) && labDate === apptDate;
    if (allowedDates && !allowedDates.has(labDate) && !saysToday) {
      error(
        "syncLabResults",
        `Patient ${patientId} appt ${apptId}: dropping ${canonicalName}=${val} — date ${labDate} ` +
          `does not appear in the note (extractor fabricated it)`,
      );
      continue;
    }

    const slot = `${canonicalName}|${labDate}`;
    const prev = bySlot.get(slot);
    if (prev && prev.val !== val) {
      log(
        "syncLabResults",
        `Patient ${patientId} appt ${apptId}: two values for ${canonicalName} on ${labDate} ` +
          `(${prev.val} then ${val}) — keeping ${val} (later block in the note wins)`,
      );
    }
    bySlot.set(slot, { lab, val, canonicalName, labDate, saysToday });
  }

  const carriedForward = await carriedForwardLabs(
    patientId,
    [...bySlot.values()].filter((entry) => entry.saysToday),
  );

  for (const { lab, val, canonicalName, labDate } of bySlot.values()) {
    if (carriedForward.has(`${canonicalName}|${labDate}`)) {
      log(
        "syncLabResults",
        `Patient ${patientId} appt ${apptId}: dropping ${canonicalName}=${val} on ${labDate} — ` +
          `the same value is already on file from an earlier date (note carried forward)`,
      );
      continue;
    }
    const existing = await pool.query(
      `SELECT id, source, result FROM lab_results
       WHERE patient_id = $1 AND canonical_name = $2 AND test_date IS NOT DISTINCT FROM $3::date
       LIMIT 1`,
      [patientId, canonicalName, labDate],
    );
    const row = existing.rows[0];
    if (row) {
      if (row.source !== "healthray") continue;
      if (Number(row.result) === val) continue;
      await pool
        .query(`UPDATE lab_results SET test_name = $1, result = $2, unit = $3 WHERE id = $4`, [
          lab.test,
          val,
          lab.unit || null,
          row.id,
        ])
        .then(() =>
          log(
            "syncLabResults",
            `Patient ${patientId}: corrected ${canonicalName} on ${labDate} ${row.result} → ${val} (row ${row.id})`,
          ),
        )
        .catch((e) =>
          error(
            "syncLabResults",
            `UPDATE failed for patient=${patientId} appt=${apptId} row=${row.id} canonical="${canonicalName}": ${e.message}`,
          ),
        );
      continue;
    }

    await pool
      .query(
        `INSERT INTO lab_results
         (patient_id, appointment_id, test_date, test_name, canonical_name, result, unit, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'healthray')`,
        [patientId, apptId, labDate, lab.test, canonicalName, val, lab.unit || null],
      )
      .catch((e) =>
        error(
          "syncLabResults",
          `INSERT failed for patient=${patientId} appt=${apptId} test="${lab.test}" canonical="${canonicalName}": ${e.message}`,
        ),
      );
  }
}

export function normalizeDiagnosisId(name) {
  const fullLower = name.toLowerCase().trim();
  if (!/[a-z]/.test(fullLower)) return null;

  if (/\bmng\b|multinodular goiter/.test(fullLower) && /retrosternal|retristernal/.test(fullLower))
    return "mng_with_retrosternal_extension";

  const n = fullLower
    .replace(/\([^)]*\)/g, "")
    .trim()
    .replace(/\s+/g, " ");

  // Type 2 Diabetes — catches T2DM, DM2, Type 2 DM, Type II DM, T2 DM, etc.
  if (/type\s*2|type\s*ii|t2\b|dm\s*2|dm2/.test(n) && /diabet|dm\b/.test(n))
    return "type_2_diabetes_mellitus";
  if (/^t2dm$/.test(n.replace(/\s/g, ""))) return "type_2_diabetes_mellitus";

  // Type 1 Diabetes
  if (/type\s*1|type\s*i\b|t1\b|dm\s*1|dm1/.test(n) && /diabet|dm\b/.test(n))
    return "type_1_diabetes_mellitus";

  // Hypertension
  if (/^(htn|hypertension|essential hypertension|high blood pressure|high bp)$/.test(n))
    return "hypertension";

  // Thyroid conditions — order matters: specific before generic
  if (/graves.*disease|graves.*hyperthyroid/.test(n)) return "graves_disease";
  if (/graves.*dermopathy|\bdermopathy\b/.test(n)) return "graves_dermopathy";
  if (/graves/.test(n)) return "graves_disease";
  if (/hypothyroid|hypothyrod/.test(n)) return "hypothyroidism"; // catches "hypothyrodism" typo
  if (/hyperthyroid/.test(n)) return "hyperthyroidism";
  if (/hashimoto/.test(n)) return "hashimoto_thyroiditis";

  // Neuropathy — diabetic context and plain both map to same
  if (/neuropathy/.test(n)) return "diabetic_neuropathy";

  // Nephropathy
  if (/nephropathy/.test(n)) return "diabetic_nephropathy";
  if (/chronic kidney disease|ckd/.test(n)) {
    const stage = n.match(/stage\s*(\d)/);
    return stage ? `ckd_stage_${stage[1]}` : "chronic_kidney_disease";
  }

  // Heart & vascular conditions
  if (/heart failure.*preserved|hfpef|hfp\b/.test(n)) return "heart_failure_preserved_ef";
  if (/heart failure/.test(n)) return "heart_failure";
  if (/coronary artery disease|\bcad\b/.test(n)) return "coronary_artery_disease";
  if (/atrial fibrillation|af\b|afib/.test(n)) return "atrial_fibrillation";
  if (/myocardial infarction|\bmi\b.*heart|heart.*\bmi\b/.test(n)) return "myocardial_infarction";
  if (/cerebrovascular accident|cva\b|stroke/.test(n)) return "cerebrovascular_accident";
  if (/peripheral vascular disease|pvd\b/.test(n)) return "peripheral_vascular_disease";

  // Sleep & respiratory
  if (/obstructive sleep apnea|osas\b|osa\b/.test(n)) return "obstructive_sleep_apnea";

  // Thyroid eye disease
  if (/thyroid.*(orbitopathy|ophthalmopathy|eye disease)|tao\b|ted\b/.test(n))
    return "thyroid_associated_orbitopathy";

  // Retinopathy — "mild DR" / "mild diabetic retinopathy" severity qualifiers → canonical
  if (/\bmild\s+dr\b|mild.*diabet.*retin|diabet.*retin.*mild/.test(n))
    return "diabetic_retinopathy";
  if (/retinopathy/.test(n)) return "diabetic_retinopathy";

  // Dyslipidemia
  if (/dyslipidemia|hyperlipidemia|hypercholesterol/.test(n)) return "dyslipidemia";

  // Obesity / adiposity
  if (/^obesity$/.test(n)) return "obesity";
  if (/dual adiposity/.test(n)) return "dual_adiposity";
  if (/central adiposity|visceral adiposity/.test(n)) return "central_adiposity";
  if (/adiposity/.test(n)) return "dual_adiposity";

  // MASLD / fatty liver — also matches M.A.S.L.D with dots, asld/nafld/mafld variants
  if (
    /^m\.?a\.?s\.?l\.?d$|^asld$|masld|mafld|nafld|non.alcoholic fatty liver|metabolic.*steatotic liver|metabolic.*fatty liver/.test(
      n,
    )
  )
    return "masld";

  // Prediabetes
  if (/pre.?diabet|impaired fasting|impaired glucose/.test(n)) return "prediabetes";

  // Metabolic syndrome
  if (/metabolic syndrome/.test(n)) return "metabolic_syndrome";

  // Acanthosis nigricans — short "acanthosis" maps to full canonical
  if (/acanthosis/.test(n)) return "acanthosis_nigricans";

  // Hyposomatotropism — catches typo "hyposomatotropisim"
  if (/hyposomatotropi/.test(n)) return "hyposomatotropism";

  // Hypertriglyceridemia (catches misspellings like hypertriglycerdemia)
  if (/hypertriglycer/.test(n)) return "hypertriglyceridemia";

  // PCOS
  if (/polycystic ovary|pcos|pcod/.test(n)) return "pcos";

  // Depression / anxiety
  if (/^depression$/.test(n)) return "depression";
  if (/^anxiety$/.test(n)) return "anxiety";

  // Pancreatitis
  if (/pancreatitis/.test(n)) return "pancreatitis";
  if (/pancreatic exocrine insufficiency|pei\b/.test(n)) return "pancreatic_exocrine_insufficiency";

  // AIDP / GBS
  if (/aidp|guillain.barr/.test(n)) return "aidp";

  // Carpal tunnel syndrome (with or without laterality — lt/rt/bilateral)
  if (/carpal tunnel/.test(n)) return "carpal_tunnel_syndrome";

  // Osteoporosis
  if (/osteoporosis/.test(n)) {
    if (/post.?menopausal/.test(n)) return "post_menopausal_osteoporosis";
    return "osteoporosis";
  }

  // Thalassemia (catches double-L typo "thallasemia")
  if (/thal+asemia|thalassemia/.test(n)) {
    if (/minor/.test(n)) return "thalassemia_minor";
    if (/major/.test(n)) return "thalassemia_major";
    return "thalassemia";
  }

  // Tendinitis — catches achillis/achilles spelling variants
  if (/achil+[ei]s?\s+tendin/.test(n)) return "achilles_tendinitis";

  // Surgical/procedural qualifiers — collapse to base diagnosis
  if (/\bca\s*colon\b|\bcolorectal\s*(ca|cancer)\b|\bcolon\s*ca\b/.test(n)) return "ca_colon";
  if (/\bgsd\b/.test(n)) return "gsd";
  if (/\btkr\b|\btotal\s+knee\s+replacement/.test(n)) return "tkr_b_l";

  // Non-medical descriptors — return null to signal "skip this"
  if (/^non.obese$|^non.smoker$|^non.alcoholic$/.test(n)) return null;
  if (/^allergic to\b/.test(n)) return null; // allergy note, not a diagnosis
  if (/^intensive.*program$|^.*management program$/.test(n)) return null; // program labels, not diagnoses

  // Default: slugify (using stripped name without parentheticals)
  return n
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 100);
}

export function isAbsentFinding(dx) {
  // Explicit status field set by AI
  if (dx.status === "Absent") return true;
  // Explicit present — never treat as absent
  if (dx.status === "Present") return false;
  const name = (dx.name || "").toLowerCase().trim();
  const details = (dx.details || "").toLowerCase().trim();
  // Name ends with "-" (e.g. "CAD-", "CVA-")
  if (name.endsWith("-")) return true;
  // Details explicitly say absent/negative/no
  if (/\babsent\b|\bnegative\b|\bnot present\b|\bno history\b|\bruled out\b/.test(details))
    return true;
  // Details contain "(-)" marker
  if (details.includes("(-)")) return true;
  return false;
}

// Strip "+" suffix from diagnosis name (e.g. "NEUROPATHY+" → "NEUROPATHY")
export function stripPlusSuffix(name) {
  return (name || "").replace(/\s*\+\s*$/, "").trim();
}

const DIAGNOSIS_ID_RENAMES = {
  type_2_dm: "type_2_diabetes_mellitus",
  t2dm: "type_2_diabetes_mellitus",
  dm2: "type_2_diabetes_mellitus",
  asld: "masld",
  nafld: "masld",
  mafld: "masld",
  nephropathy: "diabetic_nephropathy",
  neuropathy: "diabetic_neuropathy",
  aidp_post_ivig_transfusion: "aidp",
  htn: "hypertension",
  essential_hypertension: "hypertension",
  cad: "coronary_artery_disease",
  mng_with_retristernal_extension: "mng_with_retrosternal_extension",
  sunclinical_hypothyrodism: "hypothyroidism",
  subclinical_hypothyrodism: "hypothyroidism",
  subclinical_hypothyroidism: "hypothyroidism",
  thallasemia_minor: "thalassemia_minor",
  thallasemia_major: "thalassemia_major",
  thallasemia: "thalassemia",
  hashimoto_s_thyroiditis: "hashimoto_thyroiditis",
  hashimotos_thyroiditis: "hashimoto_thyroiditis",
  mild_dr: "diabetic_retinopathy",
  m_a_s_l_d: "masld",
  achillis_tendinitis: "achilles_tendinitis",
  ca_colon_s_p_op_chemo: "ca_colon",
  gsd_s_p_op: "gsd",
  tkr_b_l_2024: "tkr_b_l",
  balanoprosthitis: "balanoposthitis",
  osas: "obstructive_sleep_apnea",
  seropositive_hashimoto_s_thyroiditis: "hashimoto_thyroiditis",
  seronegative_hashimoto_s_thyroiditis: "hashimoto_thyroiditis",
  type_2_pge: "pge_type_2",
  hypo: "hypothyroidism",
  // Acanthosis — short form deactivated in favour of full canonical
  acanthosis: "acanthosis_nigricans",
  // Hyposomatotropism typo
  hyposomatotropisim: "hyposomatotropism",
  hyposomatotropis: "hyposomatotropism",
};

export async function syncDiagnoses(patientId, healthrayId, diagnoses, options = {}) {
  const { sweepStale = false, apptDate = null } = options;
  if (!patientId || !diagnoses || diagnoses.length === 0) return;
  const olderVisit = await newerHealthrayVisitExists(patientId, healthrayId, apptDate);

  // Deactivate stale duplicate rows for known renamed IDs before upserting
  const oldIds = Object.keys(DIAGNOSIS_ID_RENAMES);
  if (oldIds.length && !olderVisit) {
    const placeholders = oldIds.map((_, i) => `$${i + 2}`).join(",");
    await pool
      .query(
        `UPDATE diagnoses SET is_active = false, updated_at = NOW()
         WHERE patient_id = $1 AND diagnosis_id IN (${placeholders})`,
        [patientId, ...oldIds],
      )
      .catch((e) =>
        error("syncDiagnoses", `dedup-rename UPDATE failed for patient=${patientId}: ${e.message}`),
      );
  }

  const keptIds = [];
  for (const dx of diagnoses) {
    if (!dx.name) continue;
    if (isAbsentFinding(dx)) continue;
    // Strip "+" suffix the AI may leave on condition names (e.g. "NEUROPATHY+" → "NEUROPATHY")
    const cleanName = stripPlusSuffix(dx.name);
    if (!cleanName) continue;
    if (!/[a-zA-Z]/.test(cleanName)) continue;
    const diagId = normalizeDiagnosisId(dx.id || cleanName);
    if (!diagId) continue; // null = non-medical descriptor, skip
    keptIds.push(diagId);

    await pool
      .query(
        `INSERT INTO diagnoses (patient_id, diagnosis_id, label, status, notes)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (patient_id, diagnosis_id) ${
           olderVisit
             ? "DO NOTHING"
             : `DO UPDATE SET
           label = EXCLUDED.label,
           status = COALESCE(EXCLUDED.status, diagnoses.status),
           notes = COALESCE(EXCLUDED.notes, diagnoses.notes),
           is_active = true,
           updated_at = NOW()`
         }`,
        [
          patientId,
          diagId,
          cleanName,
          dx.status || "Active",
          `healthray:${healthrayId}${dx.details ? " — " + dx.details : ""}`,
        ],
      )
      .catch((e) =>
        error(
          "syncDiagnoses",
          `UPSERT failed for patient=${patientId} diagnosis_id="${diagId}" label="${cleanName}": ${e.message}`,
        ),
      );
  }
  if (sweepStale && !olderVisit && keptIds.length > 0) {
    await pool
      .query(
        `UPDATE diagnoses
            SET is_active = false,
                notes = COALESCE(notes, '') ||
                        ' — superseded by healthray:' || $2::text,
                updated_at = NOW()
          WHERE patient_id = $1
            AND is_active = true
            AND notes LIKE 'healthray:%'
            AND diagnosis_id <> ALL($3::text[])`,
        [patientId, String(healthrayId), keptIds],
      )
      .catch((e) =>
        error("syncDiagnoses", `stale-sweep UPDATE failed for patient=${patientId}: ${e.message}`),
      );
  }
}

// ── Sync symptoms from HealthRay clinical notes ─────────────────────────────
export async function syncSymptoms(patientId, apptId, symptoms) {
  if (!patientId || !symptoms?.length) return;
  for (const sy of symptoms) {
    if (!sy.name) continue;
    const symptomId = sy.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .slice(0, 100);

    // Parse since_date — AI may return YYYY-MM-DD string or null
    let sinceDate = null;
    if (sy.since_date) {
      const d = new Date(sy.since_date);
      if (!isNaN(d.getTime())) sinceDate = sy.since_date.slice(0, 10);
    }

    // Normalize severity to allowed values
    const rawSev = (sy.severity || "").toLowerCase().trim();
    const severity = ["mild", "moderate", "severe"].includes(rawSev) ? rawSev : null;

    await pool
      .query(
        `INSERT INTO visit_symptoms
           (patient_id, symptom_id, label, appointment_id, since_date, severity, related_to)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (patient_id, symptom_id) DO UPDATE SET
           label       = EXCLUDED.label,
           appointment_id = EXCLUDED.appointment_id,
           since_date  = COALESCE(EXCLUDED.since_date, visit_symptoms.since_date),
           severity    = COALESCE(EXCLUDED.severity,   visit_symptoms.severity),
           related_to  = COALESCE(EXCLUDED.related_to, visit_symptoms.related_to),
           updated_at  = NOW()`,
        [patientId, symptomId, sy.name, apptId, sinceDate, severity, sy.related_to || null],
      )
      .catch((e) =>
        error(
          "syncSymptoms",
          `UPSERT failed for patient=${patientId} appt=${apptId} symptom_id="${symptomId}": ${e.message}`,
        ),
      );
  }
}

// ── Sync stopped/previous medications from HealthRay ──────────────────────────
export async function syncStoppedMedications(
  patientId,
  healthrayId,
  stoppedMeds,
  currentMeds = [],
) {
  if (!patientId || !stoppedMeds || stoppedMeds.length === 0) return;
  const consult = await healthrayConsult(pool, patientId, healthrayId);
  if (await scribeOwnsMedicines(patientId, healthrayId, null, consult)) return;
  const currentMatchKeys = new Set([
    ...currentMeds.map((m) => normalizeMedName(m.name || "")).filter(Boolean),
    ...(await heldByOtherDoctor(consult)),
  ]);

  for (const med of stoppedMeds) {
    if (!med.name) continue;

    // Skip if this med is still in the current prescription (frequency/dose change)
    if (currentMatchKeys.has(normalizeMedName(med.name))) continue;

    const reason = `healthray:${healthrayId}${med.reason ? " — " + med.reason : med.status || ""}`;
    const cleanMedName = stripFormPrefix(med.name).name || med.name;
    const matchKey = normalizeMedName(med.name);

    // Try to mark existing active med as stopped (by canonical name + dose)
    const updateRes = await pool
      .query(
        `UPDATE medications
         SET is_active = false,
             stopped_date = CURRENT_DATE,
             stop_reason = $2,
             updated_at = NOW()
         WHERE patient_id = $1
           AND UPPER(COALESCE(pharmacy_match, name)) = $3
           AND (($4::text IS NULL AND dose IS NULL) OR dose = $4)
           AND is_active = true`,
        [patientId, reason, matchKey, med.dose || null],
      )
      .catch((e) => {
        error(
          "syncStoppedMedications",
          `stop UPDATE failed for patient=${patientId} med="${med.name}" dose="${med.dose || ""}": ${e.message}`,
        );
        return { rowCount: 0 };
      });
    if (updateRes.rowCount === 0) {
      await pool
        .query(
          `INSERT INTO medications
             (patient_id, name, pharmacy_match, dose, frequency, is_active, stopped_date, stop_reason, notes)
           VALUES ($1, $2, $3, $4, $5, false, CURRENT_DATE, $6, $7)
           ON CONFLICT (patient_id, UPPER(COALESCE(pharmacy_match, name))) WHERE is_active = false
           DO NOTHING`,
          [
            patientId,
            cleanMedName,
            matchKey,
            med.dose || null,
            med.frequency || null,
            reason,
            `Previous dose (stopped)`,
          ],
        )
        .catch((e) =>
          error(
            "syncStoppedMedications",
            `historical INSERT failed for patient=${patientId} med="${med.name}" dose="${med.dose || ""}": ${e.message}`,
          ),
        );
    }
  }
}
const normalizeMedName = canonicalMedKey;

async function newerHealthrayVisitExists(patientId, healthrayId, apptDate) {
  if (!apptDate) return false;
  const { rows } = await pool.query(
    `SELECT 1 FROM appointments
      WHERE patient_id = $1
        AND healthray_id IS NOT NULL
        AND healthray_id::text <> $2::text
        AND appointment_date > $3::date
        AND (jsonb_array_length(COALESCE(healthray_medications, '[]'::jsonb)) > 0
             OR (LENGTH(COALESCE(healthray_clinical_notes, '')) > 20
                 AND NOT ${SCRIBE_NOTES_SQL("appointments")}))
      LIMIT 1`,
    [patientId, String(healthrayId), apptDate],
  );
  return rows.length > 0;
}

const heldByOtherDoctor = async (consult) =>
  consult ? keysHeldByOther(pool, consult.visit_id, consult.id) : new Set();

async function scribeOwnsMedicines(patientId, healthrayId, apptDate = null, consult = null) {
  if (consult) return consult.status === "done" && consult.finalized_source === "scribe";
  const { rows } = await pool.query(
    `SELECT 1 FROM giniflow_visit_events e
       JOIN giniflow_visits v ON v.id = e.visit_id
      WHERE v.patient_id = $1
        AND e.status = 'doctor_done'
        AND e.meta ? 'consultation_id'
        AND v.visit_date >= COALESCE(
              $2::date,
              (SELECT a.appointment_date FROM appointments a
                WHERE a.patient_id = $1 AND a.healthray_id::text = $3::text
                ORDER BY a.appointment_date DESC LIMIT 1))
      LIMIT 1`,
    [patientId, apptDate || null, String(healthrayId ?? "")],
  );
  if (rows.length) {
    log("syncMedications", `${patientId}/${healthrayId}: skip — prescription finalized in Scribe`);
  }
  return rows.length > 0;
}

export async function syncMedications(patientId, healthrayId, apptDate, meds) {
  if (!patientId || meds.length === 0) return;
  const consult = await healthrayConsult(pool, patientId, healthrayId);
  if (await scribeOwnsMedicines(patientId, healthrayId, apptDate, consult)) return;
  if (consult) {
    await keepStartingMedicines(pool, consult.visit_id);
    await saveHealthrayMedicines(pool, consult, meds);
  }
  if (await newerHealthrayVisitExists(patientId, healthrayId, apptDate)) {
    log(
      "syncMedications",
      `${patientId}/${healthrayId}: skip — a newer visit owns the active list`,
    );
    return;
  }

  const syncStart = new Date();
  const canonicalKeys = meds
    .filter((m) => m?.name)
    .map((m) => {
      const { name } = stripFormPrefix(m.name);
      return canonicalMedKey(name || m.name).slice(0, 200);
    })
    .filter(Boolean);
  const earliestByKey = await findEarliestStartDates(pool, patientId, canonicalKeys, null);

  for (const rawMed of meds) {
    if (!rawMed.name) continue;
    const med = enrichMedWithDays(rawMed, apptDate);
    const daysOfWeek =
      Array.isArray(med.days_of_week) && med.days_of_week.length ? med.days_of_week : null;
    const { name: cleanName, form: detectedForm } = stripFormPrefix(med.name);
    const storedName = cleanName || med.name;
    const pharmacyMatch = normalizeMedName(storedName);
    const storedRoute = med.route || routeForForm(detectedForm) || "Oral";
    const startedDate = resolveStartedDate(earliestByKey, pharmacyMatch, apptDate);
    const sideEffectsJson = Array.isArray(med.common_side_effects)
      ? JSON.stringify(med.common_side_effects.slice(0, 3))
      : null;
    const instructions =
      typeof med.instructions === "string" && med.instructions.trim()
        ? med.instructions.trim()
        : null;
    const params = [
      patientId,
      storedName,
      pharmacyMatch,
      med.dose || null,
      med.frequency || null,
      med.timing || null,
      storedRoute,
      startedDate,
      `healthray:${healthrayId}`,
      apptDate || null,
      sideEffectsJson,
      normalizeWhenToTake(med.when_to_take),
      daysOfWeek,
      instructions,
      detectedForm || null, // $15
    ];
    const updateParams = [
      patientId, // $1
      pharmacyMatch, // $2
      med.dose || null, // $3
      med.frequency || null, // $4
      med.timing || null, // $5
      med.route || "Oral", // $6
      startedDate, // $7 — earliest known start, falls back to apptDate
      `healthray:${healthrayId}`, // $8
      apptDate || null, // $9 — date this prescription was issued
      normalizeWhenToTake(med.when_to_take), // $10
      daysOfWeek, // $11 — int[] (0..6) weekday(s) for weekly meds, or null
      typeof med.instructions === "string" && med.instructions.trim()
        ? med.instructions.trim()
        : null,
      detectedForm || null,
    ];
    await pool
      .query(
        `UPDATE medications
         SET is_active = true,
             pharmacy_match = $2,
             dose = COALESCE($3, dose),
             frequency = COALESCE($4, frequency),
             timing = COALESCE($5, timing),
             when_to_take = COALESCE($10::when_to_take_pill[], when_to_take),
             route = COALESCE($6, route),
             started_date = LEAST(started_date, $7),
             last_prescribed_date = GREATEST(COALESCE(last_prescribed_date, $9::date), $9::date),
             notes = $8,
             days_of_week = COALESCE($11::int[], days_of_week),
             instructions = $12::text,
             form = COALESCE($13::text, form),
             stopped_date = NULL,
             stop_reason = NULL,
             consultation_id = NULL,
             document_id = NULL,
             updated_at = NOW()
         WHERE patient_id = $1
           AND UPPER(COALESCE(pharmacy_match, name)) = $2
           AND is_active = false
           AND NOT EXISTS (
             SELECT 1 FROM medications
             WHERE patient_id = $1
               AND UPPER(COALESCE(pharmacy_match, name)) = $2
               AND is_active = true
           )`,
        updateParams,
      )
      .catch((e) =>
        error(
          "syncMedications",
          `reactivate UPDATE failed for patient=${patientId} med="${med.name}" canonical="${pharmacyMatch}": ${e.message}`,
        ),
      );

    // Step 2: insert or upsert the active row (pharmacy_match ensures canonical dedup).
    await pool
      .query(
        `INSERT INTO medications
         (patient_id, name, pharmacy_match, dose, frequency, timing, when_to_take, route, is_active, started_date, notes, last_prescribed_date, source, common_side_effects, days_of_week, instructions, form)
         VALUES ($1, $2, $3, $4, $5, $6, $12::when_to_take_pill[], $7, true, $8, $9, $10, 'healthray', COALESCE($11::jsonb, '[]'::jsonb), $13::int[], $14::text, $15::text)
         ON CONFLICT (patient_id, UPPER(COALESCE(pharmacy_match, name))) WHERE is_active = true
         DO UPDATE SET
           dose = COALESCE(EXCLUDED.dose, medications.dose),
           frequency = COALESCE(EXCLUDED.frequency, medications.frequency),
           timing = COALESCE(EXCLUDED.timing, medications.timing),
           when_to_take = COALESCE(EXCLUDED.when_to_take, medications.when_to_take),
           route = COALESCE(EXCLUDED.route, medications.route),
           started_date = LEAST(medications.started_date, EXCLUDED.started_date),
           last_prescribed_date = GREATEST(COALESCE(medications.last_prescribed_date, EXCLUDED.last_prescribed_date), EXCLUDED.last_prescribed_date),
           notes = EXCLUDED.notes,
           pharmacy_match = EXCLUDED.pharmacy_match,
           days_of_week = COALESCE(EXCLUDED.days_of_week, medications.days_of_week),
           instructions = CASE
             WHEN EXCLUDED.last_prescribed_date IS NULL
               OR EXCLUDED.last_prescribed_date >= COALESCE(medications.last_prescribed_date, EXCLUDED.last_prescribed_date)
               THEN EXCLUDED.instructions
             ELSE medications.instructions
           END,
           form = COALESCE(EXCLUDED.form, medications.form),
           common_side_effects = CASE
             WHEN jsonb_array_length(COALESCE(EXCLUDED.common_side_effects, '[]'::jsonb)) > 0
               THEN EXCLUDED.common_side_effects
             ELSE medications.common_side_effects
           END,
           source = 'healthray',
           consultation_id = NULL,
           document_id = NULL,
           updated_at = NOW()`,
        params,
      )
      .catch((e) =>
        error(
          "syncMedications",
          `UPSERT failed for patient=${patientId} med="${med.name}" canonical="${pharmacyMatch}": ${e.message}`,
        ),
      );
  }
  await pool
    .query(
      `DELETE FROM medications
       WHERE patient_id = $1
         AND is_active = true
         AND source = 'healthray'
         AND pharmacy_match IS NOT NULL
         AND id NOT IN (
           SELECT DISTINCT ON (UPPER(pharmacy_match)) id
           FROM medications
           WHERE patient_id = $1 AND is_active = true
             AND source = 'healthray' AND pharmacy_match IS NOT NULL
           ORDER BY UPPER(pharmacy_match), started_date DESC NULLS LAST, created_at DESC
         )`,
      [patientId],
    )
    .catch((e) =>
      error(
        "syncMedications",
        `dedup pass 1 (pharmacy_match) DELETE failed for patient=${patientId}: ${e.message}`,
      ),
    );
  await pool
    .query(
      `DELETE FROM medications old
       WHERE old.patient_id = $1
         AND old.is_active = true
         AND old.source = 'healthray'
         AND old.pharmacy_match IS NULL
         AND EXISTS (
           SELECT 1 FROM medications newer
           WHERE newer.patient_id = $1
             AND newer.is_active = true
             AND newer.pharmacy_match IS NOT NULL
             AND UPPER(newer.pharmacy_match) = (
               SELECT UPPER(REGEXP_REPLACE(
                 REGEXP_REPLACE(old.name,
                   E'^(tab\\.?\\s+|tablet\\s+|inj\\.?\\s+|injection\\s+|cap\\.?\\s+|capsule\\s+|syp\\.?\\s+|syrup\\s+|drops?\\s+|oint\\.?\\s+|ointment\\s+|gel\\s+|cream\\s+|spray\\s+|sachet\\s+|pwd\\.?\\s+|powder\\s+)', '', 'i'),
                 E'\\s*\\([\\d\\s+.\\/mg%KkUuIL]+\\)\\s*$', '', 'i'))
             )
         )`,
      [patientId],
    )
    .catch((e) =>
      error(
        "syncMedications",
        `dedup pass 2 (null pharmacy_match) DELETE failed for patient=${patientId}: ${e.message}`,
      ),
    );

  await pool
    .query(
      `DELETE FROM medications short_entry
       WHERE short_entry.patient_id = $1
         AND short_entry.is_active = true
         AND short_entry.source = 'healthray'
         AND short_entry.pharmacy_match IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM medications longer_entry
           WHERE longer_entry.patient_id = $1
             AND longer_entry.is_active = true
             AND longer_entry.source = 'healthray'
             AND longer_entry.id != short_entry.id
             AND longer_entry.pharmacy_match IS NOT NULL
             AND LENGTH(longer_entry.pharmacy_match) > LENGTH(short_entry.pharmacy_match)
             AND UPPER(longer_entry.pharmacy_match) LIKE UPPER(short_entry.pharmacy_match) || ' %'
             AND longer_entry.created_at >= short_entry.created_at
         )`,
      [patientId],
    )
    .catch((e) =>
      error(
        "syncMedications",
        `dedup pass 3 (prefix match) DELETE failed for patient=${patientId}: ${e.message}`,
      ),
    );
  await linkSupportMedications(patientId, meds);
  await markMedicationVisitStatus(patientId).catch((e) =>
    error(
      "syncMedications",
      `markMedicationVisitStatus failed for patient=${patientId}: ${e.message}`,
    ),
  );
  await pool
    .query(
      `UPDATE medications
         SET visit_status = 'previous',
             updated_at = NOW()
       WHERE patient_id = $1
         AND is_active = true
         AND source = 'healthray'
         AND notes LIKE 'healthray:' || $2 || '%'
         AND updated_at < $3
         AND visit_status IS DISTINCT FROM 'previous'`,
      [patientId, String(healthrayId), syncStart.toISOString()],
    )
    .catch((e) =>
      error(
        "syncMedications",
        `stale same-healthrayId demote failed for patient=${patientId} healthrayId=${healthrayId}: ${e.message}`,
      ),
    );
}

async function linkSupportMedications(patientId, meds) {
  const supportMeds = (meds || []).filter((m) => m?.support_for && m?.name);
  if (supportMeds.length === 0) {
    return;
  }

  // Build a canonical lookup of all active rows for this patient.
  const activeR = await pool
    .query(
      `SELECT id, name, pharmacy_match FROM medications
         WHERE patient_id = $1 AND is_active = true`,
      [patientId],
    )
    .catch(() => ({ rows: [] }));
  const idByCanonical = new Map();
  for (const row of activeR.rows) {
    const key = (
      row.pharmacy_match ||
      normalizeMedName(stripFormPrefix(row.name).name || row.name) ||
      ""
    )
      .toUpperCase()
      .trim();
    if (key && !idByCanonical.has(key)) idByCanonical.set(key, row.id);
  }

  for (const med of supportMeds) {
    const parentHint = stripFormPrefix(med.support_for).name || med.support_for;
    const parentKey = (normalizeMedName(parentHint) || "").toUpperCase().trim();
    const parentId = parentKey ? idByCanonical.get(parentKey) : null;

    const childHint = stripFormPrefix(med.name).name || med.name;
    const childKey = (normalizeMedName(childHint) || "").toUpperCase().trim();
    if (!childKey) continue;

    if (!parentId) {
      error(
        "syncMedications",
        `support link unresolved for patient=${patientId} child="${med.name}" support_for="${med.support_for}"`,
      );
      continue;
    }

    await pool
      .query(
        `UPDATE medications
           SET parent_medication_id = $1,
               support_condition = COALESCE($2, support_condition),
               updated_at = NOW()
         WHERE patient_id = $3
           AND is_active = true
           AND UPPER(COALESCE(pharmacy_match, name)) = $4
           AND id <> $1`,
        [parentId, med.support_condition || null, patientId, childKey],
      )
      .catch((e) =>
        error(
          "syncMedications",
          `support link UPDATE failed for patient=${patientId} child="${med.name}" parent="${med.support_for}": ${e.message}`,
        ),
      );
  }
}

export async function stopStaleHealthrayMeds(patientId, healthrayId, apptDate, currentMeds) {
  if (!patientId || !healthrayId) return;
  const keepKeys = new Set();
  if (Array.isArray(currentMeds)) {
    for (const m of currentMeds) {
      const key = String(m?.pharmacy_match || m?.name || "")
        .trim()
        .toUpperCase();
      if (key) keepKeys.add(key);
    }
  }

  const consult = await healthrayConsult(pool, patientId, healthrayId);
  if (await scribeOwnsMedicines(patientId, healthrayId, apptDate, consult)) return;
  const heldKeys = [...(await heldByOtherDoctor(consult))];
  if (await newerHealthrayVisitExists(patientId, healthrayId, apptDate)) {
    log(
      "stopStaleHealthrayMeds",
      `${patientId}/${healthrayId}: skip — a newer prescription exists; cleanup will run for that one`,
    );
    return;
  }
  const { rows: tagged } = await pool.query(
    `SELECT 1 FROM medications
      WHERE patient_id = $1
        AND source = 'healthray'
        AND notes LIKE 'healthray:' || $2 || '%'
      LIMIT 1`,
    [patientId, String(healthrayId)],
  );
  if (tagged.length === 0) {
    log(
      "stopStaleHealthrayMeds",
      `${patientId}/${healthrayId}: skip — current prescription empty, preserving prior meds`,
    );
    return;
  }
  await pool
    .query(
      `DELETE FROM medications
       WHERE patient_id = $1
         AND (
           -- (A) pre-existing inactive rows whose canonical matches a stale active row
           (is_active = false
            AND UPPER(COALESCE(pharmacy_match, name)) IN (
              SELECT UPPER(COALESCE(pharmacy_match, name))
              FROM medications
              WHERE patient_id = $1
                AND is_active = true
                AND (notes IS NULL OR notes NOT LIKE 'healthray:' || $2 || '%')
                AND UPPER(COALESCE(pharmacy_match, name)) <> ALL ($3::text[])
            ))
           OR
           -- (B) duplicate active rows per canonical — keep only the lowest id
           (is_active = true
            AND (notes IS NULL OR notes NOT LIKE 'healthray:' || $2 || '%')
            AND id NOT IN (
              SELECT MIN(id)
              FROM medications
              WHERE patient_id = $1
                AND is_active = true
                AND (notes IS NULL OR notes NOT LIKE 'healthray:' || $2 || '%')
              GROUP BY UPPER(COALESCE(pharmacy_match, name))
            ))
         )`,
      [patientId, String(healthrayId), heldKeys],
    )
    .catch((e) =>
      error(
        "stopStaleHealthrayMeds",
        `pre-deactivation DELETE failed for patient=${patientId}: ${e.message}`,
      ),
    );

  await pool
    .query(
      `UPDATE medications
       SET is_active = false,
           stopped_date = $3,
           stop_reason = 'Not in latest prescription',
           updated_at = NOW()
       WHERE patient_id = $1
         AND is_active = true
         AND UPPER(COALESCE(pharmacy_match, name)) <> ALL ($5::text[])
         AND (
           -- not tagged with this prescription's healthray id …
           (notes IS NULL OR notes NOT LIKE 'healthray:' || $2 || '%')
           -- … or tagged but not actually present in this prescription's
           -- medication list (handles rows that were spuriously re-tagged
           -- with this healthrayId by a previous run).
           OR ($4::text[] IS NOT NULL
               AND UPPER(COALESCE(pharmacy_match, name)) <> ALL ($4::text[]))
         )`,
      [patientId, String(healthrayId), apptDate, keepKeys.size ? [...keepKeys] : null, heldKeys],
    )
    .catch((e) =>
      error(
        "stopStaleHealthrayMeds",
        `UPDATE failed for patient=${patientId} healthrayId=${healthrayId}: ${e.message}`,
      ),
    );
}

// ── Sync opdVitals → vitals table ───────────────────────────────────────────
export async function syncVitals(patientId, apptId, apptDate, opdVitals) {
  if (!patientId || !opdVitals) return;
  const w = parseFloat(opdVitals.weight) || null;
  const bpSys = parseFloat(opdVitals.bpSys) || null;
  const pulse = parseFloat(opdVitals.pulse) || null;
  const muscle = parseFloat(opdVitals.muscleMass) || null;
  const waist = parseFloat(opdVitals.waist) || null;
  const bodyFat = parseFloat(opdVitals.bodyFat) || null;
  if (!w && !bpSys && !pulse && !muscle && !waist && !bodyFat) return; // nothing useful to write

  await pool.query(`DELETE FROM vitals WHERE appointment_id = $1`, [apptId]);
  await pool
    .query(
      `INSERT INTO vitals
       (patient_id, appointment_id, recorded_at, bp_sys, bp_dia, pulse, weight, height, bmi, waist, body_fat, muscle_mass, bp_standing_sys, bp_standing_dia, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        patientId,
        apptId,
        apptDate,
        bpSys,
        parseFloat(opdVitals.bpDia) || null,
        pulse,
        w,
        parseFloat(opdVitals.height) || null,
        parseFloat(opdVitals.bmi) || null,
        waist,
        bodyFat,
        muscle,
        parseFloat(opdVitals.bpStandingSys) || null,
        parseFloat(opdVitals.bpStandingDia) || null,
        opdVitals._source || "healthray",
      ],
    )
    .catch((e) =>
      error("syncVitals", `INSERT failed for patient=${patientId} appt=${apptId}: ${e.message}`),
    );
}

export async function syncVitalsFromExtraction(patientId, extractedData, recordedAt) {
  if (!patientId || !extractedData?.panels) return;

  const VITAL_CANONICAL = {
    Weight: "weight",
    "Weight (Kg)": "weight",
    BMI: "bmi",
    "Body Mass Index": "bmi",
    "Systolic BP": "bp_sys",
    "Diastolic BP": "bp_dia",
    Height: "height",
    Waist: "waist",
    "Waist Circumference": "waist",
  };

  const vitals = {};
  for (const panel of extractedData.panels) {
    for (const test of panel.tests || []) {
      const cn = test.test_name?.trim();
      if (!cn) continue;
      // Check direct match or case-insensitive match
      const key =
        VITAL_CANONICAL[cn] ||
        VITAL_CANONICAL[
          Object.keys(VITAL_CANONICAL).find((k) => k.toLowerCase() === cn.toLowerCase())
        ];
      if (key && test.result != null) {
        const val = parseFloat(test.result);
        if (!isNaN(val)) vitals[key] = val;
      }
    }
  }

  if (!vitals.weight && !vitals.bp_sys && !vitals.height && !vitals.bmi) return;

  if (vitals.weight && vitals.height && !vitals.bmi) {
    const hm = vitals.height / 100;
    if (hm > 0) vitals.bmi = Math.round((vitals.weight / (hm * hm)) * 10) / 10;
  }

  const dateVal =
    recordedAt ||
    extractedData.report_date ||
    extractedData.collection_date ||
    new Date().toISOString().split("T")[0];

  try {
    // Skip if an identical row already exists for this patient + date
    const existing = await pool.query(
      `SELECT id FROM vitals
       WHERE patient_id = $1
         AND recorded_at::date = $2::date
         AND COALESCE(bp_sys, -1) = COALESCE($3::real, -1)
         AND COALESCE(weight, -1) = COALESCE($4::real, -1)
         AND COALESCE(height, -1) = COALESCE($5::real, -1)
       LIMIT 1`,
      [patientId, dateVal, vitals.bp_sys || null, vitals.weight || null, vitals.height || null],
    );
    if (existing.rows.length > 0) return;

    await pool.query(
      `INSERT INTO vitals
       (patient_id, recorded_at, bp_sys, bp_dia, weight, height, bmi, waist)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        patientId,
        dateVal,
        vitals.bp_sys || null,
        vitals.bp_dia || null,
        vitals.weight || null,
        vitals.height || null,
        vitals.bmi || null,
        vitals.waist || null,
      ],
    );
    log(
      "syncVitalsFromExtraction",
      `Patient ${patientId}: wrote vitals from extraction (${Object.keys(vitals).join(", ")})`,
    );
  } catch (e) {
    error("syncVitalsFromExtraction", `Patient ${patientId}: ${e.message}`);
  }
}

export const CANONICAL_TO_BIO = {
  HbA1c: "hba1c",
  FBS: "fg",
  LDL: "ldl",
  Triglycerides: "tg",
  UACR: "uacr",
  "Microalbumin/Creatinine Ratio": "uacr",
  Microalbumin: "uacr",
  "Creatinine, Serum": "creatinine",
  Creatinine: "creatinine",
  eGFR: "egfr",
  TSH: "tsh",
  Hemoglobin: "hb",
  Haemoglobin: "hb",
};

export async function syncBiomarkersFromLatestLabs(patientId, apptId) {
  if (!patientId || !apptId) return;

  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (canonical_name)
         canonical_name, result, test_date
       FROM lab_results
       WHERE patient_id = $1
         AND result IS NOT NULL
       ORDER BY canonical_name, test_date DESC NULLS LAST`,
      [patientId],
    );

    if (rows.length === 0) return;

    // Build update object: bioKey → { value, date }
    const updates = {};
    for (const row of rows) {
      const bioKey = CANONICAL_TO_BIO[row.canonical_name];
      if (!bioKey) continue;
      const val = parseFloat(row.result);
      if (isNaN(val)) continue;
      // Keep whichever date is more recent if multiple canonicals map to same key
      if (!updates[bioKey] || row.test_date > updates[bioKey].date) {
        updates[bioKey] = { val, date: row.test_date };
      }
    }

    if (Object.keys(updates).length === 0) return;
    const { rows: apptRows } = await pool.query(
      `SELECT biomarkers FROM appointments WHERE id = $1`,
      [apptId],
    );
    const existing = apptRows[0]?.biomarkers || {};
    const existingDates = existing._lab_dates || {};

    const patch = {};
    const newDates = { ...existingDates };

    for (const [bioKey, { val, date }] of Object.entries(updates)) {
      const existingDate = existingDates[bioKey] || "";
      // Only update if newer (or no existing date recorded)
      if (!existingDate || date >= existingDate) {
        patch[bioKey] = val;
        newDates[bioKey] = date;
      }
    }

    if (Object.keys(patch).length === 0) return;

    patch._lab_dates = newDates;

    await pool.query(`UPDATE appointments SET biomarkers = biomarkers || $2::jsonb WHERE id = $1`, [
      apptId,
      JSON.stringify(patch),
    ]);

    log(
      "syncBiomarkers",
      `Patient ${patientId} appt ${apptId}: updated ${Object.keys(patch).length - 1} biomarker keys`,
    );
  } catch (e) {
    error("syncBiomarkers", `Patient ${patientId} appt ${apptId}: ${e.message}`);
  }
}

// ── Sync medical records (documents) ────────────────────────────────────────
export async function syncDocuments(patientId, records, fallbackDate, healthrayApptId) {
  if (!patientId || !records || records.length === 0) return;

  for (const rec of records) {
    const docType = mapRecordType(rec.record_type, rec.file_name);
    const noteParts = [`healthray_record:${rec.id}`];
    if (healthrayApptId) noteParts.unshift(`healthray_appt:${healthrayApptId}`);
    if (rec.medical_record_id) noteParts.push(`healthray_mrid:${rec.medical_record_id}`);
    if (rec.record_type) noteParts.push(`healthray_rtype:${rec.record_type}`);
    const notes = noteParts.join("|");

    const dup = await pool.query(
      `SELECT id, notes FROM documents WHERE patient_id = $1 AND file_name = $2 AND source = 'healthray' LIMIT 1`,
      [patientId, rec.file_name],
    );
    if (dup.rows[0]) {
      // Refresh stored file_url + back-fill notes with appt/mrid info
      const freshUrl = rec.url || rec.file_url || rec.attachment_url || rec.thumbnail || null;
      const existingNotes = dup.rows[0].notes || "";
      const needsNoteUpdate =
        !existingNotes.includes("healthray_mrid:") || !existingNotes.includes("healthray_appt:");
      if (freshUrl || needsNoteUpdate) {
        const carried = existingNotes.match(/autoclass:[^|]*/)?.[0];
        const mergedNotes = carried ? `${notes}|${carried}` : notes;
        await pool
          .query(
            `UPDATE documents SET
               file_url = COALESCE($1, file_url),
               notes = $2
             WHERE id = $3`,
            [freshUrl, mergedNotes, dup.rows[0].id],
          )
          .catch(() => {});
      }
      const hasStorage = await pool.query(
        `SELECT storage_path, mime_type FROM documents WHERE id=$1`,
        [dup.rows[0].id],
      );
      const needsDownload =
        !hasStorage.rows[0]?.storage_path || hasStorage.rows[0]?.mime_type === "image/jpeg";
      if (needsDownload) {
        downloadAndStore(
          patientId,
          dup.rows[0].id,
          freshUrl,
          rec.file_name,
          rec.id,
          rec.record_type,
          rec.medical_record_id,
        )
          .then((p) => p && log("DB", `Stored file for existing doc ${dup.rows[0].id} → ${p}`))
          .catch(() => {});
      }
      continue;
    }

    const freshUrl = rec.url || rec.file_url || rec.attachment_url || rec.thumbnail || null;
    const insertRes = await pool
      .query(
        `INSERT INTO documents (patient_id, doc_type, title, file_name, file_url, mime_type, doc_date, source, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'healthray', $8) RETURNING id`,
        [
          patientId,
          docType,
          `${rec.record_type} - ${rec.file_name}`,
          rec.file_name,
          freshUrl,
          rec.file_type || "application/pdf",
          rec.app_date_time ? toISTDate(rec.app_date_time) : fallbackDate,
          notes,
        ],
      )
      .catch((e) => {
        error(
          "syncDocuments",
          `INSERT failed for patient=${patientId} record_id=${rec.id} file_name="${rec.file_name}": ${e.message}`,
        );
        return null;
      });

    // Download file to Supabase for permanent storage (fire-and-forget)
    const newDocId = insertRes?.rows?.[0]?.id;
    if (newDocId && freshUrl) {
      downloadAndStore(
        patientId,
        newDocId,
        freshUrl,
        rec.file_name,
        rec.id,
        rec.record_type,
        rec.medical_record_id,
      )
        .then((p) => p && log("DB", `Stored file for new doc ${newDocId} → ${p}`))
        .catch(() => {});
    }
  }

  log("DB", `${records.length} documents synced`);
}

export async function markAppointmentAsCheckedIn(appointmentId) {
  try {
    const { rowCount } = await pool.query(
      `UPDATE appointments
         SET status = 'checkedin',
             checked_in_at = COALESCE(checked_in_at, NOW()),
             updated_at = NOW()
       WHERE id = $1 AND status IN ('scheduled', 'in-progress')`,
      [appointmentId],
    );
    if (rowCount > 0) {
      log("DB", `Auto-checked-in appointment ${appointmentId}`);
    }
  } catch (e) {
    error("markAppointmentAsCheckedIn", `Failed for appointment ${appointmentId}: ${e.message}`);
  }
}

export async function markAppointmentAsSeen(appointmentId, finalStatus = "seen") {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const autoCategory = (bio, visitType) => {
      const hba1c = parseFloat(bio?.hba1c);
      if (!isNaN(hba1c)) {
        if (hba1c > 9) return "complex"; // Uncontrolled
        if (hba1c > 7) return "maint"; // Maintenance
        return "ctrl"; // Continuous Care
      }
      if (visitType === "New Patient") return "new";
      return null;
    };

    const { rows } = await client.query(`SELECT * FROM appointments WHERE id = $1 FOR UPDATE`, [
      appointmentId,
    ]);
    if (!rows[0]) {
      await client.query("ROLLBACK");
      return null;
    }
    const currentStatus = rows[0].status;
    const shouldUpdate =
      currentStatus !== finalStatus && !(finalStatus === "seen" && currentStatus === "completed");
    if (shouldUpdate) {
      await client.query(`UPDATE appointments SET status = $2, updated_at = NOW() WHERE id = $1`, [
        appointmentId,
        finalStatus,
      ]);
    }

    const appt = rows[0];
    const bio = appt.biomarkers || {};
    const comp = appt.compliance || {};

    // ── Auto-fill prep steps based on available data ──
    const category = appt.category || autoCategory(bio, appt.visit_type);
    const prepSteps = appt.prep_steps || {};
    const newSteps = {};

    // Biomarkers: mark done if any biomarker value exists
    if (!prepSteps.biomarkers && Object.keys(bio).some((k) => bio[k] != null && bio[k] !== "")) {
      newSteps.biomarkers = true;
    }
    // Compliance: mark done if compliance data or medications/diagnoses exist
    if (
      !prepSteps.compliance &&
      (Object.keys(comp).length > 0 ||
        appt.healthray_medications?.length > 0 ||
        appt.healthray_diagnoses?.length > 0)
    ) {
      newSteps.compliance = true;
    }
    // Categorized: mark done if category is set
    if (!prepSteps.categorized && category) {
      newSteps.categorized = true;
    }
    // Assigned: mark done if doctor is assigned
    if (!prepSteps.assigned && appt.doctor_name) {
      newSteps.assigned = true;
    }

    if (Object.keys(newSteps).length > 0 || (category && category !== appt.category)) {
      await client.query(
        `UPDATE appointments
           SET category = COALESCE($1, category),
               prep_steps = COALESCE(prep_steps, '{}'::jsonb) || $2::jsonb
         WHERE id = $3`,
        [category, JSON.stringify(newSteps), appt.id],
      );
      appt.category = category || appt.category;
      Object.assign(prepSteps, newSteps);
    }

    if (!appt.patient_id || appt.consultation_id) {
      await client.query("COMMIT");
      return appt.id;
    }

    const compliance = appt.compliance || {};
    const biomarkers = appt.biomarkers || {};
    const notes = [];
    if (compliance.diet) notes.push(`Diet: ${compliance.diet}`);
    if (compliance.exercise) notes.push(`Exercise: ${compliance.exercise}`);
    if (compliance.stress) notes.push(`Stress: ${compliance.stress}`);
    if (compliance.medPct != null) notes.push(`Med adherence: ${compliance.medPct}%`);
    if (compliance.missed) notes.push(`Missed: ${compliance.missed}`);
    if (compliance.notes) notes.push(`Notes: ${compliance.notes}`);

    // Read current truth from normalized tables
    const liveMedsR = await client.query(
      `SELECT name, dose, frequency, timing, route, is_active FROM medications
       WHERE patient_id = $1 AND is_active = true ORDER BY created_at DESC`,
      [appt.patient_id],
    );
    const liveStoppedR = await client.query(
      `SELECT name, dose, stop_reason FROM medications
       WHERE patient_id = $1 AND is_active = false AND stopped_date >= CURRENT_DATE - INTERVAL '30 days'
       ORDER BY stopped_date DESC`,
      [appt.patient_id],
    );
    const liveDiagsR = await client.query(
      `SELECT diagnosis_id AS id, label, status FROM diagnoses
       WHERE patient_id = $1 AND is_active != false ORDER BY created_at DESC`,
      [appt.patient_id],
    );
    const consult = await healthrayConsult(client, appt.patient_id, appt.healthray_id);
    const own = consult ? await ownMedicines(client, consult) : null;
    const opdMeds = own?.current ?? liveMedsR.rows;
    const opdDiags = liveDiagsR.rows;
    const opdStopped = own?.stopped ?? liveStoppedR.rows;

    // Build con_transcript from OPD prescription documents
    const rxDocs = await client.query(
      `SELECT extracted_data FROM documents
       WHERE patient_id = $1 AND source = 'opd_upload' AND doc_type = 'prescription'
         AND extracted_data IS NOT NULL
       ORDER BY doc_date DESC NULLS LAST, created_at DESC`,
      [appt.patient_id],
    );
    const transcriptParts = [];
    for (const doc of rxDocs.rows) {
      const rx = doc.extracted_data || {};
      const parts = [];
      if (rx.diagnoses?.length)
        parts.push(
          "DIAGNOSIS:\n" +
            rx.diagnoses.map((d) => `${d.label}${d.status ? ` (${d.status})` : ""}`).join("\n"),
        );
      if (rx.medications?.length) {
        parts.push(
          "TREATMENT:\n" +
            rx.medications
              .map((m) =>
                (() => {
                  const wt = (normalizeWhenToTake(m.when_to_take) || []).join(", ");
                  return `-${m.name}${m.dose ? " " + m.dose : ""}${m.frequency ? " " + m.frequency : ""}${wt ? " · " + wt : ""}${m.timing && m.timing !== wt ? " (" + m.timing + ")" : ""}`;
                })(),
              )
              .join("\n"),
        );
      }
      if (rx.stopped_medications?.length)
        parts.push(
          "STOPPED:\n" +
            rx.stopped_medications
              .map((m) => `-${m.name}${m.reason ? " (" + m.reason + ")" : ""}`)
              .join("\n"),
        );
      if (rx.advice?.length) parts.push("ADVICE:\n" + rx.advice.join("\n"));
      if (rx.follow_up) parts.push("FOLLOW UP: " + rx.follow_up);
      if (rx.doctor_name)
        transcriptParts.push(
          `Rx by ${rx.doctor_name}${rx.visit_date ? " on " + rx.visit_date : ""}:`,
        );
      if (parts.length) transcriptParts.push(parts.join("\n\n"));
      transcriptParts.push("");
    }
    // Add biomarker notes
    if (Object.keys(biomarkers).length > 0) {
      const bioLines = [];
      const bioLabels = {
        hba1c: "HbA1c",
        fg: "FPG",
        bpSys: "BP Sys",
        bpDia: "BP Dia",
        ldl: "LDL",
        tg: "TG",
        uacr: "UACR",
        weight: "Weight",
        waist: "Waist",
        creatinine: "Creatinine",
        tsh: "TSH",
        hb: "Hb",
      };
      for (const [k, v] of Object.entries(biomarkers)) {
        if (v != null && v !== "" && bioLabels[k]) bioLines.push(`${bioLabels[k]}: ${v}`);
      }
      if (bioLines.length) transcriptParts.push("BIOMARKERS:\n" + bioLines.join("\n"));
    }
    if (notes.length) transcriptParts.push("COMPLIANCE:\n" + notes.join("\n"));
    const conTranscript = transcriptParts.filter(Boolean).join("\n\n");
    const moData = JSON.stringify({
      compliance,
      coordinator_notes: appt.coordinator_notes || [],
      category: appt.category,
      diagnoses: opdDiags,
      previous_medications: opdMeds,
      stopped_medications: opdStopped,
      chief_complaints: opdDiags.map((d) => d.label),
    });
    const conData = JSON.stringify({
      biomarkers,
      opd_notes: notes.join("\n"),
      medications_confirmed: opdMeds,
      investigations_to_order: (() => {
        const inv = appt.healthray_investigations || [];
        return inv.map((t) =>
          typeof t === "string"
            ? { name: t, urgency: "routine" }
            : { name: t.name || t.test || String(t), urgency: t.urgency || "routine" },
        );
      })(),
      diet_lifestyle: (() => {
        const c = appt.compliance || {};
        const lines = [];
        if (c.diet) lines.push(c.diet);
        if (c.exercise) lines.push(c.exercise);
        if (c.stress) lines.push(c.stress);
        return lines;
      })(),
      follow_up: appt.healthray_follow_up || null,
    });
    const transcriptArg = conTranscript || null;
    const docName = appt.doctor_name || null;
    const otherConsultation = consult?.other_consultation_id ?? null;
    const existingConRes = await client.query(
      `SELECT id FROM consultations
        WHERE patient_id = $1
          AND visit_date::date = ($2::timestamptz)::date
          AND ($3::int IS NULL OR id = $3)
          AND ($4::text IS NULL OR $3::int IS NOT NULL
               OR (id IS DISTINCT FROM $5::int AND lower(btrim(con_name)) = lower(btrim($4))))
        ORDER BY
          (COALESCE(length(mo_data::text),0) + COALESCE(length(con_data::text),0)
           + COALESCE(length(mo_transcript),0) + COALESCE(length(con_transcript),0)
           + COALESCE(length(quick_transcript),0)) DESC,
          created_at DESC, id DESC
        LIMIT 1`,
      [
        appt.patient_id,
        appt.appointment_date,
        consult?.consultation_id ?? null,
        consult ? docName : null,
        otherConsultation,
      ],
    );

    let consultationId;
    if (existingConRes.rows[0]) {
      consultationId = existingConRes.rows[0].id;
      await client.query(
        `UPDATE consultations SET
           visit_type     = COALESCE(visit_type, 'OPD'),
           con_name       = COALESCE(con_name, $2),
           mo_data        = COALESCE(mo_data, $3::jsonb),
           con_data       = COALESCE(con_data, $4::jsonb),
           con_transcript = COALESCE(con_transcript, $5),
           updated_at     = NOW()
         WHERE id = $1`,
        [consultationId, docName, moData, conData, transcriptArg],
      );
    } else {
      const insRes = await client.query(
        `INSERT INTO consultations
           (patient_id, visit_date, visit_type, con_name, status, mo_data, con_data, con_transcript)
         VALUES ($1, $2, 'OPD', $3, 'completed', $4, $5, $6)
         RETURNING id`,
        [appt.patient_id, appt.appointment_date, docName, moData, conData, transcriptArg],
      );
      consultationId = insRes.rows[0].id;
    }
    if (consult && !consult.consultation_id) {
      await client.query(
        `UPDATE giniflow_visit_consults SET consultation_id = $2, updated_at = NOW() WHERE id = $1`,
        [consult.id, consultationId],
      );
    }
    // Link all patient records to this consultation
    await client.query(
      `UPDATE diagnoses SET consultation_id = $1
       WHERE patient_id = $2 AND (consultation_id IS NULL OR consultation_id = $1)`,
      [consultationId, appt.patient_id],
    );
    await client.query(`UPDATE lab_results SET consultation_id = $1 WHERE appointment_id = $2`, [
      consultationId,
      appt.id,
    ]);
    await client.query(`UPDATE vitals SET consultation_id = $1 WHERE appointment_id = $2`, [
      consultationId,
      appt.id,
    ]);
    await client.query(`UPDATE medications SET consultation_id = $1 WHERE appointment_id = $2`, [
      consultationId,
      appt.id,
    ]);
    if (appt.healthray_id != null) {
      await client.query(
        `UPDATE medications SET consultation_id = $1
         WHERE patient_id = $2
           AND is_active = true
           AND notes = 'healthray:' || $3::text
           AND (consultation_id IS NULL OR consultation_id <> $1)`,
        [consultationId, appt.patient_id, String(appt.healthray_id)],
      );
    }
    await client.query(
      `UPDATE documents SET consultation_id = $1 WHERE patient_id = $2 AND source = 'opd_upload' AND consultation_id IS NULL`,
      [consultationId, appt.patient_id],
    );
    await client.query(
      `UPDATE documents SET consultation_id = $1
       WHERE patient_id = $2 AND consultation_id IS NULL AND created_at > $3
         AND ($4::text IS NULL
              OR doc_type IS DISTINCT FROM 'prescription'
              OR notes ~ ('healthray_appt:' || $4 || '(\\||$)'))`,
      [
        consultationId,
        appt.patient_id,
        appt.checked_in_at || appt.created_at,
        consult ? String(appt.healthray_id) : null,
      ],
    );

    // Store consultation_id and sync live data back to JSONB
    await client.query(
      `UPDATE appointments SET
         consultation_id = $1,
         opd_medications = $2::jsonb,
         opd_diagnoses = $3::jsonb,
         opd_stopped_medications = $4::jsonb
       WHERE id = $5`,
      [
        consultationId,
        JSON.stringify(opdMeds),
        JSON.stringify(opdDiags),
        JSON.stringify(opdStopped),
        appt.id,
      ],
    );

    await client.query("COMMIT");
    log(
      "DB",
      `Auto-marked appointment ${appointmentId} as ${finalStatus} → consultation ${consultationId}`,
    );
    autoSavePrescriptionAfterSeen(appt.patient_id, appt.id, consultationId).catch((e) =>
      console.warn("[markAppointmentAsSeen] Rx auto-save failed:", e.message),
    );

    return consultationId;
  } catch (e) {
    await client.query("ROLLBACK");
    error("markAppointmentAsSeen", `Failed for appointment ${appointmentId}: ${e.message}`);
    return null;
  } finally {
    client.release();
  }
}
