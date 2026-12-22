// Staff side of "Request booking" from the patient app. The desk answers doctor
// and therapy requests: it offers a slot the patient accepts in the app, or
// books at once when they agreed by phone. Both book on /ghm through the desk's own
// booking handler, and approving a later date change moves that booking through
// the /ghm edit handler, both as the staff member marked "(app request)". The
// lab team answers scans and tests in the lab room; those are never put on /ghm.
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { runHandler } from "../utils/runHandler.js";
import { asApp, ghmRefusal } from "../utils/ghmAsApp.js";
import { validate } from "../middleware/validate.js";
import { actorOf } from "../services/appointmentHistory.js";
import { bookOnGhm } from "../services/patientApp/bookOnGhm.js";
import { notifyOffer, settleOfferNotice } from "../services/patientApp/offerNotice.js";
import {
  notifyRequestAccepted,
  notifyRequestDateChanged,
  notifyRequestDateKept,
  notifyRequestDeclined,
} from "../services/patientApp/bookingNotice.js";
import { assertPlaceOpen, cancelOffer, sendOffer } from "../services/patientApp/serviceOffers.js";
import { patchGhmAppointment } from "./ghm-appointments.js";
import {
  serviceAcceptSchema,
  serviceDecisionSchema,
  serviceOfferSchema,
} from "../schemas/index.js";
import { CAPABILITIES as CAP, hasCapability } from "../../shared/permissions.js";
import {
  checkDateWindow,
  claimAccept,
  declineRequest,
  linkBooking,
  listServiceRequests,
  releaseAccept,
  restoreChange,
  servicesFor,
  settleChange,
  staffRequest,
  teamOf,
} from "../services/patientApp/serviceRequests.js";

const router = Router();

const teamsFor = (doctor) => [
  ...(hasCapability(doctor, CAP.APP_DATE_VISIT_DECIDE) ? ["desk"] : []),
  ...(hasCapability(doctor, CAP.APP_DATE_LAB_DECIDE) ? ["lab"] : []),
];

const sendError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message, code: e.code || null })
    : handleError(res, e, label);

const positiveId = (value) => {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

async function loadRequest(req, res) {
  const id = positiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: "Invalid request" });
    return null;
  }
  const found = await staffRequest(id);
  if (!teamsFor(req.doctor).includes(teamOf(found.category))) {
    res.status(403).json({ error: "This request is answered by another team." });
    return null;
  }
  return found;
}

router.get("/service-requests", async (req, res) => {
  try {
    const team = req.query.team === "lab" ? "lab" : "desk";
    if (!teamsFor(req.doctor).includes(team))
      return res.status(403).json({ error: "These requests are answered by another team." });
    res.json({
      services: servicesFor(team),
      items: await listServiceRequests({
        status: req.query.status || null,
        service: req.query.service || null,
        q: req.query.q || null,
        team,
        category: req.query.category || null,
        plan: req.query.plan || null,
        from: req.query.from || null,
        to: req.query.to || null,
        sort: req.query.sort || null,
        dir: req.query.dir || "asc",
      }),
    });
  } catch (e) {
    sendError(res, e, "App service requests");
  }
});

router.post("/service-requests/:id/accept", validate(serviceAcceptSchema), async (req, res) => {
  try {
    const found = await loadRequest(req, res);
    if (!found) return;
    const lab = teamOf(found.category) === "lab";
    const date = req.body.date || found.requested_day;
    if (!lab) {
      if (req.body.date) checkDateWindow(date, { allowToday: true });
      await assertPlaceOpen({
        date,
        doctorName: req.body.doctor_name?.trim() || null,
        slot: req.body.time_slot?.trim() || null,
        fileNo: found.file_no,
        patientId: found.patient_id,
        visitType: req.body.visit_type,
      });
    }
    const request = await claimAccept(found.id, actorOf(req));
    const note = req.body.note?.trim() || null;
    if (lab) {
      await linkBooking(request.id, { id: null }, note);
      void notifyRequestAccepted(request, { date: request.requested_day, note });
      return res.json({ ok: true, id: request.id, status: "accepted", appointment_id: null });
    }
    let booking;
    try {
      booking = await bookOnGhm(req, request, { ...req.body, date });
    } catch (e) {
      await releaseAccept(request.id);
      throw e;
    }
    await linkBooking(request.id, booking, note, date);
    await settleOfferNotice(request.id);
    void notifyRequestAccepted(request, {
      date,
      slot: booking.time_slot,
      doctor: booking.doctor_name,
      note,
    });
    res.json({ ok: true, id: request.id, status: "accepted", appointment_id: booking.id });
  } catch (e) {
    sendError(res, e, "Accept app service request");
  }
});

router.post("/service-requests/:id/offer", validate(serviceOfferSchema), async (req, res) => {
  try {
    const found = await loadRequest(req, res);
    if (!found) return;
    if (teamOf(found.category) === "lab")
      return res.status(400).json({ error: "Scans and tests are answered by the lab." });
    const offerId = await sendOffer(found, req.body, actorOf(req));
    const notice = await notifyOffer(found);
    res.status(201).json({ ok: true, id: found.id, offer_id: offerId, notice });
  } catch (e) {
    sendError(res, e, "Offer a slot for an app request");
  }
});

router.post("/service-requests/:id/offer/cancel", async (req, res) => {
  try {
    const found = await loadRequest(req, res);
    if (!found) return;
    await cancelOffer(found.id);
    await settleOfferNotice(found.id);
    res.json({ ok: true, id: found.id });
  } catch (e) {
    sendError(res, e, "Cancel an offered slot");
  }
});

router.post("/service-requests/:id/decline", validate(serviceDecisionSchema), async (req, res) => {
  try {
    const found = await loadRequest(req, res);
    if (!found) return;
    await declineRequest(found.id, actorOf(req), req.body.note.trim());
    await settleOfferNotice(found.id);
    void notifyRequestDeclined(found, req.body.note.trim());
    res.json({ ok: true, id: found.id, status: "declined" });
  } catch (e) {
    sendError(res, e, "Decline app service request");
  }
});

router.post("/service-requests/:id/approve-change", async (req, res) => {
  try {
    const found = await loadRequest(req, res);
    if (!found) return;
    if (found.status !== "accepted" || !found.new_day)
      return res.status(409).json({ error: "There is no date change waiting on this request." });
    await settleChange(found.id, found.new_day, { approved: true });
    if (found.appointment_id) {
      try {
        await runHandler(
          patchGhmAppointment,
          asApp(req, { id: String(found.appointment_id) }, { appointment_date: found.new_day }),
        );
      } catch (e) {
        await restoreChange(found.id, found.requested_day, found.new_day);
        throw ghmRefusal(e);
      }
    }
    void notifyRequestDateChanged(found);
    res.json({ ok: true, id: found.id, status: "accepted", date: found.new_day });
  } catch (e) {
    sendError(res, e, "Approve app date change");
  }
});

router.post(
  "/service-requests/:id/decline-change",
  validate(serviceDecisionSchema),
  async (req, res) => {
    try {
      const found = await loadRequest(req, res);
      if (!found) return;
      if (found.status !== "accepted" || !found.new_day)
        return res.status(409).json({ error: "There is no date change waiting on this request." });
      await settleChange(found.id, found.new_day, {
        approved: false,
        note: req.body.note.trim(),
      });
      void notifyRequestDateKept(found, req.body.note.trim());
      res.json({ ok: true, id: found.id, status: "accepted" });
    } catch (e) {
      sendError(res, e, "Decline app date change");
    }
  },
);

export default router;
