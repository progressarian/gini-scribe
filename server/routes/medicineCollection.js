// ============================================================================
// Medicine collection (pharmacy fulfillment) — pharmacist marks whether a
// patient collected each prescribed medicine, so doctors/management can see who
// got which meds, with history.
//
// Design: docs/medicines-management/
// Writes guarded by MED_COLLECTION; while GRANT_ALL_CAPABILITIES is true the
// guard is permissive (activates with the role matrix).
// ============================================================================
import { Router } from "express";
import pool from "../config/db.js";
import { handleError } from "../utils/errorHandler.js";
import { validate } from "../middleware/validate.js";
import { requireCapability } from "../middleware/auth.js";
import { CAPABILITIES } from "../../shared/permissions.js";
import { collectionMarkSchema, collectionBulkSchema } from "../schemas/index.js";
// The upsert itself lives in the service so the Gini Flow pharmacy station and
// this page cannot drift into two dispensing records. The journey stamp below
// stays here: it belongs to the OLD flow module, and Gini Flow must not fire it
// (docs/gini-flow/16-PHARMACY-STATION-PLAN.md §11 q4).
import {
  appointmentFor,
  markCollection,
  markCollections,
  today,
} from "../services/medication/collection.js";
import { assertPatientExplained, handoverBlockFor } from "../services/giniflow/pharmacyStation.js";

const router = Router();

function pageOf(query) {
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 25));
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  return { page, limit, offset: (page - 1) * limit };
}

const totalOf = (rows) => rows[0]?.total_count ?? 0;
const withoutTotal = (rows) => rows.map(({ total_count, ...r }) => r);

const canMark = requireCapability(CAPABILITIES.MED_COLLECTION);

// Roll-up status from line counts.
function rollup({ total, given, not_given, partial, pending }) {
  if (total === 0) return "none_prescribed";
  if (pending === total) return "pending";
  if (given === total) return "all";
  if (not_given === total) return "none";
  return "partial";
}

