import { notifyPatient } from "./notifications.js";

const PUSH_TEXT = "There is an update on your medicines. Open the app to see it.";

const DOSE = {
  approved: { title: "Dose change approved", text: "Your doctor approved the dose change." },
  rejected: { title: "Dose change not approved", text: "Your doctor did not approve the change." },
};

const REFILL = {
  approved: { title: "Refill approved", text: "Your medicine refill request is approved." },
  fulfilled: { title: "Refill ready", text: "Your medicine refill is complete." },
  rejected: {
    title: "Refill not possible",
    text: "We could not complete your medicine refill request.",
  },
};

const send = (patientId, notice) =>
  notifyPatient(patientId, { ...notice, pushText: PUSH_TEXT }).catch((e) =>
    console.warn("[medicine notice] could not notify:", e.message),
  );

export function notifyDoseDecision(request) {
  const copy = DOSE[request.status];
  if (!copy) return null;
  const note = request.status === "rejected" ? request.reject_reason : request.doctor_note;
  return send(request.patient_id, {
    kind: "dose_change",
    title: copy.title,
    message: [request.medication_name && `${request.medication_name}:`, copy.text, note]
      .filter(Boolean)
      .join(" "),
    data: { doseRequestId: request.id, status: request.status },
  });
}

export function notifyRefillDecision(request) {
  const copy = REFILL[request.status];
  if (!copy) return null;
  return send(request.patient_id, {
    kind: "refill",
    title: copy.title,
    message: [copy.text, request.reject_reason].filter(Boolean).join(" "),
    data: { refillRequestId: request.id, status: request.status },
  });
}
