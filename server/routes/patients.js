import { privateChart } from "../services/giniflow/consultPrivacy.js";
import { Router } from "express";
import crypto from "crypto";
import bcrypt from "bcrypt";
import pool from "../config/db.js";
import { n, int } from "../utils/helpers.js";
import { handleError } from "../utils/errorHandler.js";
import { isPatientBlocked } from "../services/patientBlockGuard.js";
import { sortDiagnoses } from "../utils/diagnosisSort.js";
import { encryptAadhaar, decryptAadhaar, decryptAadhaarFull } from "../utils/aadhaarCrypt.js";
import { carrySchemeToUpcoming, isKnownScheme } from "../services/patientSchemes.js";
import { validate } from "../middleware/validate.js";
import { patientCreateSchema, patientHealthrayFetchSchema } from "../schemas/index.js";
import { fetchHealthrayPatientByUhid } from "../services/healthray/patientImport.js";
import { correctReferralSource, recordReferralSource } from "../crm/registration.js";
import { recordConsents } from "../services/compliance/consents.js";
import { inTransaction } from "../services/billing/transaction.js";
import { nextPatientFileNo } from "../services/patientFileNo.js";
import {
  checkIdentityEdit,
  checkNewPatientIdentity,
  identityFailure,
  sealIdentity,
} from "../services/patients/identity.js";
import { requireDoctor, requireCapability } from "../middleware/auth.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { patientDirectory } from "../services/patientDirectory.js";
import { patientSearchCondition } from "../services/patientSearch.js";
import {
  findRefNoClash,
  isRefNoUniqueViolation,
  registrationDetails,
  refNoClashResponse,
} from "../services/patientRegistration.js";
import { getGenieDb } from "../services/genieImport.js";
import { ownFu } from "../services/ghmDayWindow.js";
import {
  lookupGeniePatientsByPhone,
  convertGeniePatientByPhone,
  convertGeniePatientById,
} from "../services/genieImport.js";
import { propagateToAllRows } from "./patientAuth.js";
import { resolveStaffFilter, consultationStaffSql } from "../services/staffFilter.js";
import { HEALTHRAY_NOTES_SQL } from "../services/healthray/notesRead.js";

// Outbound Genie sync removed (2026-05-01): patients live in exactly one DB
// (this scribe Postgres OR the Genie Supabase), and the patient app picks the
// right one at login. See server/services/genieImport.js for the one-shot
// import used when reception converts a Genie-only patient into a gini patient.

const router = Router();

// List patients with search/filter (paginated)
router.get("/patients", async (req, res) => {
  try {
    const { q, doctor, period } = req.query;
    const staff = await resolveStaffFilter(req.query.doctor_id);
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 30));
    const offset = (page - 1) * limit;

    const baseSelect = `SELECT p.*,
      (SELECT COUNT(*) FROM consultations c WHERE c.patient_id=p.id) as visit_count,
      (SELECT MAX(visit_date) FROM consultations c WHERE c.patient_id=p.id) as last_visit,
      (SELECT string_agg(DISTINCT d.label, ', ' ORDER BY d.label) FROM diagnoses d WHERE d.patient_id=p.id AND d.is_active=true) as diagnosis_labels,
      (SELECT con_name FROM consultations c WHERE c.patient_id=p.id ORDER BY visit_date DESC LIMIT 1) as last_doctor
      FROM patients p`;
    const baseCount = `SELECT COUNT(*) FROM patients p`;

    const conditions = [];
    const params = [];
    let idx = 1;
    const search = await patientSearchCondition(q, idx);
    if (search) {
      conditions.push(search.sql);
      params.push(...search.params);
      idx += search.params.length;
    }
    if (staff) {
      conditions.push(
        `EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id=p.id AND ${consultationStaffSql(staff, "c", `$${idx}`, `$${idx + 1}`)})`,
      );
      params.push(staff.id, staff.names);
      idx += 2;
    } else if (doctor) {
      conditions.push(
        `EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id=p.id AND (
          c.con_name ILIKE $${idx} OR c.mo_name ILIKE $${idx}
          OR c.con_name IN (SELECT short_name FROM doctors WHERE name ILIKE $${idx})
          OR c.mo_name IN (SELECT short_name FROM doctors WHERE name ILIKE $${idx})
        ))`,
      );
      params.push(`%${doctor}%`);
      idx++;
    }
    if (period === "today") {
      conditions.push(
        `EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id=p.id AND c.visit_date::date = CURRENT_DATE)`,
      );
    } else if (period === "week") {
      conditions.push(
        `EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id=p.id AND c.visit_date >= CURRENT_DATE - INTERVAL '7 days')`,
      );
    } else if (period === "month") {
      conditions.push(
        `EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id=p.id AND c.visit_date >= CURRENT_DATE - INTERVAL '30 days')`,
      );
    }
    const where = conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "";
    const orderBy = ` ORDER BY (SELECT MAX(visit_date) FROM consultations c WHERE c.patient_id=p.id) DESC NULLS LAST`;

    const [countResult, dataResult] = await Promise.all([
      pool.query(`${baseCount}${where}`, params),
      pool.query(`${baseSelect}${where}${orderBy} LIMIT $${idx} OFFSET $${idx + 1}`, [
        ...params,
        limit,
        offset,
      ]),
    ]);

    const total = parseInt(countResult.rows[0].count);
    res.json({
      data: dataResult.rows,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    });
  } catch (e) {
    handleError(res, e, "Patient");
  }
});

