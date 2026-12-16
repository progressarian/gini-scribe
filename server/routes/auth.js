import { Router } from "express";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import pool from "../config/db.js";
import { dbUrl, needsSsl } from "../config/db.js";
import { handleError } from "../utils/errorHandler.js";
import { validate } from "../middleware/validate.js";
import {
  doctorPinResetSchema,
  doctorRemovalSchema,
  loginSchema,
  refreshTokenSchema,
} from "../schemas/index.js";
import { resetDoctorPin } from "../services/doctorPin.js";
import { loginLimiter, pinAccountLimiter } from "../middleware/rateLimit.js";
import { requireCapability } from "../middleware/auth.js";
import { CAPABILITIES, normalizeRole, ROLES } from "../../shared/permissions.js";
import { assistedDoctorOf, clearAssistedCache, hasRxMos } from "../services/assistedDoctor.js";
import { columnReady } from "../services/slots/readiness.js";
import { queueStatus } from "../services/jobs/system.js";
import {
  issueDoctorRefreshToken,
  lookupRefreshToken,
  revokeFamily,
  revokeToken,
  rotateRefreshToken,
  ttlToMs,
} from "../services/refreshTokens.js";
import {
  listRemovedDoctors,
  removalPreview,
  removeDoctor,
  restoreDoctor,
} from "../services/doctorRemoval.js";

if (!process.env.JWT_SECRET) {
  throw new Error(
    "JWT_SECRET is not set — a random per-process secret would silently invalidate every session on restart",
  );
}
const JWT_SECRET = process.env.JWT_SECRET;
// Access tokens are short-lived; a refresh token (server/services/refreshTokens.js)
// silently renews them without forcing re-login. See docs/ACCESS_REFRESH_TOKEN_AUTH_PLAN.md.
const JWT_EXPIRES_IN = process.env.JWT_ACCESS_EXPIRES_IN || "15m";

const router = Router();

// Health check
router.get("/health", async (_, res) => {
  const info = {
    status: "ok",
    service: "gini-scribe-api",
    hasDbUrl: !!dbUrl,
    dbHost: dbUrl ? new URL(dbUrl).hostname : null,
    dbPort: dbUrl ? new URL(dbUrl).port : null,
    sslEnabled: needsSsl,
  };
  try {
    const r = await pool.query("SELECT NOW()");
    res.json({ ...info, db: "connected", time: r.rows[0].now, queue: await queueStatus() });
  } catch (e) {
    res.json({ ...info, db: "error", queue: await queueStatus() });
  }
});

// HEIC conversion placeholder
router.post("/convert-heic", async (req, res) => {
  res.status(400).json({
    error:
      "HEIC not supported. Please change iPhone settings: Settings → Camera → Formats → Most Compatible",
  });
});

// Get all active doctors (for login screen)
router.get("/doctors", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, name, short_name, specialty, qualification, role, is_chief, vitals_rest, chief_step, direct_consult, COALESCE((to_jsonb(doctors)->>'can_assign_calls')::boolean, FALSE) AS can_assign_calls, COALESCE((to_jsonb(doctors)->>'can_assign_slots')::boolean, FALSE) AS can_assign_slots, COALESCE((to_jsonb(doctors)->>'slot_booking')::boolean, FALSE) AS slot_booking, COALESCE((to_jsonb(doctors)->>'token_queue')::boolean, FALSE) AS token_queue, COALESCE((to_jsonb(doctors)->>'new_patient_workup')::boolean, FALSE) AS new_patient_workup, COALESCE((to_jsonb(doctors)->>'rx_hide_history')::boolean, FALSE) AS rx_hide_history, COALESCE((to_jsonb(doctors)->>'tests_optional')::boolean, TRUE) AS tests_optional, (to_jsonb(doctors)->>'assists_doctor_id')::int AS assists_doctor_id FROM doctors WHERE is_active=true ORDER BY role, name",
    );
    res.json(result.rows);
  } catch (e) {
    console.error("Doctors fetch error:", e.message);
    res.json([]);
  }
});

// Login with PIN (bcrypt) — rate limited: 5 failed attempts per 15 min per IP
const loginGuards = [loginLimiter, pinAccountLimiter];

