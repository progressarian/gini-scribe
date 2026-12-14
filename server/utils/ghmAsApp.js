// Runs a /ghm handler on behalf of a patient's app request: as the staff member
// who answered it, named "<staff> (app request)" so the /ghm change log says
// where the change came from.
import { actorOf } from "../services/appointmentHistory.js";
import { fromAppActor } from "../services/patientApp/dateRequests.js";

// The /ghm handlers answer in codes the booking form understands; staff here
// get the same reasons in words, plus the code so the page can offer a retry.
export function ghmRefusal(e) {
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

export function asApp(req, params, body, extra = {}) {
  const actor = fromAppActor(actorOf(req));
  return {
    ...req,
    ...extra,
    params,
    body,
    doctor: { ...req.doctor, short_name: actor.name, doctor_name: actor.name },
  };
}
