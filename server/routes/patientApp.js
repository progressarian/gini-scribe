// ── Patient-app profile endpoints ────────────────────────────────────────────
// Server-side companions to the mobile app's "Complete Your Profile" step 2.
// All three require an authenticated PATIENT session (req.patient from
// authMiddleware). They run here — not in the app — because they need the
// genie (app DB) SERVICE key and/or the hospital DB:
//
//   POST /api/patient/app/avatar                { image_base64, mime }
//   POST /api/patient/app/ensure-scribe-patient {}
//   POST /api/patient/app/link-file-no          { file_no }
//   GET  /api/patient/app/gini-db-token
//   GET  /api/patient/app/dev/patients
//   GET  /api/patient/app/clinical/:patientId
//
import { Router } from "express";
import jwt from "jsonwebtoken";
import pool from "../config/db.js";
import { isPatientBlocked } from "../services/patientBlockGuard.js";
import { listLinkedPatients } from "./patientAuth.js";
import { unlinkedIdsForPhone } from "../services/patientAppUnlinks.js";
import { handleError } from "../utils/errorHandler.js";
import { getGenieDb, importGenieHistoryToScribePatient } from "../services/genieImport.js";
import { patientSearchCondition } from "../services/patientSearch.js";
import { appOnlyClassifier } from "../services/appOnlyPatients.js";
import { patientClinicalChart } from "../services/patientApp/clinicalChart.js";

const router = Router();

const AVATAR_BUCKET = "avatars";
const AVATAR_MAX_BYTES = 5 * 1024 * 1024; // 5MB
const AVATAR_MIMES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const last10 = (p) =>
  String(p || "")
    .replace(/\D/g, "")
    .slice(-10);

function requirePatient(req, res) {
  if (!req.patient) {
    res.status(401).json({ error: "Patient login required" });
    return null;
  }
  return req.patient;
}

// Resolve the genie (app DB) patient row for this session. App-DB sessions
// carry the genie uuid directly; hospital-DB sessions are matched by phone.
async function resolveGeniePatient(patient) {
  const db = getGenieDb();
  if (!db) return { db: null, genie: null };

  if (patient.db === "app") {
    const { data } = await db.from("patients").select("*").eq("id", patient.id).single();
    return { db, genie: data || null };
  }

  const l10 = last10(patient.phone);
  if (!l10) return { db, genie: null };
  const { data } = await db.from("patients").select("*").ilike("phone", `%${l10}`).limit(1);
  return { db, genie: data?.[0] || null };
}

// Find a hospital (scribe) patient by phone, tolerant of the inconsistent
// formats stored in scribe (`+91…`, raw 10-digit, spaced). Mirrors
// patientAuth.findHospitalPatient.
async function findScribePatientByPhone(phone) {
  const l10 = last10(phone);
  if (!l10) return null;
  const { hospital: unlinked } = await unlinkedIdsForPhone(l10);
  const { rows } = await pool.query(
    `SELECT id, name, phone, file_no FROM patients
      WHERE right(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1
        AND NOT (id = ANY($2::int[]))
      ORDER BY id ASC LIMIT 1`,
    [l10, [...unlinked]],
  );
  return rows[0] || null;
}

