import { ATTEMPT_OUTCOMES } from "../../../shared/callStatuses.js";
import { todayInIndia } from "../../components/billing/RequestFilters";

export const CALL_LABEL = Object.fromEntries(ATTEMPT_OUTCOMES.map((o) => [o.value, o.label]));

export const callHref = (phone) => `tel:${String(phone).replace(/\D/g, "")}`;

export const phoneText = (phone) => {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length === 10 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : phone;
};

export const dayText = (day) =>
  day
    ? new Date(`${String(day).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
      })
    : "—";

export const whenText = (at) =>
  new Date(at).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

export const clockText = (at) =>
  at
    ? new Date(at).toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "";

export const todayIso = todayInIndia;

export const shiftDay = (day, n) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const personKey = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/\bdr\b\.?/g, "")
    .replace(/[^a-z]/g, "");

export function distinctDoctors(doctors) {
  const seen = new Set();
  return doctors
    .map((d) => String(d || "").trim())
    .filter((d) => {
      const key = personKey(d);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export function suggestedDoctorIn(item, doctors) {
  const wanted = personKey(item.suggestedDoctor || item.matchedDoctor?.fullName);
  return (wanted && doctors.find((d) => personKey(d) === wanted)) || "";
}

export function bookingPrefill(item, doctors) {
  const today = todayIso();
  return {
    patient_name: item.patient.name,
    file_no: item.patient.fileNo || "",
    phone: item.patient.phone || "",
    age: item.patient.age,
    sex: item.patient.sex,
    doctor_name: suggestedDoctorIn(item, doctors),
    preferred_date: item.dueOn && item.dueOn > today ? item.dueOn : today,
    visit_type: "Follow Up",
    notes: [`Follow-up: ${item.target}`, item.detail].filter(Boolean).join(" · ").slice(0, 400),
  };
}
