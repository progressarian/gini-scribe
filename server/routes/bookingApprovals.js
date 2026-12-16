import { Router } from "express";
import pool from "../config/db.js";
import { handleError } from "../utils/errorHandler.js";
import { approvalsReady } from "../services/slots/approvalStore.js";
import { slotOfAppointment } from "../services/slots/capacityGuard.js";
import { myDecidedRequests } from "../services/slots/approvalDecisions.js";

const router = Router();

router.get("/booking-approvals/latest", async (req, res) => {
  try {
    const ids = String(req.query.ids || "")
      .split(",")
      .map((v) => parseInt(v, 10))
      .filter(Number.isInteger)
      .slice(0, 500);
    if (!ids.length || !(await approvalsReady())) return res.json([]);
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (appointment_id) appointment_id, status, patient_type, slot_label,
              limit_at_request AS limit, reason, doctor_id, appointment_date::text AS date,
              to_jsonb(booking_approvals)->>'request_reason' AS request_reason
         FROM booking_approvals
        WHERE appointment_id = ANY($1::int[]) AND status <> 'withdrawn'
        ORDER BY appointment_id, id DESC`,
      [ids],
    );
    const stillHolds = async (a) =>
      a.status === "rejected" ||
      (await slotOfAppointment(a.appointment_id, a.doctor_id, a.date)) === a.slot_label;
    const held = await Promise.all(rows.map(stillHolds));
    res.json(rows.filter((_, i) => held[i]).map(({ doctor_id: _doctor, date: _date, ...a }) => a));
  } catch (e) {
    handleError(res, e, "Booking approvals");
  }
});

router.get("/booking-approvals/mine", async (req, res) => {
  try {
    res.json(await myDecidedRequests(req.doctor?.doctor_id));
  } catch (e) {
    handleError(res, e, "My booking requests");
  }
});

export default router;