// ── POST /patient/app/avatar — upload profile photo ─────────────────────────
// Stores the image in the genie storage `avatars` bucket (public, unguessable
// path) and writes the public URL to genie patients.avatar_url.
router.post("/patient/app/avatar", async (req, res) => {
  try {
    const patient = requirePatient(req, res);
    if (!patient) return;

    const { image_base64, mime } = req.body || {};
    const ext = AVATAR_MIMES[mime];
    if (!image_base64 || !ext) {
      return res.status(400).json({ error: "image_base64 and a jpeg/png/webp mime required" });
    }

    const buffer = Buffer.from(image_base64, "base64");
    if (!buffer.length) return res.status(400).json({ error: "Empty image" });
    if (buffer.length > AVATAR_MAX_BYTES) {
      return res.status(413).json({ error: "Image too large (max 5MB)" });
    }

    const { db, genie } = await resolveGeniePatient(patient);
    if (!db) return res.status(503).json({ error: "App DB not configured" });
    if (!genie) return res.status(404).json({ error: "App profile not found for this account" });

    // FIXED path ("{id}/avatar", no extension — contentType carries the mime):
    // the app derives this URL by convention, so the feature works even before
    // the optional patients.avatar_url column migration is applied.
    const path = `${genie.id}/avatar`;
    const { error: upErr } = await db.storage
      .from(AVATAR_BUCKET)
      .upload(path, buffer, { contentType: mime, upsert: true });
    if (upErr) return res.status(502).json({ error: `Avatar upload failed: ${upErr.message}` });

    const { data: pub } = db.storage.from(AVATAR_BUCKET).getPublicUrl(path);
    const avatarUrl = pub?.publicUrl;
    if (!avatarUrl) return res.status(502).json({ error: "Could not resolve avatar URL" });

    // Best-effort write-through to patients.avatar_url. NON-FATAL: the column
    // only exists once the 2026-06-05_patients_avatar_url.sql migration has
    // been applied; until then the app resolves the conventional URL itself.
    const { error: updErr } = await db
      .from("patients")
      .update({ avatar_url: avatarUrl })
      .eq("id", genie.id);
    if (updErr) {
      console.warn(
        `[PatientApp] avatar_url column write skipped (${updErr.message}) — apply migrations/2026-06-05_patients_avatar_url.sql when convenient`,
      );
    }

    // Best-effort: remove legacy timestamped avatar files for this patient.
    db.storage
      .from(AVATAR_BUCKET)
      .list(genie.id)
      .then(({ data: files }) => {
        const stale = (files || []).map((f) => `${genie.id}/${f.name}`).filter((p) => p !== path);
        if (stale.length) return db.storage.from(AVATAR_BUCKET).remove(stale);
      })
      .catch(() => {});

    // Cache-bust so the fresh image renders immediately in-session (the CDN
    // caches the stable path).
    res.json({ avatar_url: `${avatarUrl}?t=${Date.now()}` });
  } catch (e) {
    handleError(res, e, "Patient avatar upload");
  }
});

// ── POST /patient/app/ensure-scribe-patient ─────────────────────────────────
// Guarantees a hospital (scribe) patient record exists for this app account
// and returns its id — needed before the documents-upload pipeline (which is
// keyed by scribe patient id). Creates a GNI- patient when the phone has no
// hospital record; links + imports app history when it does.
router.post("/patient/app/ensure-scribe-patient", async (req, res) => {
  try {
    const patient = requirePatient(req, res);
    if (!patient) return;

    // Hospital-DB sessions already ARE the scribe patient.
    if (patient.db !== "app") {
      return res.json({ scribe_patient_id: patient.id, created: false });
    }

    const { db, genie } = await resolveGeniePatient(patient);
    if (!db) return res.status(503).json({ error: "App DB not configured" });
    if (!genie) return res.status(404).json({ error: "App profile not found" });

    // Already linked with the canonical numeric scribe id.
    if (genie.gini_patient_id && /^\d+$/.test(genie.gini_patient_id)) {
      return res.json({ scribe_patient_id: Number(genie.gini_patient_id), created: false });
    }

    // Legacy rows store the file_no (e.g. "P_175778") — resolve and normalise.
    if (genie.gini_patient_id) {
      const { rows } = await pool.query(
        `SELECT id FROM patients WHERE UPPER(file_no) = UPPER($1) LIMIT 1`,
        [genie.gini_patient_id],
      );
      if (rows[0]) {
        await db
          .from("patients")
          .update({ gini_patient_id: String(rows[0].id) })
          .eq("id", genie.id);
        return res.json({ scribe_patient_id: rows[0].id, created: false });
      }
    }

    // Not linked yet: variant-tolerant phone lookup picks the hospital record
    // if one exists; otherwise doConvert creates a fresh GNI- patient.
    const scribe = await findScribePatientByPhone(genie.phone || patient.phone);
    const result = await importGenieHistoryToScribePatient(genie, scribe?.id ?? null);
    if (!result.ok) {
      return res.status(500).json({ error: `Could not create hospital record (${result.reason})` });
    }
    console.log(
      `[PatientApp] ensure-scribe-patient: genie ${genie.id} → scribe ${result.scribePatientId}` +
        (scribe ? " (matched existing by phone)" : " (created)"),
    );
    res.json({ scribe_patient_id: result.scribePatientId, created: !scribe });
  } catch (e) {
    handleError(res, e, "Ensure scribe patient");
  }
});