// Dashboard stats
router.get("/stats", async (req, res) => {
  try {
    const [total, today, week, topDx, doctorCounts] = await Promise.all([
      pool.query("SELECT COUNT(*) FROM patients"),
      pool.query(
        "SELECT COUNT(DISTINCT patient_id) FROM consultations WHERE visit_date::date = CURRENT_DATE",
      ),
      pool.query(
        "SELECT COUNT(DISTINCT patient_id) FROM consultations WHERE visit_date >= CURRENT_DATE - INTERVAL '7 days'",
      ),
      pool.query(
        "SELECT label, COUNT(*) as cnt FROM diagnoses WHERE is_active=true GROUP BY label ORDER BY cnt DESC LIMIT 5",
      ),
      pool.query(
        `SELECT doctor_name, COUNT(DISTINCT patient_id)::int AS patient_count
         FROM (
           SELECT con_name AS doctor_name, patient_id FROM consultations WHERE con_name IS NOT NULL AND con_name != ''
           UNION ALL
           SELECT mo_name AS doctor_name, patient_id FROM consultations WHERE mo_name IS NOT NULL AND mo_name != ''
         ) sub
         GROUP BY doctor_name ORDER BY patient_count DESC`,
      ),
    ]);
    res.json({
      total_patients: parseInt(total.rows[0].count),
      today: parseInt(today.rows[0].count),
      this_week: parseInt(week.rows[0].count),
      top_diagnoses: topDx.rows,
      doctors: doctorCounts.rows,
    });
  } catch (e) {
    handleError(res, e, "Patient");
  }
});

// Check duplicate (must be before /:id route)
router.get("/patients/directory-export", requireCapability(CAP.ADMIN), async (req, res) => {
  try {
    const XLSX = await import("xlsx");
    const rows = await patientDirectory();

    const header = [
      "Name",
      "UHID",
      "Sex",
      "Age",
      "DOB",
      "Contact number",
      "Alternate numbers",
      "Address",
      "Latest doctor",
      "Last visit",
      "Most-seen doctor",
      "Visits with them",
      "Registered on",
      "Blocked",
    ];
    const body = rows.map((r) => [
      r.name || "",
      r.file_no || "",
      r.sex || "",
      r.age ?? "",
      r.dob || "",
      r.phone || "",
      r.alt_phones || "",
      r.address || "",
      r.latest_doctor || "",
      r.last_visit || "",
      r.most_seen_doctor || "",
      r.most_seen_visits || "",
      r.registered_on || "",
      r.is_blocked ? "Yes" : "",
    ]);

    const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
    ws["!cols"] = [
      { wch: 28 },
      { wch: 13 },
      { wch: 7 },
      { wch: 6 },
      { wch: 12 },
      { wch: 14 },
      { wch: 22 },
      { wch: 46 },
      { wch: 24 },
      { wch: 12 },
      { wch: 24 },
      { wch: 15 },
      { wch: 14 },
      { wch: 9 },
    ];
    ws["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: body.length, c: header.length - 1 },
      }),
    };
    ws["!freeze"] = { xSplit: 2, ySplit: 1 };

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Patients");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", `attachment; filename="patients-${stamp}.xlsx"`);
    res.setHeader("Content-Length", buf.length);
    res.send(buf);
  } catch (e) {
    handleError(res, e, "Patient directory export");
  }
});

router.get("/patients/check-duplicate", async (req, res) => {
  try {
    const { file_no, name, age, sex } = req.query;
    let match = null;
    if (file_no)
      match = (
        await pool.query(
          "SELECT id, name, phone, file_no, age, sex FROM patients WHERE file_no=$1 LIMIT 1",
          [file_no],
        )
      ).rows[0];
    if (!match && name && age && sex)
      match = (
        await pool.query(
          "SELECT id, name, phone, file_no, age, sex FROM patients WHERE LOWER(name)=LOWER($1) AND age=$2 AND sex=$3 LIMIT 1",
          [name, parseInt(age), sex],
        )
      ).rows[0];
    res.json({ exists: !!match, patient: match || null });
  } catch (e) {
    handleError(res, e, "Patient");
  }
});

