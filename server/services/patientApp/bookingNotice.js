import { longDay } from "../giniflow/dailyLimits.js";
import { notifyPatient } from "./notifications.js";

const PUSH_TEXT = {
  approved: "Your request is confirmed. Open the app to see the details.",
  rejected: "There is an update on your request. Open the app to see it.",
};

const joined = (...parts) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");

const send = (patientId, notice) =>
  notifyPatient(patientId, notice).catch((e) =>
    console.warn("[booking notice] could not notify:", e.message),
  );

const whenText = ({ date, slot, doctor }) =>
  [date && `on ${longDay(date)}`, slot && `at ${slot}`, doctor && `with ${doctor}`]
    .filter(Boolean)
    .join(" ");

const requestNotice = (request, kind, status, { title, message }) =>
  send(request.patient_id, {
    kind,
    title,
    message,
    pushText: PUSH_TEXT[status],
    data: { requestId: request.id, status },
  });

export const notifyRequestAccepted = (request, { date, slot = null, doctor = null, note = null }) =>
  requestNotice(request, "service_request", "approved", {
    title: "Your booking is confirmed",
    message: joined(
      `Your ${request.service_name} booking is confirmed ${whenText({ date, slot, doctor })}.`,
      note,
    ),
  });

export const notifyRequestDeclined = (request, note) =>
  requestNotice(request, "service_request", "rejected", {
    title: "Your booking request was not possible",
    message: joined(`We could not book your ${request.service_name} request.`, note),
  });

export const notifyRequestDateChanged = (request) =>
  requestNotice(request, "service_date", "approved", {
    title: "Your new booking date is confirmed",
    message: `Your ${request.service_name} booking is now on ${longDay(request.new_day)}.`,
  });

export const notifyRequestDateKept = (request, note) =>
  requestNotice(request, "service_date", "rejected", {
    title: "Your booking date was not changed",
    message: joined(
      `We could not move your ${request.service_name} booking. It stays on ${longDay(request.requested_day)}.`,
      note,
    ),
  });

export function notifyVisitDateDecision(request, status, note = null) {
  const approved = status === "approved";
  return send(request.patient_id, {
    kind: "visit_date",
    title: approved ? "Your new visit date is confirmed" : "Your visit date was not changed",
    message: approved
      ? `Your hospital visit is now on ${longDay(request.requested_day)}.`
      : joined("We could not move your hospital visit.", note),
    pushText: PUSH_TEXT[status],
    data: { dateRequestId: request.id, status },
  });
}