// ── POST /patient/app/link-file-no — auto-link on phone match ONLY ──────────
// The patient types their hospital file number (e.g. P_57830). We link the
// app account to that hospital record ONLY when the hospital record's phone
// matches the verified phone on this session — otherwise anyone could attach
// a stranger's medical record. No match → error, nothing stored.
router.post("/patient/app/link-file-no", async (req, res) => {
  try {
    const patient = requirePatient(req, res);
    if (!patient) return;

    if (patient.db !== "app") {
      return res.status(400).json({ error: "This account is already a hospital account" });
    }

    const fileNo = String(req.body?.file_no || "").trim();
    if (!/^[A-Za-z0-9_-]{3,30}$/.test(fileNo)) {
      return res.status(400).json({ error: "Invalid file number format" });
    }

    const { rows } = await pool.query(
      `SELECT id, name, phone, file_no FROM patients WHERE UPPER(file_no) = UPPER($1) LIMIT 1`,
      [fileNo],
    );
    const scribe = rows[0];
    if (!scribe) {
      return res.status(404).json({ error: "File number not found. Please check and try again." });
    }

    // The security gate: verified app phone must match the hospital record.
    const { hospital: unlinked } = await unlinkedIdsForPhone(patient.phone);
    if (
      !scribe.phone ||
      last10(scribe.phone) !== last10(patient.phone) ||
      unlinked.has(Number(scribe.id))
    ) {
      console.log(
        `[PatientApp] link-file-no REFUSED: ${fileNo} phone mismatch for app patient ${patient.id}`,
      );
      return res.status(403).json({
        error:
          "We couldn't verify this file number against your registered mobile number. Please contact reception.",
      });
    }

    const { db, genie } = await resolveGeniePatient(patient);
    if (!db) return res.status(503).json({ error: "App DB not configured" });
    if (!genie) return res.status(404).json({ error: "App profile not found" });

    // Link + import app history into the verified hospital record.
    const result = await importGenieHistoryToScribePatient(genie, scribe.id);
    if (!result.ok) {
      return res.status(500).json({ error: `Linking failed (${result.reason})` });
    }
    console.log(
      `[PatientApp] link-file-no: genie ${genie.id} linked to scribe ${scribe.id} (${scribe.file_no}) via phone match`,
    );
    res.json({
      linked: true,
      file_no: scribe.file_no,
      patient_name: scribe.name,
      scribe_patient_id: scribe.id,
    });
  } catch (e) {
    handleError(res, e, "Link file number");
  }
});

const GINI_DB_TOKEN_TTL_S = 3600;
const DEV_PATIENTS_PAGE_MAX = 50;
const DEV_PHONES = ["9999999001"];

function isDevPhone(phone) {
  const l10 = last10(phone);
  if (l10.length !== 10) return false;
  return DEV_PHONES.includes(l10);
}

function requireDevPatient(req, res) {
  const patient = requirePatient(req, res);
  if (!patient) return null;
  if (!isDevPhone(patient.phone)) {
    res.status(403).json({ error: "Not allowed" });
    return null;
  }
  return patient;
}

// Dev switcher list. Two independently paged sources, so a short app list
// never stops paging through the long hospital list (and vice-versa):
//   hospital — scribe patients, searched and ordered exactly like /find
//              (GET /api/patients): same match rule, most recent visit first.
//   app      — app-only Genie patients (no real hospital record), the same set
//              the admin "App patients" list shows. Without these, people who
//              only ever used the app could not be picked at all.
// Query: q, offset (hospital), app_offset, limit, only (hospital|app — skip
// the other source).
router.get("/patient/app/dev/patients", async (req, res) => {
  try {
    const patient = requireDevPatient(req, res);
    if (!patient) return;
    const q = String(req.query.q || "").trim();
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    const appOffset = Math.max(0, Number.parseInt(req.query.app_offset, 10) || 0);
    const limit = Math.min(
      DEV_PATIENTS_PAGE_MAX,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 30),
    );

    const only = String(req.query.only || "");
    const none = Promise.resolve({ rows: [], total: 0 });
    const [hospital, app] = await Promise.all([
      only === "app" ? none : devHospitalPatients(q, offset, limit),
      only === "hospital" ? none : devAppOnlyPatients(q, appOffset, limit),
    ]);
    console.log(`[PatientApp] dev patient search by app patient ${patient.id}`);
    res.json({ hospital, app, rows: hospital.rows, total: hospital.total });
  } catch (e) {
    handleError(res, e, "Dev patient search");
  }
});

