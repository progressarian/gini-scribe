// Staff side of the app's "Change date" requests. Each user only sees and
// decides the kinds their role owns: visits for whoever runs /ghm, lab dates
// for the lab admin, both for admins.
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { actorOf } from "../services/appointmentHistory.js";
import { CAPABILITIES as CAP, hasCapability } from "../../shared/permissions.js";
import { patchGhmAppointment } from "./ghm-appointments.js";
import { runHandler } from "../utils/runHandler.js";
import {
  applyLabDate,
  claimForDecision,
  fromAppActor,
  listDateRequests,
  markApplied,
  releaseClaim,
  requestById,
} from "../services/patientApp/dateRequests.js";
import { notifyLabDateDecision } from "../services/patientApp/labNotice.js";
import { notifyVisitDateDecision } from "../services/patientApp/bookingNotice.js";

const router = Router();

const tellPatient = (request, status, note) =>
  void (request.kind === "lab" ? notifyLabDateDecision : notifyVisitDateDecision)(
    request,
    status,
    note,
  );

export const decidableKinds = (doctor) => [
  ...(hasCapability(doctor, CAP.APP_DATE_VISIT_DECIDE) ? ["visit"] : []),
  ...(hasCapability(doctor, CAP.APP_DATE_LAB_DECIDE) ? ["lab"] : []),
];

const sendError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message })
    : handleError(res, e, label);

const positiveId = (value) => {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

async function decidable(req, res) {
  const id = positiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: "Invalid request" });
    return null;
  }
  const request = await requestById(id);
  if (!decidableKinds(req.doctor).includes(request.kind)) {
    res.status(403).json({ error: "This request belongs to another team" });
    return null;
  }
  return request;
}

// Runs the /ghm PATCH itself rather than a copy of it, so the doctor off-day
// check, the online-room check, the call lock and the change log all apply to
// a date moved for the patient exactly as they do to one moved by hand.
function moveVisitPreferredDate(req, request) {
  const actor = fromAppActor(actorOf(req));
  const ghmReq = {
    ...req,
    params: { id: String(request.appointment_id) },
    body: { preferred_date: request.requested_day },
    doctor: { ...req.doctor, short_name: actor.name, doctor_name: actor.name },
  };
  return runHandler(patchGhmAppointment, ghmReq);
}

router.get("/date-requests", async (req, res) => {
  try {
    const allowed = decidableKinds(req.doctor);
    const kind = typeof req.query.kind === "string" ? req.query.kind : null;
    res.json({
      kinds: allowed,
      items: await listDateRequests({
        kinds: kind ? allowed.filter((k) => k === kind) : allowed,
        status: req.query.status || null,
        collection: req.query.collection || null,
        q: req.query.q || null,
      }),
    });
  } catch (e) {
    sendError(res, e, "Date change requests");
  }
});

router.post("/date-requests/:id/approve", async (req, res) => {
  try {
    const found = await decidable(req, res);
    if (!found) return;
    const actor = actorOf(req);
    const request = await claimForDecision(found.id, "approved", actor);
    try {
      if (request.kind === "visit") await moveVisitPreferredDate(req, request);
      else await applyLabDate(request, actor);
    } catch (e) {
      await releaseClaim(request.id);
      throw e;
    }
    await markApplied(request.id);
    tellPatient(request, "approved");
    res.json({ ok: true, id: request.id, status: "approved" });
  } catch (e) {
    sendError(res, e, "Approve date change");
  }
});

router.post("/date-requests/:id/reject", async (req, res) => {
  try {
    const found = await decidable(req, res);
    if (!found) return;
    const note = String(req.body?.note || "")
      .trim()
      .slice(0, 300);
    if (!note) return res.status(400).json({ error: "Tell the patient why" });
    const request = await claimForDecision(found.id, "rejected", actorOf(req), note);
    tellPatient(request, "rejected", note);
    res.json({ ok: true, id: found.id, status: "rejected" });
  } catch (e) {
    sendError(res, e, "Reject date change");
  }
});

export default router;
