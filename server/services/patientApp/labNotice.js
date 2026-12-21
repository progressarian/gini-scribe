import { longDay } from "../giniflow/dailyLimits.js";
import { notifyPatient } from "./notifications.js";

const PUSH_TEXT = {
  approved: "Your lab request is confirmed. Open the app to see the details.",
  rejected: "There is an update on your lab request. Open the app to see it.",
};

const withNote = (text, note) => [text, note?.trim()].filter(Boolean).join(" ");

const send = (patientId, notice) =>
  notifyPatient(patientId, notice).catch((e) =>
    console.warn("[lab notice] could not notify:", e.message),
  );

function bookingText({ home, date }) {
  if (home) return `Our team will collect your sample at home on ${longDay(date)}.`;
  return date
    ? `Please come to Gini Hospital for your sample on ${longDay(date)}.`
    : "Please visit the lab at Gini Hospital for your sample.";
}

export function notifyLabApproved(request, { date = null, note = null } = {}) {
  const home = request.collection_type === "home";
  return send(request.patient_id, {
    kind: "lab_request",
    title: home ? "Home collection confirmed" : "Lab tests confirmed",
    message: withNote(bookingText({ home, date }), note),
    pushText: PUSH_TEXT.approved,
    data: { labRequestId: request.id, status: "approved" },
  });
}

export function notifyLabRejected(request, note) {
  const home = request.collection_type === "home";
  return send(request.patient_id, {
    kind: "lab_request",
    title: home ? "Home collection not possible" : "Lab request not possible",
    message: withNote("We could not book your lab tests.", note),
    pushText: PUSH_TEXT.rejected,
    data: { labRequestId: request.id, status: "rejected" },
  });
}

export function notifyLabDateDecision(request, status, note = null) {
  const what = request.collection === "home" ? "home collection" : "lab test";
  const approved = status === "approved";
  return send(request.patient_id, {
    kind: "lab_date",
    title: approved ? "Your new lab date is confirmed" : "Lab date not changed",
    message: approved
      ? `Your ${what} is now on ${longDay(request.requested_day)}.`
      : withNote(`We could not move your ${what} date.`, note),
    pushText: PUSH_TEXT[status],
    data: { dateRequestId: request.id, status },
  });
}
