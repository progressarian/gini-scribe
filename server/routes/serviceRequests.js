// Staff side of "Request booking" from the patient app. Accepting books the
// request on /ghm through the desk's own booking handler; approving a later
// date change moves that booking through the /ghm edit handler. Both run as the
// staff member, marked "(app request)", so the change log says where it came from.
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { runHandler } from "../utils/runHandler.js";
import { validate } from "../middleware/validate.js";
import { actorOf } from "../services/appointmentHistory.js";
import { fromAppActor } from "../services/patientApp/dateRequests.js";
import { createGhmAppointment, patchGhmAppointment } from "./ghm-appointments.js";
import { serviceAcceptSchema, serviceDecisionSchema } from "../schemas/index.js";
import {
  SERVICES,
  claimAccept,
  declineRequest,
  linkBooking,
  listServiceRequests,
  releaseAccept,
  restoreChange,
  settleChange,
  staffRequest,
} from "../services/patientApp/serviceRequests.js";

const router = Router();

const VISIT_TYPE = { doctor: "Follow-Up", test: "Investigation", therapy: "OPD" };

const sendError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message, code: e.code || null })
    : handleError(res, e, label);

const positiveId = (value) => {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

// The /ghm handlers answer in codes the booking form understands; staff here
// get the same reasons in words, plus the code so the page can offer a retry.
function ghmRefusal(e) {
  const body = e.body || {};
  const detail = body.detail || {};
  const words = {
    duplicate_booking: `Already booked that day${detail.doctor_name ? ` with ${detail.doctor_name}` : ""}${
      detail.time_slot ? ` at ${detail.time_slot}` : ""
    }. Tick "Book even if already booked" to add this one too.`,
    already_visited: "The patient has already visited the hospital that day.",
    doctor_unavailable: "The doctor is not available that day. Choose another doctor.",
    scheme_cap_full: "The patient's scheme is full for that day.",
  };
  return Object.assign(new Error(words[body.error] || e.message), {
    status: e.status && e.status < 500 ? e.status : 502,
    code: body.error || null,
  });
}

function asApp(req, params, body, extra = {}) {
  const actor = fromAppActor(actorOf(req));
  return {
    ...req,
    ...extra,
    params,
    body,
    doctor: { ...req.doctor, short_name: actor.name, doctor_name: actor.name },
  };
}

async function loadRequest(req, res) {
  const id = positiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: "Invalid request" });
    return null;
  }
  return staffRequest(id);
}

router.get("/service-requests", async (req, res) => {
  try {
    res.json({
      services: Object.entries(SERVICES).map(([id, s]) => ({ id, ...s })),
      items: await listServiceRequests({
        status: req.query.status || null,
        service: req.query.service || null,
        q: req.query.q || null,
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
            notes: [`App request: ${request.service_name}`, note].filter(Boolean).join(". "),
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
