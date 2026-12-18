// Staff side of "Request booking" from the patient app. The desk answers doctor
// and therapy requests: accepting books them on /ghm through the desk's own
// booking handler, and approving a later date change moves that booking through
// the /ghm edit handler, both as the staff member marked "(app request)". The
// lab team answers scans and tests in the lab room; those are never put on /ghm.
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { runHandler } from "../utils/runHandler.js";
import { asApp, ghmRefusal } from "../utils/ghmAsApp.js";
import { validate } from "../middleware/validate.js";
import { actorOf } from "../services/appointmentHistory.js";
import { fromAppActor } from "../services/patientApp/dateRequests.js";
import { createGhmAppointment, patchGhmAppointment } from "./ghm-appointments.js";
import { serviceAcceptSchema, serviceDecisionSchema } from "../schemas/index.js";
import { CAPABILITIES as CAP, hasCapability } from "../../shared/permissions.js";
import {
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

// "Home care — Nursing at home · Injection, package 2027-03-12 → 2027-03-20, ₹4500"
const requestSummary = (r) =>
  [
    r.option_name ? `${r.service_name} — ${r.option_name}` : r.service_name,
    r.plan === "package" && r.end_date
      ? `package ${r.requested_day} → ${String(r.end_date).slice(0, 10)}`
      : null,
    r.quoted_price != null ? `₹${Number(r.quoted_price)}` : null,
  ]
    .filter(Boolean)
    .join(", ");

const VISIT_TYPE = { doctor: "Follow-Up", test: "Investigation", therapy: "OPD" };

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
    const actor = actorOf(req);
    const request = await claimAccept(found.id, actor);
    if (teamOf(request.category) === "lab") {
      await linkBooking(request.id, { id: null }, req.body.note?.trim() || null);
      return res.json({ ok: true, id: request.id, status: "accepted", appointment_id: null });
    }
    const doctor = req.body.doctor_name?.trim() || request.service_name;
    const note = req.body.note?.trim() || null;
    let booking;
    try {
      booking = await runHandler(
        createGhmAppointment,
        asApp(
          req,
          {},
          {
            patient_name: request.patient_name,
            file_no: request.file_no || undefined,
            phone: request.phone || undefined,
            doctor_name: doctor,
            appointment_date: request.requested_day,
            time_slot: req.body.time_slot?.trim() || null,
            visit_type: req.body.visit_type || VISIT_TYPE[request.category] || "Follow-Up",
            appointment_type: "Physical",
            booking_source: "App",
            booked_by_name: fromAppActor(actor).name,
            notes: [`App request: ${requestSummary(request)}`, note].filter(Boolean).join(". "),
            allow_duplicate: req.body.allow_duplicate === true,
          },
          { appServiceRequest: true },
        ),
      );
    } catch (e) {
      await releaseAccept(request.id);
      throw ghmRefusal(e);
    }
    await linkBooking(request.id, booking, note);
    res.json({ ok: true, id: request.id, status: "accepted", appointment_id: booking.id });
  } catch (e) {
    sendError(res, e, "Accept app service request");
  }
});

router.post("/service-requests/:id/decline", validate(serviceDecisionSchema), async (req, res) => {
  try {
    const found = await loadRequest(req, res);
    if (!found) return;
    await declineRequest(found.id, actorOf(req), req.body.note.trim());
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
      res.json({ ok: true, id: found.id, status: "accepted" });
    } catch (e) {
      sendError(res, e, "Decline app date change");
    }
  },
);

export default router;