// ── Phase 4: journey integration ────────────────────────────────────────────
// Reflect pharmacy collection on the patient-journey board's Rx station.
// First mark of the day = rx_checkin; once every current med is resolved (no
// pending lines) = rx_checkout. Best-effort: only stamps an EXISTING journey
// row (we never create one — patients not on today's board stay off it), and a
// failure here must never break the collection save (callers wrap in try/catch).
// Returns "stamped" (completed), "in_progress" (checked in, meds pending),
// "no_journey" (no station_tracking row for the appointment), or "no_appt".
async function stampRxJourney(client, patientId, apptId, date, markedBy) {
  if (!apptId) return "no_appt";
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS pending
       FROM medications m
       LEFT JOIN medicine_collections mc
         ON mc.medication_id = m.id AND mc.collected_date = $2::date
      WHERE m.patient_id = $1 AND m.is_active = true AND m.visit_status = 'current'
        AND mc.id IS NULL`,
    [patientId, date],
  );
  const pending = rows[0]?.pending ?? 0;
  const upd = await client.query(
    `UPDATE station_tracking
        SET rx_checkin = COALESCE(rx_checkin, NOW()),
            rx_checkout = CASE WHEN $2 = 0 THEN COALESCE(rx_checkout, NOW()) ELSE rx_checkout END,
            rx_explained_by = COALESCE($3, rx_explained_by),
            updated_at = NOW()
      WHERE appointment_id = $1`,
    [apptId, pending, markedBy],
  );
  if (!upd.rowCount) return "no_journey";
  return pending === 0 ? "stamped" : "in_progress";
}

// ── Worklist: patients prescribed on a date (who should collect) ────────────
router.get("/pharmacy/collection/today", async (req, res) => {
  try {
    const date = req.query.date || today();
    const q = String(req.query.q || "").trim();
    const { page, limit, offset } = pageOf(req.query);
    const { rows } = await pool.query(
      `SELECT p.id AS patient_id, p.name AS patient_name, p.file_no, p.phone,
              a.id AS appointment_id, a.doctor_name,
              COUNT(m.*)::int AS total,
              COUNT(mc.*) FILTER (WHERE mc.status='given')::int     AS given,
              COUNT(mc.*) FILTER (WHERE mc.status='not_given')::int AS not_given,
              COUNT(mc.*) FILTER (WHERE mc.status='partial')::int   AS partial,
              COUNT(m.*) FILTER (WHERE mc.id IS NULL)::int          AS pending,
              COUNT(*) OVER ()::int AS total_count
         FROM medications m
         JOIN patients p ON p.id = m.patient_id
         LEFT JOIN LATERAL (
           SELECT a2.id, a2.doctor_name
             FROM appointments a2
            WHERE a2.patient_id = p.id AND a2.appointment_date = $1::date
            ORDER BY (LOWER(COALESCE(a2.status, '')) = 'cancelled'), a2.created_at DESC
            LIMIT 1
         ) a ON TRUE
         LEFT JOIN medicine_collections mc
           ON mc.medication_id = m.id AND mc.collected_date = $1::date
        WHERE m.is_active AND m.visit_status = 'current'
          AND m.last_prescribed_date = $1::date
          AND ($2::text = '' OR p.name ILIKE '%' || $2 || '%' OR p.file_no ILIKE '%' || $2 || '%')
        GROUP BY p.id, p.name, p.file_no, p.phone, a.id, a.doctor_name
        ORDER BY p.name, p.id
        LIMIT $3 OFFSET $4`,
      [date, q, limit, offset],
    );
    const patients = withoutTotal(rows).map((r) => ({ ...r, status: rollup(r) }));
    res.json({ date, total: totalOf(rows), page, limit, count: patients.length, patients });
  } catch (e) {
    handleError(res, e, "Collection worklist");
  }
});

// ── A patient's current meds + each one's collection status for a date ──────
router.get("/patients/:id/collection", async (req, res) => {
  try {
    const date = req.query.date || today();
    const all = req.query.all === "1"; // include all active meds, not just current
    const { rows } = await pool.query(
      `SELECT m.id AS medication_id, m.name, m.pharmacy_match, m.composition,
              m.dose, m.frequency, m.timing, m.when_to_take, m.med_group, m.sort_order,
              mc.id AS collection_id, mc.status, mc.reason, mc.qty_note,
              mc.marked_by, mc.marked_at
         FROM medications m
         LEFT JOIN medicine_collections mc
           ON mc.medication_id = m.id AND mc.collected_date = $2::date
        WHERE m.patient_id = $1 AND m.is_active = true
          ${all ? "" : "AND m.visit_status = 'current'"}
        ORDER BY m.med_group NULLS LAST, m.sort_order, m.name`,
      [req.params.id, date],
    );
    res.json({
      patient_id: Number(req.params.id),
      date,
      blocked_reason: await handoverBlockFor(pool, req.params.id, date),
      medicines: rows,
    });
  } catch (e) {
    handleError(res, e, "Patient collection");
  }
});

// ── Mark ONE medicine (upsert on medication_id + date) ──────────────────────
router.post(
  "/medications/:id/collection",
  canMark,
  validate(collectionMarkSchema),
  async (req, res) => {
    const client = await pool.connect();
    try {
      const medicationId = parseInt(req.params.id, 10);
      const { status, reason, qty_note } = req.body;
      const date = req.body.date || today();

      const med = await client.query("SELECT patient_id FROM medications WHERE id=$1", [
        medicationId,
      ]);
      if (!med.rows.length) return res.status(404).json({ error: "Medication not found" });
      const patientId = med.rows[0].patient_id;
      await assertPatientExplained(client, patientId, date);
      const apptId = req.body.appointment_id || (await appointmentFor(client, patientId, date));

      const row = await markCollection(client, {
        medicationId,
        patientId,
        appointmentId: apptId,
        date,
        status,
        reason,
        qtyNote: qty_note,
        markedBy: req.doctor?.doctor_name || null,
      });
      let journey = "skipped";
      try {
        journey = await stampRxJourney(client, patientId, apptId, date, req.doctor?.doctor_name);
      } catch (je) {
        console.warn("rx journey stamp failed:", je.message);
      }
      res.status(201).json({ ...row, journey });
    } catch (e) {
      handleError(res, e, "Mark collection");
    } finally {
      client.release();
    }
  },
);

// ── Mark MANY meds for a patient in one call ────────────────────────────────
router.post(
  "/patients/:id/collection/bulk",
  canMark,
  validate(collectionBulkSchema),
  async (req, res) => {
    const client = await pool.connect();
    try {
      const patientId = parseInt(req.params.id, 10);
      const date = req.body.date || today();
      await assertPatientExplained(client, patientId, date);
      const apptId = await appointmentFor(client, patientId, date);
      const markedBy = req.doctor?.doctor_name || null;

      await client.query("BEGIN");
      await markCollections(client, {
        patientId,
        appointmentId: apptId,
        date,
        items: req.body.items,
        markedBy,
      });
      let journey = "skipped";
      try {
        journey = await stampRxJourney(client, patientId, apptId, date, markedBy);
      } catch (je) {
        console.warn("rx journey stamp failed:", je.message);
      }
      await client.query("COMMIT");
      res.json({ ok: true, count: req.body.items.length, date, journey });
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      handleError(res, e, "Bulk collection");
    } finally {
      client.release();
    }
  },
);

// ── Report: per patient-day collection summary (doctors / management) ───────
router.get("/pharmacy/collection/report", async (req, res) => {
  try {
    const from = req.query.from || today();
    const to = req.query.to || from;
    const doctor = req.query.doctor ? `%${req.query.doctor}%` : null;
    const statusFilter = req.query.status || "";
    const { page, limit, offset } = pageOf(req.query);

    const { rows } = await pool.query(
      `WITH summary AS (
         SELECT mc.patient_id, p.name AS patient_name, p.file_no,
                mc.collected_date::text AS collected_date,
                a.doctor_name,
                COUNT(*)::int                                        AS lines,
                COUNT(*) FILTER (WHERE mc.status='given')::int       AS given,
                COUNT(*) FILTER (WHERE mc.status='not_given')::int   AS not_given,
                COUNT(*) FILTER (WHERE mc.status='partial')::int     AS partial
           FROM medicine_collections mc
           JOIN patients p ON p.id = mc.patient_id
           LEFT JOIN appointments a ON a.id = COALESCE(
              mc.appointment_id,
              (SELECT id FROM appointments a2
                WHERE a2.patient_id = mc.patient_id AND a2.appointment_date = mc.collected_date
                ORDER BY created_at DESC LIMIT 1))
          WHERE mc.collected_date BETWEEN $1 AND $2
            AND ($3::text IS NULL OR a.doctor_name ILIKE $3)
          GROUP BY mc.patient_id, p.name, p.file_no, mc.collected_date, a.doctor_name
       ), rolled AS (
         SELECT s.*,
                CASE WHEN given = lines THEN 'all'
                     WHEN not_given = lines THEN 'none'
                     ELSE 'partial' END AS status
           FROM summary s
       )
       SELECT *, COUNT(*) OVER ()::int AS total_count
         FROM rolled
        WHERE ($4::text = '' OR status = $4)
        ORDER BY collected_date DESC, patient_name, patient_id
        LIMIT $5 OFFSET $6`,
      [from, to, doctor, statusFilter, limit, offset],
    );

    const out = withoutTotal(rows);
    res.json({ from, to, total: totalOf(rows), page, limit, count: out.length, rows: out });
  } catch (e) {
    handleError(res, e, "Collection report");
  }
});

// ── Not-collected worklist (clinically important follow-ups) ────────────────
router.get("/pharmacy/collection/not-collected", async (req, res) => {
  try {
    const from = req.query.from || today();
    const to = req.query.to || from;
    const { page, limit, offset } = pageOf(req.query);
    const { rows } = await pool.query(
      `SELECT mc.id, mc.collected_date::text AS collected_date, mc.reason, mc.qty_note,
              mc.marked_by, p.id AS patient_id, p.name AS patient_name, p.file_no, p.phone,
              m.name AS medicine, m.pharmacy_match, m.dose, m.frequency,
              COUNT(*) OVER ()::int AS total_count
         FROM medicine_collections mc
         JOIN patients p ON p.id = mc.patient_id
         JOIN medications m ON m.id = mc.medication_id
        WHERE mc.status='not_given' AND mc.collected_date BETWEEN $1 AND $2
        ORDER BY mc.collected_date DESC, p.name, mc.id
        LIMIT $3 OFFSET $4`,
      [from, to, limit, offset],
    );
    const out = withoutTotal(rows);
    res.json({ from, to, total: totalOf(rows), page, limit, count: out.length, rows: out });
  } catch (e) {
    handleError(res, e, "Not-collected list");
  }
});

// ── A patient's full collection history (all dates) ─────────────────────────
router.get("/patients/:id/collection/history", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT mc.id, mc.collected_date, mc.status, mc.reason, mc.qty_note,
              mc.marked_by, mc.marked_at, m.name AS medicine, m.dose, m.frequency
         FROM medicine_collections mc
         JOIN medications m ON m.id = mc.medication_id
        WHERE mc.patient_id = $1
        ORDER BY mc.collected_date DESC, m.name`,
      [req.params.id],
    );
    res.json({ patient_id: Number(req.params.id), history: rows });
  } catch (e) {
    handleError(res, e, "Collection history");
  }
});

export default router;