async function devHospitalPatients(q, offset, limit) {
  const search = await patientSearchCondition(q, 1);
  const where = search ? `WHERE ${search.sql}` : "";
  const params = search ? search.params : [];
  const n = params.length;
  const [{ rows }, { rows: countRows }] = await Promise.all([
    pool.query(
      `SELECT p.id, p.name, p.dob, p.file_no, p.phone,
              (SELECT MAX(visit_date) FROM consultations c WHERE c.patient_id = p.id) AS last_visit
         FROM patients p ${where}
        ORDER BY last_visit DESC NULLS LAST, p.id DESC
        LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...params, limit, offset],
    ),
    pool.query(`SELECT count(*)::int AS total FROM patients p ${where}`, params),
  ]);
  return { rows, total: countRows[0].total };
}

// Genie keeps a few hundred rows; PostgREST caps one response, so read in
// chunks. App-only classification needs the scribe DB, so filtering and
// paging happen here rather than in the Genie query.
const GENIE_CHUNK = 1000;
async function devAppOnlyPatients(q, offset, limit) {
  const db = getGenieDb();
  if (!db) return { rows: [], total: 0, error: "App DB not configured" };
  const safe = q.replace(/[%,()]/g, "");
  const all = [];
  for (let from = 0; ; from += GENIE_CHUNK) {
    let sel = db
      .from("patients")
      .select("id, name, phone, dob, gini_patient_id, created_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + GENIE_CHUNK - 1);
    if (safe) sel = sel.or(`name.ilike.%${safe}%,phone.ilike.%${safe}%`);
    const { data, error } = await sel;
    if (error) throw new Error(`genie: ${error.message}`);
    all.push(...(data || []));
    if (!data || data.length < GENIE_CHUNK) break;
  }
  const isAppOnly = await appOnlyClassifier(all);
  const appOnly = all.filter(isAppOnly);
  return {
    rows: appOnly.slice(offset, offset + limit).map((p) => ({
      id: p.id,
      name: p.name,
      phone: p.phone,
      dob: p.dob,
      gini_patient_id: p.gini_patient_id,
    })),
    total: appOnly.length,
  };
}

async function devPatientId(req, patient) {
  const id = Number.parseInt(req.query.dev_patient_id, 10);
  if (!Number.isInteger(id) || !isDevPhone(patient.phone)) return null;
  const { rows } = await pool.query("SELECT id FROM patients WHERE id = $1", [id]);
  if (!rows.length) return null;
  console.log(`[PatientApp] dev DB token for patient ${id} issued to app patient ${patient.id}`);
  return id;
}

// Hospital patient ids this session may read: its own record plus linked
// family. The dev switcher widens this per request (devPatientId).
async function familyHospitalIds(patient) {
  const linked = await listLinkedPatients("hospital", patient.phone || "");
  const own = patient.db === "hospital" ? [Number(patient.id)] : [];
  return [...new Set([...own, ...linked.map((p) => Number(p.id))])].filter(Number.isInteger);
}

// Conditions, medicines, vitals and labs for one hospital patient, read the
// way the staff website reads them (services/patientApp/clinicalChart.js), so
// the app shows the doctor's numbers instead of its own merge of side tables.
router.get("/patient/app/clinical/:patientId", async (req, res) => {
  try {
    const patient = requirePatient(req, res);
    if (!patient) return;
    const id = Number.parseInt(req.params.patientId, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "Invalid patient id" });

    const allowed =
      (await familyHospitalIds(patient)).includes(id) ||
      (isDevPhone(patient.phone) &&
        (await pool.query("SELECT 1 FROM patients WHERE id = $1", [id])).rowCount > 0);
    if (!allowed) return res.status(403).json({ error: "Not allowed" });
    if (await isPatientBlocked(id)) {
      return res
        .status(403)
        .json({ error: "Your account is not active.", code: "account_blocked" });
    }

    res.json(await patientClinicalChart(id));
  } catch (e) {
    handleError(res, e, "Patient clinical chart");
  }
});

router.get("/patient/app/gini-db-token", async (req, res) => {
  try {
    const patient = requirePatient(req, res);
    if (!patient) return;
    const secret = process.env.SUPABASE_JWT_SECRET;
    if (!secret) return res.status(503).json({ error: "Hospital DB token not configured" });

    if (patient.db === "hospital" && (await isPatientBlocked(patient.id))) {
      return res
        .status(403)
        .json({ error: "Your account is not active.", code: "account_blocked" });
    }

    const dev = await devPatientId(req, patient);
    const ids = [...new Set([...(await familyHospitalIds(patient)), ...(dev ? [dev] : [])])];
    if (!ids.length) return res.json({ enabled: false });

    const token = jwt.sign(
      {
        role: "authenticated",
        aud: "authenticated",
        app_patient_ids: ids,
      },
      secret,
      { expiresIn: GINI_DB_TOKEN_TTL_S },
    );
    res.json({ enabled: true, token, patient_ids: ids, expiresIn: GINI_DB_TOKEN_TTL_S });
  } catch (e) {
    handleError(res, e, "Gini DB token");
  }
});

export default router;