// Get single patient with all related data
// Fast-path orphan cleanup: when a user refreshes mid-upload, the doc row
// exists with extraction_status=pending but no file. We don't want the
// doctor to see a ghost "Extracting…" row for up to 3 min (cron cycle).
// Running a tiny DELETE here — scoped to this patient and older than 45s
// so in-flight uploads aren't touched — makes the ghost disappear on
// the next GET. Side-effect on a read is intentional and cheap.
async function cleanOrphanDocsForPatient(patientId) {
  try {
    await pool.query(
      `DELETE FROM documents
       WHERE patient_id = $1
         AND extracted_data->>'extraction_status' = 'pending'
         AND COALESCE(storage_path, '') = ''
         AND COALESCE(file_url, '') = ''
         AND created_at < NOW() - INTERVAL '45 seconds'`,
      [patientId],
    );
  } catch (e) {
    console.warn(`[OrphanClean] Patient ${patientId} cleanup failed:`, e.message);
  }
}

router.get("/patients/genie-lookup", async (req, res) => {
  try {
    const phone = String(req.query.phone || "").trim();
    if (!phone) return res.status(400).json({ error: "phone required" });
    const rows = await lookupGeniePatientsByPhone(phone);
    res.json({
      found: rows.length > 0,
      candidates: rows.map((p) => ({
        id: p.id,
        name: p.name,
        phone: p.phone,
        dob: p.dob,
        sex: p.sex,
        blood_group: p.blood_group,
        email: p.email,
        created_at: p.created_at,
      })),
    });
  } catch (e) {
    handleError(res, e, "Genie lookup");
  }
});

router.get("/patients/:id/registration", async (req, res) => {
  try {
    const details = await registrationDetails(req.params.id);
    if (!details) return res.status(404).json({ error: "Patient not found" });
    res.json(details);
  } catch (e) {
    handleError(res, e, "Patient registration");
  }
});