router.post("/auth/login", loginGuards, validate(loginSchema), async (req, res) => {
  try {
    const { doctor_id, pin } = req.body;
    const doc = await pool.query("SELECT * FROM doctors WHERE id=$1 AND is_active=true", [
      doctor_id,
    ]);
    if (doc.rows.length === 0) return res.status(401).json({ error: "Invalid PIN" });

    const doctor = doc.rows[0];
    // Support both bcrypt hash and legacy plain-text pin
    let pinValid = false;
    if (doctor.pin && doctor.pin.startsWith("$2")) {
      pinValid = await bcrypt.compare(pin, doctor.pin);
    } else {
      pinValid = doctor.pin === pin;
    }
    if (!pinValid) return res.status(401).json({ error: "Invalid PIN" });

    const jti = crypto.randomBytes(16).toString("hex");

    const token = jwt.sign(
      {
        doctor_id: doctor.id,
        doctor_name: doctor.name,
        short_name: doctor.short_name,
        specialty: doctor.specialty,
        role: doctor.role,
        jti,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN },
    );

    // Store jti in auth_sessions for revocation support on logout. expires_at
    // matches the access token's own TTL — the JWT's exp claim is the real
    // gate, this just keeps the table from holding stale rows for longer
    // than the token they guard is even valid.
    await pool.query(
      "INSERT INTO auth_sessions (doctor_id, token, expires_at) VALUES ($1, $2, $3)",
      [doctor_id, jti, new Date(Date.now() + ttlToMs(JWT_EXPIRES_IN))],
    );

    const refresh_token = await issueDoctorRefreshToken(doctor_id, {
      userAgent: req.headers["user-agent"],
      ip: req.ip,
    });

    // Audit
    await pool.query(
      "INSERT INTO audit_log (doctor_id, action, details) VALUES ($1, 'login', $2)",
      [doctor_id, JSON.stringify({ ip: req.ip })],
    );

    // `token` kept alongside `access_token` for one deploy cycle so a tab
    // still open on the old client code doesn't break — see rollout plan.
    res.json({
      token,
      access_token: token,
      refresh_token,
      expires_in: Math.floor(ttlToMs(JWT_EXPIRES_IN) / 1000),
      doctor: {
        ...withoutPin(doctor),
        assists: await assistsOf(doctor),
        has_rx_mos: await rxMosOf(doctor),
      },
    });
  } catch (e) {
    console.error("Login error:", e?.message, e?.code || "", e?.stack || "");
    res.status(500).json({
      error:
        "Unable to sign in right now. Please try again. If it keeps failing, contact an administrator.",
    });
  }
});

// Refresh — exchange a still-valid refresh token for a new access+refresh
// pair. Rotates on every use; reusing an already-rotated token revokes the
// whole rotation family and forces a full re-login (signature of a stolen
// token in play). See docs/ACCESS_REFRESH_TOKEN_AUTH_PLAN.md §4b.
router.post("/auth/refresh", loginLimiter, validate(refreshTokenSchema), async (req, res) => {
  try {
    const { refresh_token } = req.body;
    const result = await lookupRefreshToken(refresh_token);

    if (!result.ok) {
      if (result.reason === "reused") {
        await revokeFamily(result.row.family_id);
        // A rotated-out token reused long after the fact (not the brief
        // legitimate-race grace window — see refreshTokens.js) is the
        // signature of a stolen refresh token. Killing the family stops it
        // minting any MORE access tokens, but doesn't touch one already
        // live — pull those too instead of leaving up to 15 minutes of
        // access on the table.
        await pool
          .query("DELETE FROM auth_sessions WHERE doctor_id=$1", [result.row.doctor_id])
          .catch(() => {});
      }
      return res
        .status(401)
        .json({ error: "Refresh token invalid or expired", code: "refresh_invalid" });
    }
    if (result.row.kind !== "doctor") {
      return res
        .status(401)
        .json({ error: "Refresh token invalid or expired", code: "refresh_invalid" });
    }

    const doc = await pool.query("SELECT * FROM doctors WHERE id=$1 AND is_active=true", [
      result.row.doctor_id,
    ]);
    if (doc.rows.length === 0) {
      await revokeFamily(result.row.family_id);
      return res.status(401).json({ error: "Account inactive", code: "refresh_invalid" });
    }
    const doctor = doc.rows[0];

    const jti = crypto.randomBytes(16).toString("hex");
    const access_token = jwt.sign(
      {
        doctor_id: doctor.id,
        doctor_name: doctor.name,
        short_name: doctor.short_name,
        specialty: doctor.specialty,
        role: doctor.role,
        jti,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN },
    );
    await pool.query(
      "INSERT INTO auth_sessions (doctor_id, token, expires_at) VALUES ($1, $2, $3)",
      [doctor.id, jti, new Date(Date.now() + ttlToMs(JWT_EXPIRES_IN))],
    );

    const new_refresh_token = await rotateRefreshToken(result.row);

    res.json({
      access_token,
      refresh_token: new_refresh_token,
      expires_in: Math.floor(ttlToMs(JWT_EXPIRES_IN) / 1000),
    });
  } catch (e) {
    handleError(res, e, "Refresh");
  }
});

