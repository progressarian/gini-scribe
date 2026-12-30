import { asApp, ghmRefusal } from "../../utils/ghmAsApp.js";
import { runHandler } from "../../utils/runHandler.js";
import { createGhmAppointment } from "../../routes/ghm-appointments.js";
import { actorOf } from "../appointmentHistory.js";
import { fromAppActor } from "./dateRequests.js";
import { formatDate } from "../../../shared/dateFormat.js";

const VISIT_TYPE = { doctor: "Follow-Up", test: "Investigation", therapy: "OPD" };

const requestSummary = (r) =>
  [
    r.option_name ? `${r.service_name} — ${r.option_name}` : r.service_name,
    r.plan === "package" && r.end_date
      ? `package ${formatDate(r.requested_day)} → ${formatDate(r.end_date)}`
      : null,
    r.quoted_price != null ? `₹${Number(r.quoted_price)}` : null,
  ]
    .filter(Boolean)
    .join(", ");

const refusal = (e) => {
  if (!e.status || e.status >= 500) return e;
  return Object.assign(ghmRefusal(e), {
    code: e.body?.code || e.body?.error || null,
    refused: true,
  });
};

export async function bookOnGhm(req, request, booking) {
  try {
    return await runHandler(
      createGhmAppointment,
      asApp(
        req,
        {},
        {
          patient_name: request.patient_name,
          file_no: request.file_no || undefined,
          phone: request.phone || undefined,
          doctor_name: booking.doctor_name?.trim() || request.service_name,
          appointment_date: booking.date,
          time_slot: booking.time_slot?.trim() || null,
          visit_type: booking.visit_type || VISIT_TYPE[request.category] || "Follow-Up",
          appointment_type: "Physical",
          booking_source: "App",
          booked_by_name: fromAppActor(actorOf(req)).name,
          notes: [`App request: ${requestSummary(request)}`, booking.note?.trim()]
            .filter(Boolean)
            .join(". "),
          allow_duplicate: booking.allow_duplicate === true,
        },
        { appServiceRequest: true },
      ),
    );
  } catch (e) {
    throw refusal(e);
  }
}