router.get("/patients/:id", privateChart("id"), async (req, res) => {
  cleanOrphanDocsForPatient(req.params.id).catch(() => {});
  try {
    const { id } = req.params;
    const patient = await pool.query("SELECT * FROM patients WHERE id=$1", [id]);
    if (!patient.rows[0]) return res.status(404).json({ error: "Not found" });

    const [
      consultations,
      vitals,
      meds,
      labs,
      diagnoses,
      docs,
      consultRx,
      goals,
      latestAppt,
      latestFollowUp,
    ] = await Promise.all([
      pool.query(
        `WITH cons AS (
             SELECT id, visit_date, visit_type, mo_name, con_name, status, created_at, con_data,
                    'consultation' AS source_type
             FROM consultations WHERE patient_id=$1
           ),
           appts AS (
             SELECT id, appointment_date AS visit_date, visit_type,
                    NULL AS mo_name, doctor_name AS con_name, status, created_at, NULL::jsonb AS con_data,
                    'appointment' AS source_type
             FROM appointments WHERE patient_id=$1 AND healthray_id IS NOT NULL AND appointment_date IS NOT NULL
           ),
           deduped AS (
             SELECT * FROM cons
             UNION ALL
             SELECT a.* FROM appts a
             WHERE NOT EXISTS (SELECT 1 FROM cons c WHERE c.visit_date::date = a.visit_date::date)
           )
           SELECT * FROM deduped ORDER BY visit_date DESC, created_at DESC`,
        [id],
      ),
      pool.query("SELECT * FROM vitals WHERE patient_id=$1 ORDER BY recorded_at DESC", [id]),
      pool.query(
        `WITH latest_cons AS (
        SELECT DISTINCT ON (COALESCE(con_name, mo_name, 'unknown')) id, con_name, mo_name, visit_date
        FROM consultations WHERE patient_id=$1
        ORDER BY COALESCE(con_name, mo_name, 'unknown'), visit_date DESC, created_at DESC
      )
      SELECT m.*, c.con_name as prescriber, COALESCE(c.visit_date, m.started_date) as prescribed_date, c.visit_type, c.status as con_status
        FROM medications m LEFT JOIN consultations c ON c.id = m.consultation_id
        WHERE m.patient_id=$1
          AND m.is_active = true
          AND (
            m.consultation_id IN (SELECT id FROM latest_cons)
            OR m.consultation_id IS NULL
          )
        ORDER BY COALESCE(c.visit_date, m.started_date) DESC, m.created_at DESC`,
        [id],
      ),
      pool.query(
        `SELECT DISTINCT ON (COALESCE(canonical_name, test_name), test_date::date) * FROM lab_results
        WHERE patient_id=$1 ORDER BY COALESCE(canonical_name, test_name), test_date::date DESC, created_at DESC`,
        [id],
      ),
      pool.query(
        `SELECT DISTINCT ON (diagnosis_id) * FROM diagnoses
        WHERE patient_id=$1 AND removed_at IS NULL
        ORDER BY diagnosis_id, is_active DESC, updated_at DESC`,
        [id],
      ),
      pool.query(
        "SELECT id, doc_type, title, file_name, doc_date, source, notes, extracted_data, storage_path, consultation_id, created_at FROM documents WHERE patient_id=$1 ORDER BY doc_date DESC",
        [id],
      ),
      pool.query(
        `SELECT id, visit_date, con_name, mo_name, con_data FROM consultations WHERE patient_id=$1 AND con_data IS NOT NULL AND id NOT IN (SELECT consultation_id FROM documents WHERE patient_id=$1 AND consultation_id IS NOT NULL) ORDER BY visit_date DESC`,
        [id],
      ),
      pool.query("SELECT * FROM goals WHERE patient_id=$1 ORDER BY status, created_at DESC", [id]),
      pool.query(
        `SELECT healthray_investigations, healthray_follow_up, compliance, biomarkers,
                follow_up_with
           FROM appointments WHERE patient_id=$1 AND ${HEALTHRAY_NOTES_SQL("appointments")}
           ORDER BY appointment_date DESC NULLS LAST LIMIT 1`,
        [id],
      ),
      pool.query(
        `SELECT ${ownFu("a")} AS date,
                  a.healthray_follow_up->>'notes' AS notes,
                  a.healthray_follow_up->>'timing' AS timing
             FROM appointments a
            WHERE a.patient_id = $1 AND ${ownFu("a")} IS NOT NULL
            ORDER BY a.appointment_date DESC NULLS LAST, a.created_at DESC
            LIMIT 1`,
        [id],
      ),
    ]);

    // Deduplicate consultations by visit_date+status
    const seenVisits = new Set();
    const uniqueConsultations = consultations.rows.filter((c) => {
      const key = `${c.visit_date}|${c.status}`;
      if (seenVisits.has(key)) return false;
      seenVisits.add(key);
      return true;
    });

    // Synthesize prescription docs from consultations with no document row
    const synthDocs = (consultRx.rows || [])
      .filter((c) => c.con_data && (c.con_data.medications_confirmed || []).length > 0)
      .map((c) => {
        const cd = c.con_data;
        const visitDate = c.visit_date
          ? new Date(c.visit_date.toString().slice(0, 10) + "T12:00:00").toLocaleDateString(
              "en-IN",
              { day: "2-digit", month: "short", year: "numeric" },
            )
          : "";
        return {
          id: `consult_rx_${c.id}`,
          doc_type: "prescription",
          title: `Prescription — ${c.con_name || "Dr. Bhansali"} — ${visitDate}`,
          file_name: null,
          doc_date: c.visit_date,
          source: "consultation",
          notes: null,
          storage_path: null,
          consultation_id: c.id,
          created_at: c.visit_date,
          extracted_data: {
            doctor: c.con_name || "Dr. Bhansali",
            mo: c.mo_name || null,
            date: c.visit_date,
            diagnoses: cd.diagnoses || [],
            chief_complaints: cd.chief_complaints || [],
            medications: (cd.medications_confirmed || []).map((m) => ({
              name: m.name,
              dose: m.dose,
              frequency: m.frequency,
              timing: m.timing,
              route: m.route || "Oral",
              composition: m.composition,
              forDiagnosis: m.forDiagnosis || [],
              isNew: m.isNew || false,
            })),
            goals: cd.goals || [],
            diet_lifestyle: cd.diet_lifestyle || [],
            assessment_summary: cd.assessment_summary || null,
            follow_up: cd.follow_up || null,
            investigations_ordered: cd.investigations_to_order || [],
          },
        };
      });

    // Merge and sort all docs by date newest first. Mismatch-review docs are
    // returned as-is — doctor-facing UIs surface them with a "Needs review"
    // flag and skip their extracted fields; companion UIs render the
    // Accept/Reject banner.
    const allDocs = [...docs.rows, ...synthDocs].sort((a, b) => {
      const da = a.doc_date ? new Date(a.doc_date) : new Date(0);
      const db = b.doc_date ? new Date(b.doc_date) : new Date(0);
      return db - da;
    });

    const patientData = patient.rows[0];
    if (patientData.aadhaar) patientData.aadhaar = decryptAadhaar(patientData.aadhaar);
    // Full, not masked. Aadhaar is masked to its last four because nobody needs
    // the rest; a scheme card number is the thing reception keys into HealthRay
    // to bill at the right rate, so a masked one would be useless. It is still
    // encrypted at rest with the same key and the same helper.
    if (patientData.scheme_ref) {
      patientData.scheme_ref = decryptAadhaarFull(patientData.scheme_ref);
    }

    const apptPlan = latestAppt.rows[0] || null;
    const apptCompliance = apptPlan?.compliance || {};
    const apptBiomarkers = apptPlan?.biomarkers || {};
    const resolvedFu = latestFollowUp.rows[0] || null;
    const followUpDate = resolvedFu
      ? { date: resolvedFu.date, notes: resolvedFu.notes, timing: resolvedFu.timing }
      : apptPlan?.healthray_follow_up ||
        (apptBiomarkers.followup
          ? { date: apptBiomarkers.followup, notes: null, timing: null }
          : null);

    res.json({
      ...patientData,
      consultations: uniqueConsultations,
      vitals: vitals.rows,
      medications: meds.rows,
      lab_results: labs.rows,
      diagnoses: sortDiagnoses(diagnoses.rows),
      documents: allDocs,
      goals: goals.rows,
      // The prescription falls back to this plan when the consultation row
      // carries no tests of its own, so it has to be built whenever the
      // appointment holds ANY of them — gating it on a follow-up date alone
      // left patients with five tests on file and none on their printed Rx.
      appt_plan:
        apptPlan || followUpDate
          ? {
              investigations_to_order: (apptPlan?.healthray_investigations || []).map((t) =>
                typeof t === "string" ? { name: t, urgency: "routine" } : t,
              ),
              follow_up_with: apptPlan?.follow_up_with || null,
              follow_up: followUpDate,
              diet_lifestyle: [
                apptCompliance.diet,
                apptCompliance.exercise,
                apptCompliance.stress,
              ].filter(Boolean),
            }
          : null,
    });

    // Note: the per-patient sync from Genie is handled by GET /api/visit/:id
    // (with a 30s throttle). Running it here too made the server log spam
    // `📲 Auto-sync patient` on every sidebar/care-team fetch.
  } catch (e) {
    handleError(res, e, "Patient detail");
  }
});

