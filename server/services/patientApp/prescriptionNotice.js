// "Your prescription is ready" in the patient app. The notice carries the day,
// not the document: every re-save replaces the document row, while the app opens
// a prescription by its day (GET /patient/app/prescription/:patientId/:day).
//
// Prescriptions are saved from many places, some of them again and again for one
// visit (HealthRay re-sync). Only today's counts as new, and a unique index
// (patient_notifications_rx_day_once) keeps it to one notice per patient per day,
// also when the API and the worker save at the same moment.
import { indiaToday } from "../billing/categoryResolver.js";
import { notifyPatient } from "./notifications.js";

const NEW = {
  kind: "prescription",
  title: "Your prescription is ready",
  message: "Your prescription from Gini Health is ready to view.",
  pushText: "Open the app to see your prescription.",
};
const UPDATED = {
  kind: "prescription_update",
  title: "Your prescription was updated",
  message: "Your doctor updated your prescription. Please follow the new one.",
  pushText: "Your doctor made a change. Open the app to see it.",
};

export async function notifyPrescription({ patientId, day, edited = false }) {
  if (!patientId || !day) return null;
  if (!edited && day !== indiaToday()) return null;
  return notifyPatient(patientId, {
    ...(edited ? UPDATED : NEW),
    data: { prescriptionDay: day },
  }).catch((e) => {
    console.warn("[prescription notice] could not notify:", e.message);
    return null;
  });
}