// Logout — revoke the JWT by removing its jti from auth_sessions, and revoke
// the whole refresh-token family so a stolen refresh token dies with it too.
router.post("/auth/logout", async (req, res) => {
  if (req.doctor?.jti) {
    await pool.query("DELETE FROM auth_sessions WHERE token=$1", [req.doctor.jti]).catch(() => {});
  }
  if (req.body?.refresh_token) {
    const result = await lookupRefreshToken(req.body.refresh_token).catch(() => null);
    if (result?.row) await revokeFamily(result.row.family_id).catch(() => {});
    else await revokeToken(req.body.refresh_token).catch(() => {});
  }
  res.json({ ok: true });
});

// Check session — always fetch fresh doctor data from DB
const withoutPin = ({ pin, ...doctor }) => doctor;

const assistsOf = (doctor) =>
  normalizeRole(doctor.role) === ROLES.RX_MO ? assistedDoctorOf(doctor.id) : null;

const rxMosOf = async (doctor) =>
  normalizeRole(doctor.role) === ROLES.CONSULTANT ? hasRxMos(doctor.id) : false;

router.get("/auth/me", async (req, res) => {
  if (!req.doctor) return res.json({ authenticated: false });
  try {
    const result = await pool.query(
      "SELECT id, name, short_name, specialty, qualification, role, COALESCE((to_jsonb(doctors)->>'can_assign_calls')::boolean, FALSE) AS can_assign_calls, COALESCE((to_jsonb(doctors)->>'can_assign_slots')::boolean, FALSE) AS can_assign_slots FROM doctors WHERE id=$1 AND is_active=true",
      [req.doctor.doctor_id],
    );
    if (result.rows.length === 0) return res.json({ authenticated: false });
    const doctor = result.rows[0];
    res.json({
      authenticated: true,
      doctor: { ...doctor, assists: await assistsOf(doctor), has_rx_mos: await rxMosOf(doctor) },
    });
  } catch (e) {
    handleError(res, e, "Session check");
  }
});

// Create a new doctor (with bcrypt-hashed PIN). Admin-only — note GET /doctors
// stays public (login dropdown) but this POST shares the path, so it's guarded
// per-route rather than via the prefix map.
const assistTarget = async (id) => {
  if (!Number.isInteger(id) || id <= 0) return null;
  const { rows } = await pool.query(
    `SELECT id FROM doctors WHERE id = $1 AND is_active AND lower(role) = 'consultant'`,
    [id],
  );
  return rows[0]?.id ?? null;
};

const ASSIST_REQUIRED = "Choose the consultant this MO writes prescriptions for";

router.post("/doctors", requireCapability(CAPABILITIES.ADMIN), async (req, res) => {
  try {
    const { name, short_name, specialty, pin, phone, license_no } = req.body;
    if (!name || !pin) return res.status(400).json({ error: "Name and PIN are required" });
    const role = typeof req.body.role === "string" ? req.body.role.trim().toLowerCase() : "";
    if (role && normalizeRole(role) !== role)
      return res.status(400).json({ error: `Unknown role: ${req.body.role}` });

    const rxMo = role === ROLES.RX_MO;
    if (rxMo && !(await assistsReady())) return res.status(409).json({ error: WORKUP_MIGRATION });
    const assists = rxMo ? await assistTarget(Number(req.body.assists_doctor_id)) : null;
    if (rxMo && !assists) return res.status(400).json({ error: ASSIST_REQUIRED });

    const pinHash = await bcrypt.hash(pin, 10);
    const result = await pool.query(
      `INSERT INTO doctors (name, short_name, specialty, role, pin, phone, license_no${rxMo ? ", assists_doctor_id" : ""})
       VALUES ($1,$2,$3,$4,$5,$6,$7${rxMo ? ",$8" : ""})
       RETURNING id, name, short_name, specialty, role`,
      [
        name,
        short_name || null,
        specialty || null,
        role || "mo",
        pinHash,
        phone || null,
        license_no || null,
        ...(rxMo ? [assists] : []),
      ],
    );
    clearAssistedCache();
    res.json(result.rows[0]);
  } catch (e) {
    handleError(res, e, "Create doctor");
  }
});