const HEALTHRAY_FETCH_WINDOW_MS = 10 * 60 * 1000;
const HEALTHRAY_FETCH_PER_WINDOW = 30;
const healthrayFetchesBy = new Map();

const healthrayFetchAllowed = (doctorId) => {
  const now = Date.now();
  const recent = (healthrayFetchesBy.get(doctorId) || []).filter(
    (t) => now - t < HEALTHRAY_FETCH_WINDOW_MS,
  );
  if (recent.length >= HEALTHRAY_FETCH_PER_WINDOW) return false;
  healthrayFetchesBy.set(doctorId, [...recent, now]);
  return true;
};

router.post(
  "/patients/healthray-fetch",
  requireCapability([CAP.RECEPTION_OPS, CAP.OBT_OPS]),
  validate(patientHealthrayFetchSchema),
  async (req, res) => {
    if (!healthrayFetchAllowed(req.doctor.id))
      return res.status(429).json({
        error: "Too many HealthRay lookups in a few minutes. Wait a little and search again.",
      });
    try {
      const result = await fetchHealthrayPatientByUhid(req.body.uhid);
      if (result.status === "not_found")
        return res.status(404).json({
          error: `${req.body.uhid.toUpperCase()} is not registered in HealthRay. Check the UHID.`,
        });
      res.json(result);
    } catch (e) {
      if (e.healthrayBlocked)
        return res.status(503).json({
          error: "HealthRay is not reachable right now. Try again in a few minutes.",
        });
      console.error("HealthRay patient fetch error:", e?.message);
      res.status(502).json({ error: "Could not fetch the patient from HealthRay. Try again." });
    }
  },
);

