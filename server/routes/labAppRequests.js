// Lab room → Requests: lab tests patients booked in the app, with the day they
// picked. Approving a home collection puts the patient on the lab's home plan
// (Lab room → Home), which is built from /ghm bookings marked home collection:
//   - order made for a booked visit → that booking is marked home collection;
//   - otherwise → an Investigation booking is made for the day, the way the
//     desk books lab-only home visits.
// Either way the booking's home collection date is set to the approved day.
// Both go through the /ghm handlers as "<staff> (app request)", so /ghm keeps
// its own checks and change log. Hospital collection is approved as it stands.
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { runHandler } from "../utils/runHandler.js";
import { asApp, ghmRefusal } from "../utils/ghmAsApp.js";
import { validate } from "../middleware/validate.js";
import { actorOf } from "../services/appointmentHistory.js";
import { fromAppActor } from "../services/patientApp/dateRequests.js";
import { setCollectionDate } from "../services/giniflow/homeCollectionPlan.js";
import { withHomeCollectionRoom } from "../services/giniflow/homeCollectionLoad.js";
import pool from "../config/db.js";
import { CAPABILITIES as CAP, hasCapability } from "../../shared/permissions.js";
import { indiaToday } from "../services/billing/categoryResolver.js";
import { createGhmAppointment, patchGhmAppointment } from "./ghm-appointments.js";
import { labAppApproveSchema, serviceDecisionSchema } from "../schemas/index.js";
import {
  addressOf,
  checkApprovedDate,
  claimApprove,
  labAppRequest,
  listLabAppRequests,
  rejectLabAppRequest,
  releaseApprove,
  settleApproved,
} from "../services/patientApp/labAppRequests.js";
import { notifyLabApproved, notifyLabRejected } from "../services/patientApp/labNotice.js";

const router = Router();

// Lab-only home visits on /ghm are booked under this name by the desk today
// (Investigation, home collection), so app bookings sit alongside them.
const LAB_BOOKING_DOCTOR = "Dr. Hospital Admin";

const sendError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message, code: e.code || null })
    : handleError(res, e, label);

const positiveId = (value) => {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const decidesAllLab = (doctor) => hasCapability(doctor, CAP.APP_DATE_LAB_DECIDE);

function assertDecides(doctor, request) {
  if (request.collection_type === "home" || decidesAllLab(doctor)) return;
  throw Object.assign(new Error("This request is answered by the lab team."), { status: 403 });
}

const testsOf = (r) => (r.test_names || []).join(", ");

// The visit the order was made for still counts only while it is on the books
// and not yet past; an old or cancelled one gets a fresh lab booking instead.
const liveVisit = (r) =>
  r.appointment_id && r.visit_status !== "cancelled" && r.visit_day && r.visit_day >= indiaToday();

async function placeHomeVisit(req, r, date, allowDuplicate) {
  const address = addressOf(r);
  if (liveVisit(r)) {
    await runHandler(
      patchGhmAppointment,
      asApp(
        req,
        { id: String(r.appointment_id) },
        { home_collection: true, ...(address ? { address } : {}) },
      ),
    );
    return r.appointment_id;
  }
  const actor = fromAppActor(actorOf(req));
  const booking = await runHandler(
    createGhmAppointment,
    asApp(
      req,
      {},
      {
        patient_name: r.patient_name,
        file_no: r.file_no || undefined,
        phone: r.phone || undefined,
        doctor_name: LAB_BOOKING_DOCTOR,
        appointment_date: date,
        time_slot: null,
        visit_type: "Investigation",
        appointment_type: "Physical",
        booking_source: "App",
        booked_by_name: actor.name,
        notes: `App lab order: ${testsOf(r)}`,
        home_collection: true,
        ...(address ? { address } : {}),
        allow_duplicate: allowDuplicate,
      },
      { appServiceRequest: true },
    ),
  );
  return booking.id;
}

router.get("/lab-app-requests", async (req, res) => {
  try {
    res.json({
      items: await listLabAppRequests({
        status: req.query.status || null,
        collection: decidesAllLab(req.doctor) ? req.query.collection || null : "home",
        q: req.query.q || null,
      }),
    });
  } catch (e) {
    sendError(res, e, "List app lab requests");
  }
});

router.post("/lab-app-requests/:id/approve", validate(labAppApproveSchema), async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid request" });
    const r = await labAppRequest(id);
    assertDecides(req.doctor, r);
    if (r.status !== "pending")
      return res.status(409).json({ error: "This request has already been answered." });
    const home = r.collection_type === "home";
    const date = req.body.date || r.preferred_day || null;
    if (home || date) checkApprovedDate(date);
    const note = req.body.note?.trim() || null;
    const actor = actorOf(req);
    await claimApprove(id, actor, note);
    let appointmentId = null;
    if (home) {
      try {
        await withHomeCollectionRoom(pool, { date, patientId: r.patient_id }, async () => {
          appointmentId = await placeHomeVisit(req, r, date, req.body.allow_duplicate === true);
          await setCollectionDate(appointmentId, date, fromAppActor(actor), pool, {
            roomHeld: true,
          });
        });
      } catch (e) {
        await releaseApprove(id);
        throw e.body ? ghmRefusal(e) : e;
      }
    }
    if (date) await settleApproved(id, { appointmentId, date });
    void notifyLabApproved(r, { date, note });
    res.json({ ok: true, id, status: "approved", appointment_id: appointmentId, date });
  } catch (e) {
    sendError(res, e, "Approve app lab request");
  }
});

router.post("/lab-app-requests/:id/reject", validate(serviceDecisionSchema), async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid request" });
    const r = await labAppRequest(id);
    assertDecides(req.doctor, r);
    const note = req.body.note.trim();
    await rejectLabAppRequest(id, actorOf(req), note);
    void notifyLabRejected(r, note);
    res.json({ ok: true, id, status: "rejected" });
  } catch (e) {
    sendError(res, e, "Reject app lab request");
  }
});

export default router;