// Update editable doctor fields — the chief designation and the qualification
// printed on the letterhead. Admin-only. Fields absent from the body are left
// alone, so the Chief toggle and the qualification box save independently.
const slotBookingReady = columnReady("doctors", "slot_booking");
const assistsReady = columnReady("doctors", "assists_doctor_id");
const slotAccessReady = columnReady("doctors", "can_assign_slots");
const tokenQueueReady = columnReady("doctors", "token_queue");
const hideHistoryReady = columnReady("doctors", "rx_hide_history");
const WORKUP_MIGRATION =
  "The History & Examination settings need a database update first. Ask an administrator to run the new-patient workup migration.";

router.get("/doctors/:id/letterhead", requireCapability(CAPABILITIES.ADMIN), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT qualification, license_no FROM doctors WHERE id = $1`,
      [Number(req.params.id) || 0],
    );
    if (!rows.length) return res.status(404).json({ error: "Doctor not found" });
    res.json(rows[0]);
  } catch (e) {
    handleError(res, e, "Doctor letterhead");
  }
});

router.patch("/doctors/:id", requireCapability(CAPABILITIES.ADMIN), async (req, res) => {
  try {
    const {
      is_chief,
      qualification,
      vitals_rest,
      chief_step,
      token_queue,
      direct_consult,
      tests_optional,
      can_assign_calls,
      can_assign_slots,
      slot_booking,
      new_patient_workup,
      rx_hide_history,
      assists_doctor_id,
      license_no,
    } = req.body || {};
    const sets = [];
    const params = [req.params.id];

    if (is_chief !== undefined) {
      if (typeof is_chief !== "boolean") {
        return res.status(400).json({ error: "is_chief must be a boolean" });
      }
      params.push(is_chief);
      sets.push(`is_chief=$${params.length}`);
    }

    if (vitals_rest !== undefined) {
      if (typeof vitals_rest !== "boolean") {
        return res.status(400).json({ error: "vitals_rest must be a boolean" });
      }
      params.push(vitals_rest);
      sets.push(`vitals_rest=$${params.length}`);
    }

    if (chief_step !== undefined) {
      if (typeof chief_step !== "boolean") {
        return res.status(400).json({ error: "chief_step must be a boolean" });
      }
      params.push(chief_step);
      sets.push(`chief_step=$${params.length}`);
    }

    if (token_queue !== undefined) {
      if (typeof token_queue !== "boolean") {
        return res.status(400).json({ error: "token_queue must be a boolean" });
      }
      if (!(await tokenQueueReady()))
        return res.status(409).json({
          error:
            "The token queue needs a database update first. Ask an administrator to run the token queue migration.",
        });
      params.push(token_queue);
      sets.push(`token_queue=$${params.length}`);
    }

    if (direct_consult !== undefined) {
      if (typeof direct_consult !== "boolean") {
        return res.status(400).json({ error: "direct_consult must be a boolean" });
      }
      params.push(direct_consult);
      sets.push(`direct_consult=$${params.length}`);
    }

    if (tests_optional !== undefined) {
      if (typeof tests_optional !== "boolean") {
        return res.status(400).json({ error: "tests_optional must be a boolean" });
      }
      params.push(tests_optional);
      sets.push(`tests_optional=$${params.length}`);
    }

    if (can_assign_calls !== undefined) {
      if (typeof can_assign_calls !== "boolean") {
        return res.status(400).json({ error: "can_assign_calls must be a boolean" });
      }
      params.push(can_assign_calls);
      sets.push(`can_assign_calls=$${params.length}`);
    }

    if (can_assign_slots !== undefined) {
      if (typeof can_assign_slots !== "boolean") {
        return res.status(400).json({ error: "can_assign_slots must be a boolean" });
      }
      if (!(await slotAccessReady()))
        return res.status(409).json({
          error:
            "Time slot access needs a database update first. Ask an administrator to run the time slot access migration.",
        });
      params.push(can_assign_slots);
      sets.push(`can_assign_slots=$${params.length}`);
    }

    if (slot_booking !== undefined) {
      if (typeof slot_booking !== "boolean") {
        return res.status(400).json({ error: "slot_booking must be a boolean" });
      }
      if (!(await slotBookingReady()))
        return res.status(409).json({
          error:
            "Slot doctors need a database update first. Ask an administrator to run the slot doctors migration.",
        });
      params.push(slot_booking);
      sets.push(`slot_booking=$${params.length}`);
    }

    if (
      (new_patient_workup !== undefined || assists_doctor_id !== undefined) &&
      !(await assistsReady())
    )
      return res.status(409).json({ error: WORKUP_MIGRATION });

    if (new_patient_workup !== undefined) {
      if (typeof new_patient_workup !== "boolean") {
        return res.status(400).json({ error: "new_patient_workup must be a boolean" });
      }
      params.push(new_patient_workup);
      sets.push(`new_patient_workup=$${params.length}`);
    }

    if (rx_hide_history !== undefined) {
      if (typeof rx_hide_history !== "boolean") {
        return res.status(400).json({ error: "rx_hide_history must be a boolean" });
      }
      if (!(await hideHistoryReady()))
        return res.status(409).json({
          error:
            "Leaving history off the prescription needs a database update first. Ask an administrator to run the prescription history migration.",
        });
      params.push(rx_hide_history);
      sets.push(`rx_hide_history=$${params.length}`);
    }

    if (assists_doctor_id !== undefined) {
      const { rows } = await pool.query(`SELECT role FROM doctors WHERE id = $1`, [req.params.id]);
      if (normalizeRole(rows[0]?.role) !== ROLES.RX_MO)
        return res
          .status(400)
          .json({ error: "Only an MO — prescriptions login assists a consultant" });
      const assists = await assistTarget(Number(assists_doctor_id));
      if (!assists) return res.status(400).json({ error: ASSIST_REQUIRED });
      params.push(assists);
      sets.push(`assists_doctor_id=$${params.length}`);
    }

    if (qualification !== undefined) {
      if (qualification !== null && typeof qualification !== "string") {
        return res.status(400).json({ error: "qualification must be a string" });
      }
      const q = String(qualification ?? "")
        .trim()
        .slice(0, 120);
      params.push(q || null);
      sets.push(`qualification=$${params.length}`);
    }

    if (license_no !== undefined) {
      if (license_no !== null && typeof license_no !== "string") {
        return res.status(400).json({ error: "license_no must be a string" });
      }
      const registration = String(license_no ?? "").trim();
      if (registration.length > 50) {
        return res.status(400).json({ error: "Keep the registration number under 50 characters" });
      }
      params.push(registration || null);
      sets.push(`license_no=$${params.length}`);
    }

    if (!sets.length) return res.status(400).json({ error: "Nothing to update" });

    const r = await pool.query(
      `UPDATE doctors SET ${sets.join(", ")} WHERE id=$1
        RETURNING id, name, short_name, is_chief, qualification, vitals_rest, chief_step, direct_consult, can_assign_calls,
                  COALESCE((to_jsonb(doctors)->>'can_assign_slots')::boolean, FALSE) AS can_assign_slots,
                  COALESCE((to_jsonb(doctors)->>'token_queue')::boolean, FALSE) AS token_queue,
                  COALESCE((to_jsonb(doctors)->>'new_patient_workup')::boolean, FALSE) AS new_patient_workup,
                  COALESCE((to_jsonb(doctors)->>'rx_hide_history')::boolean, FALSE) AS rx_hide_history,
                  COALESCE((to_jsonb(doctors)->>'tests_optional')::boolean, TRUE) AS tests_optional,
                  (to_jsonb(doctors)->>'assists_doctor_id')::int AS assists_doctor_id`,
      params,
    );
    if (!r.rows.length) return res.status(404).json({ error: "Doctor not found" });
    clearAssistedCache();
    res.json(r.rows[0]);
  } catch (e) {
    handleError(res, e, "Update doctor");
  }
});

const admin = requireCapability(CAPABILITIES.ADMIN);

const removalCtx = (req) => ({ actorId: req.doctor.doctor_id, ip: req.ip, role: req.doctor.role });

const sendRemoval = (label, work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    handleError(res, e, label);
  }
};

router.get(
  "/doctors/removed",
  admin,
  sendRemoval("Removed doctors", () => listRemovedDoctors()),
);

router.get(
  "/doctors/:id/removal",
  admin,
  sendRemoval("Doctor removal preview", (req) => removalPreview(req.params.id)),
);

router.post(
  "/doctors/:id/removal",
  admin,
  validate(doctorRemovalSchema),
  sendRemoval("Delete doctor", (req) => removeDoctor(req.params.id, req.body, removalCtx(req))),
);

router.delete(
  "/doctors/:id/removal",
  admin,
  sendRemoval("Restore doctor", (req) => restoreDoctor(req.params.id, removalCtx(req))),
);

router.put(
  "/doctors/:id/pin",
  admin,
  validate(doctorPinResetSchema),
  sendRemoval("Reset PIN", (req) => resetDoctorPin(req.params.id, req.body, removalCtx(req))),
);

export default router;