// Create or update patient
router.post("/patients", validate(patientCreateSchema), async (req, res) => {
  try {
    const p = req.body;
    let existing = null;
    if (n(p.file_no))
      existing = (await pool.query("SELECT id FROM patients WHERE file_no=$1", [p.file_no]))
        .rows[0];
    if (!existing && n(p.abha_id))
      existing = (await pool.query("SELECT id FROM patients WHERE abha_id=$1", [p.abha_id]))
        .rows[0];

    // Attribution is mandatory at registration. A rep-logged referral stays
    // *claimed* until something confirms it, and this answer is what confirms
    // it — a desk that skips the question leaves the Doctor 360 revenue figures
    // unusable. Flow check-in is the one exemption: it resolves-or-creates
    // mid-queue and must not stop to run a doctor picker, so those patients
    // land in crm.v_attribution_unknown like every unattended path.
    if (!existing && !p.referral_source && !p.allow_unattributed) {
      return res.status(400).json({
        error: "Please record who referred this patient",
        field: "referral_source",
      });
    }

    if (p.scheme_code && !(await isKnownScheme(p.scheme_code))) {
      return res.status(400).json({ error: `Unknown scheme: ${p.scheme_code}` });
    }
    const refOwner = await findRefNoClash(n(p.ref_no), existing?.id ?? null);
    if (refOwner) return res.status(409).json(refNoClashResponse(p.ref_no, refOwner));
    let deskIdentity = null;
    if (!existing && p.registration === "desk") {
      const check = await checkNewPatientIdentity(p, pool, { askConsent: !p.consent_in_app });
      if (!check.identity) return identityFailure(res, check);
      deskIdentity = check;
    }

    const mintFileNo = !existing && !n(p.file_no);

    if (existing) {
      const result = await pool.query(
        `UPDATE patients SET name=COALESCE($2,name), dob=COALESCE($3,dob), age=COALESCE($4,age),
         sex=COALESCE($5,sex), file_no=COALESCE($6,file_no),
         file_no_auto=CASE WHEN $6::text IS NULL OR $6::text = file_no THEN file_no_auto ELSE FALSE END,
         abha_id=COALESCE($7,abha_id),
         health_id=COALESCE($8,health_id), aadhaar=COALESCE($9,aadhaar),
         govt_id=COALESCE($10,govt_id), govt_id_type=COALESCE($11,govt_id_type),
         email=COALESCE($12,email), phone=COALESCE($13,phone),
         scheme_code=COALESCE(NULLIF($14,''),scheme_code), scheme_ref=COALESCE($15,scheme_ref),
         ref_no=COALESCE($16,ref_no)
         WHERE id=$1 RETURNING *`,
        [
          existing.id,
          n(p.name),
          n(p.dob) || null,
          int(p.age),
          n(p.sex),
          n(p.file_no),
          n(p.abha_id),
          n(p.health_id),
          encryptAadhaar(n(p.aadhaar)),
          n(p.govt_id),
          n(p.govt_id_type),
          n(p.email),
          n(p.phone),
          n(p.scheme_code),
          sealIdentity(p.scheme_ref),
          n(p.ref_no),
        ],
      );
      const row = result.rows[0];
      if (req.doctor) await recordConsents(row.id, p.consents, req.doctor.doctor_id);
      if (row.aadhaar) row.aadhaar = decryptAadhaar(row.aadhaar);
      if (row.scheme_ref) row.scheme_ref = decryptAadhaarFull(row.scheme_ref);
      res.json({ ...row, _isNew: false });
    } else {
      const result = await inTransaction(async (client) => {
        if (mintFileNo) p.file_no = await nextPatientFileNo(client);
        const created = await client.query(
          `INSERT INTO patients (name, phone, dob, age, sex, file_no, abha_id, health_id, aadhaar, govt_id, govt_id_type, email, address,
                               blood_group, scheme_code, scheme_ref, id_pending, ref_no, file_no_auto)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
          [
            n(p.name),
            n(p.phone),
            n(p.dob) || null,
            int(p.age),
            n(p.sex),
            n(p.file_no),
            n(p.abha_id),
            n(p.health_id),
            deskIdentity
              ? sealIdentity(deskIdentity.identity.aadhaar)
              : encryptAadhaar(n(p.aadhaar)),
            deskIdentity ? n(deskIdentity.identity.govt_id) : n(p.govt_id),
            deskIdentity ? n(deskIdentity.identity.govt_id_type) : n(p.govt_id_type),
            n(p.email),
            n(p.address),
            n(p.blood_group),
            n(p.scheme_code),
            sealIdentity(p.scheme_ref),
            Boolean(deskIdentity?.requiredScan),
            n(p.ref_no),
            mintFileNo,
          ],
        );
        if (req.doctor)
          await recordConsents(created.rows[0].id, p.consents, req.doctor.doctor_id, client);
        return created;
      });
      const row = result.rows[0];
      if (row.aadhaar) row.aadhaar = decryptAadhaar(row.aadhaar);
      if (row.scheme_ref) row.scheme_ref = decryptAadhaarFull(row.scheme_ref);
      if (p.referral_source) {
        await recordReferralSource(
          row.id,
          { ...p.referral_source, patient_phone: n(p.phone) },
          req.doctor?.doctor_id ?? null,
        );
      }
      res.json({ ...row, _isNew: true });
    }
  } catch (e) {
    if (isRefNoUniqueViolation(e)) {
      const owner = await findRefNoClash(req.body.ref_no);
      if (owner) return res.status(409).json(refNoClashResponse(req.body.ref_no, owner));
    }
    handleError(res, e, "Patient");
  }
});

// Update patient by ID
router.put("/patients/:id", validate(patientCreateSchema), async (req, res) => {
  try {
    const p = req.body;
    // A scheme code is the key prices and caps hang off, so a typo must not
    // reach the column. Checked against the table, never a cached list.
    if (p.scheme_code && !(await isKnownScheme(p.scheme_code))) {
      return res.status(400).json({ error: `Unknown scheme: ${p.scheme_code}` });
    }
    const refOwner = await findRefNoClash(n(p.ref_no), Number(req.params.id));
    if (refOwner) return res.status(409).json(refNoClashResponse(p.ref_no, refOwner));
    const deskEdit = p.registration === "desk";
    let idPending = null;
    if (deskEdit) {
      const check = await checkIdentityEdit(p, req.params.id);
      if (!check.identity) return identityFailure(res, check);
      p.aadhaar = check.identity.aadhaar;
      p.govt_id = check.identity.govt_id;
      p.govt_id_type = check.identity.govt_id && check.identity.govt_id_type;
      idPending = check.idPending;
    }
    const schemeBefore = (
      await pool.query(`SELECT scheme_code FROM patients WHERE id = $1`, [req.params.id])
    ).rows[0]?.scheme_code;
    const result = await pool.query(
      `UPDATE patients SET name=COALESCE($2,name), dob=COALESCE($3,dob), age=COALESCE($4,age),
       sex=COALESCE($5,sex), file_no=COALESCE($6,file_no),
       file_no_auto=CASE WHEN $6::text IS NULL OR $6::text = file_no THEN file_no_auto ELSE FALSE END,
       abha_id=COALESCE($7,abha_id),
       health_id=COALESCE($8,health_id), aadhaar=COALESCE($9,aadhaar),
       govt_id=COALESCE($10,govt_id), govt_id_type=COALESCE($11,govt_id_type),
       email=COALESCE($12,email), phone=COALESCE($13,phone), address=COALESCE($14,address),
       -- The scheme is the one identity field that must be CLEARABLE: a patient
       -- whose CGHS card lapses goes back to General, and COALESCE would make
       -- that impossible. '' is the client's way of saying "no scheme".
       scheme_code = CASE WHEN $15::text IS NULL THEN scheme_code
                          WHEN $15 = '' THEN NULL ELSE $15 END,
       scheme_ref  = CASE WHEN $16::text IS NULL THEN scheme_ref
                          WHEN $16 = '' THEN NULL ELSE $16 END,
       ref_no      = CASE WHEN $17::text IS NULL THEN ref_no
                          WHEN $17 = '' THEN NULL ELSE $17 END,
       id_pending  = COALESCE($18, id_pending),
       updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        n(p.name),
        n(p.dob) || null,
        int(p.age),
        n(p.sex),
        n(p.file_no),
        n(p.abha_id),
        n(p.health_id),
        encryptAadhaar(n(p.aadhaar)),
        n(p.govt_id),
        n(p.govt_id_type),
        n(p.email),
        n(p.phone),
        n(p.address),
        // undefined -> leave alone; "" -> clear; a code -> set.
        p.scheme_code === undefined ? null : String(p.scheme_code || ""),
        // The card number is a government identifier, encrypted at rest exactly
        // as Aadhaar is.
        p.scheme_ref === undefined
          ? null
          : p.scheme_ref
            ? encryptAadhaar(String(p.scheme_ref).trim())
            : "",
        p.ref_no ?? null,
        idPending,
      ],
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Patient not found" });
    const row = result.rows[0];
    if ((row.scheme_code ?? null) !== (schemeBefore ?? null)) {
      await carrySchemeToUpcoming(row.id, row.scheme_code);
    }
    if (deskEdit && p.referral_source) {
      row._referralSaved = await correctReferralSource(
        row.id,
        { ...p.referral_source, patient_phone: row.phone },
        req.doctor?.doctor_id ?? null,
      );
    }
    if (row.aadhaar) row.aadhaar = decryptAadhaar(row.aadhaar);
    if (row.scheme_ref) row.scheme_ref = decryptAadhaarFull(row.scheme_ref);
    res.json(row);
  } catch (e) {
    if (isRefNoUniqueViolation(e)) {
      const owner = await findRefNoClash(req.body.ref_no, Number(req.params.id));
      if (owner) return res.status(409).json(refNoClashResponse(req.body.ref_no, owner));
    }
    handleError(res, e, "Patient update");
  }
});

// Convert a Genie patient into scribe (one-shot import). Pass `genie_id`
// (preferred — disambiguates when multiple app rows share a phone) or
// `phone` (legacy, picks the first non-migrated match). Idempotent on the
// patient row; safe to retry if it failed mid-import.
router.post("/patients/convert-from-genie", async (req, res) => {
  try {
    const genieId = req.body?.genie_id ? String(req.body.genie_id).trim() : null;
    const phone = req.body?.phone ? String(req.body.phone).trim() : null;
    if (!genieId && !phone) {
      return res.status(400).json({ error: "genie_id or phone required" });
    }
    const result = genieId
      ? await convertGeniePatientById(genieId)
      : await convertGeniePatientByPhone(phone);
    if (!result.ok) {
      const status =
        result.reason === "no_genie_patient_for_id" ||
        result.reason === "no_genie_patient_for_phone"
          ? 404
          : 409;
      return res.status(status).json(result);
    }
    res.json(result);
  } catch (e) {
    handleError(res, e, "Convert from genie");
  }
});

// ── POST /patients/:id/reset-app-password ──────────────────────────────────
// Doctor-only. Generates a random temp password for the patient's app login,
// stores its bcrypt hash, flips `force_password_reset` so the app forces a
// password change on next login, and returns the temp password ONCE.
// Staff reads it to the patient verbally.
router.post("/patients/:id/reset-app-password", requireDoctor, async (req, res) => {
  try {
    const scribeId = Number(req.params.id);
    if (!Number.isInteger(scribeId) || scribeId <= 0) {
      return res.status(400).json({ error: "Invalid patient id" });
    }
    const { rows } = await pool.query("SELECT id, phone FROM patients WHERE id=$1", [scribeId]);
    const hospitalPatient = rows[0];
    if (!hospitalPatient) return res.status(404).json({ error: "Patient not found" });

    // A blocked patient's app access is closed. Handing them a fresh temp
    // password would reopen the door the block just shut.
    if (await isPatientBlocked(scribeId)) {
      return res.status(409).json({
        error: "Patient is blocked",
        reason: "patient_blocked",
        detail: "App access is disabled while this patient is blocked.",
      });
    }
    if (!hospitalPatient.phone) {
      return res.status(400).json({ error: "Patient has no phone — cannot manage app password." });
    }

    // The patient may have signed up on the app DB first, before the doctor
    // intake. Reset the password on whichever DB owns their auth row.
    let db = "hospital";
    let appRow = null;
    const sb = getGenieDb();
    if (sb) {
      const variants = [
        hospitalPatient.phone,
        hospitalPatient.phone.replace(/\D/g, ""),
        hospitalPatient.phone.replace(/^\+/, ""),
      ];
      const r = await sb
        .from("patients")
        .select("*")
        .in("phone", Array.from(new Set(variants)))
        .eq("migrated_to_gini", false)
        .limit(1);
      appRow = r.data?.[0] || null;
    }
    if (appRow) db = "app";

    // 8-char URL-safe random temp password — enough entropy, easy to read out.
    const tempPassword = crypto.randomBytes(6).toString("base64").replace(/[+/=]/g, "").slice(0, 8);
    const hash = await bcrypt.hash(tempPassword, 10);

    if (db === "hospital") {
      await pool.query(
        `UPDATE patients
            SET password_hash=$1,
                force_password_reset=TRUE,
                verification_token=NULL,
                verification_token_expires_at=NULL,
                otp_code=NULL,
                otp_expires_at=NULL
          WHERE id=$2`,
        [hash, hospitalPatient.id],
      );
    } else {
      const { error } = await sb
        .from("patients")
        .update({
          password_hash: hash,
          force_password_reset: true,
          verification_token: null,
          verification_token_expires_at: null,
          otp_code: null,
          otp_expires_at: null,
        })
        .eq("id", appRow.id);
      if (error) throw new Error(`App DB update failed: ${error.message}`);
    }

    // Mirror the temp password + force-reset flag to every other row
    // sharing this phone (across both DBs) so the patient can sign in
    // regardless of which record auth resolves to next time.
    await propagateToAllRows(hospitalPatient.phone, {
      password_hash: hash,
      force_password_reset: true,
    });

    // Revoke all existing patient sessions for this account so the old
    // password / old token stop working immediately.
    const ref = db === "hospital" ? String(hospitalPatient.id) : String(appRow.id);
    await pool
      .query("DELETE FROM auth_sessions WHERE patient_db=$1 AND patient_ref=$2", [db, ref])
      .catch(() => {});

    res.json({
      ok: true,
      db,
      temp_password: tempPassword,
      message:
        "Read this password to the patient. They will be required to set a new password on next login. This password will not be shown again.",
    });
  } catch (e) {
    handleError(res, e, "Reset app password");
  }
});

export default router;
