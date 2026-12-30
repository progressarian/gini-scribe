import { formatDate } from "../../../shared/dateFormat.js";

export const AUDIENCE_MODES = [
  { value: "all", label: "All app patients", description: "Everyone who can open the app" },
  {
    value: "today",
    label: "Appointment today",
    description: "Patients with a visit on the day it is sent",
  },
  { value: "patients", label: "Chosen patients", description: "Pick them by name" },
  { value: "filters", label: "Use filters", description: "Visits, bookings, lab and more" },
];

export const APPOINTMENT_STATES = {
  active: "Any, except cancelled",
  booked: "Booked, not arrived",
  arrived: "Arrived",
  seen: "Seen",
  cancelled: "Cancelled",
  no_show: "Did not come",
};
export const BOOKING_STATUSES = {
  any: "Any request",
  pending: "Waiting for an answer",
  accepted: "Accepted",
  declined: "Declined",
  cancelled: "Cancelled",
};
export const LAB_STATES = {
  report_ready: "Report ready",
  request_pending: "Request waiting for an answer",
};
export const PLATFORMS = { android: "Android", ios: "iPhone" };

export const BLANK_AUDIENCE = {
  mode: "all",
  patients: [],
  apptWhen: "",
  apptFrom: "",
  apptTo: "",
  apptState: "active",
  doctorId: "",
  visitType: "",
  bookingStatus: "",
  bookingService: "",
  bookingFrom: "",
  bookingTo: "",
  labState: "",
  labFrom: "",
  labTo: "",
  schemes: [],
  diagnoses: [],
  ageFrom: "",
  ageTo: "",
  sex: "",
  city: "",
  notSeenDays: "",
  noUpcoming: false,
  platform: "",
};

const filled = (fields) =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([, v]) => v !== "" && v !== null && v !== false && !(Array.isArray(v) && !v.length),
    ),
  );
const number = (text) => (String(text).trim() === "" ? null : Number(text));

export function audienceProblem(a) {
  if (a.mode === "patients") return a.patients.length ? "" : "Choose at least one patient";
  if (a.mode !== "filters") return "";
  if (a.apptWhen === "range" && !a.apptFrom && !a.apptTo) return "Choose the appointment dates";
  const backwards = [
    a.apptWhen === "range" && [a.apptFrom, a.apptTo],
    a.bookingStatus && [a.bookingFrom, a.bookingTo],
    a.labState && [a.labFrom, a.labTo],
  ].some((range) => range && range[0] && range[1] && range[0] > range[1]);
  if (backwards) return "The first date must be before the last date";
  const outside = (text, min, max) => {
    const n = number(text);
    return n !== null && (!Number.isInteger(n) || n < min || n > max);
  };
  if (outside(a.ageFrom, 0, 120) || outside(a.ageTo, 0, 120)) return "Age must be 0 to 120";
  if (a.ageFrom !== "" && a.ageTo !== "" && Number(a.ageFrom) > Number(a.ageTo))
    return "The lower age must come first";
  if (outside(a.notSeenDays, 1, 3650)) return "Days without a visit must be 1 to 3650";
  return Object.keys(filtersOf(a)).length ? "" : "Choose at least one filter";
}

export function filtersOf(a) {
  if (a.mode === "all") return {};
  if (a.mode === "today") return { appointment: { when: "today" } };
  if (a.mode === "patients") return { patient_ids: a.patients.map((p) => p.id) };
  const filters = {};
  if (a.apptWhen)
    filters.appointment = filled({
      when: a.apptWhen,
      from: a.apptWhen === "range" ? a.apptFrom : "",
      to: a.apptWhen === "range" ? a.apptTo : "",
      state: a.apptState,
      doctor_id: a.doctorId,
      visit_type: a.visitType,
    });
  if (a.bookingStatus)
    filters.booking = filled({
      status: a.bookingStatus === "any" ? "" : a.bookingStatus,
      service_id: a.bookingService,
      from: a.bookingFrom,
      to: a.bookingTo,
    });
  if (a.labState) filters.lab = filled({ state: a.labState, from: a.labFrom, to: a.labTo });
  const patient = filled({
    scheme_codes: a.schemes,
    diagnosis_ids: a.diagnoses,
    age_from: number(a.ageFrom),
    age_to: number(a.ageTo),
    sex: a.sex,
    city: a.city.trim(),
    not_seen_days: number(a.notSeenDays),
    no_upcoming: a.noUpcoming,
  });
  if (Object.keys(patient).length) filters.patient = patient;
  if (a.platform) filters.platform = a.platform;
  return filters;
}

const rangeText = ({ from, to }) => {
  if (from && to) return `${formatDate(from)} to ${formatDate(to)}`;
  if (from) return `from ${formatDate(from)}`;
  return to ? `until ${formatDate(to)}` : "";
};
const join = (...parts) => parts.filter(Boolean).join(", ");

export function audienceText(filters = {}, options) {
  const { patient_ids, appointment, booking, lab, patient, platform } = filters;
  const nameOf = (list, key, value, text) =>
    list?.find((item) => String(item[key]) === String(value))?.[text] ?? value;
  const parts = [];
  if (patient_ids)
    parts.push(
      patient_ids.length === 1 ? "1 chosen patient" : `${patient_ids.length} chosen patients`,
    );
  if (appointment)
    parts.push(
      `Appointment: ${join(
        appointment.when === "range"
          ? rangeText(appointment)
          : `on the day${appointment.when === "tomorrow" ? " after" : ""}`,
        appointment.state && appointment.state !== "active"
          ? APPOINTMENT_STATES[appointment.state].toLowerCase()
          : "",
        appointment.doctor_id && nameOf(options?.doctors, "id", appointment.doctor_id, "name"),
        appointment.visit_type,
      )}`,
    );
  if (booking)
    parts.push(
      `App booking: ${join(
        BOOKING_STATUSES[booking.status ?? "any"].toLowerCase(),
        booking.service_id && nameOf(options?.services, "value", booking.service_id, "label"),
        rangeText(booking),
      )}`,
    );
  if (lab) parts.push(`Lab: ${join(LAB_STATES[lab.state].toLowerCase(), rangeText(lab))}`);
  if (patient)
    parts.push(
      join(
        patient.scheme_codes?.map((c) => nameOf(options?.schemes, "code", c, "label")).join(" or "),
        patient.diagnosis_ids
          ?.map((d) => nameOf(options?.diagnoses, "value", d, "label"))
          .join(" or "),
        (patient.age_from != null || patient.age_to != null) &&
          `age ${patient.age_from ?? 0}–${patient.age_to ?? 120}`,
        patient.sex,
        patient.city,
        patient.not_seen_days && `no visit for ${patient.not_seen_days} days`,
        patient.no_upcoming && "no upcoming appointment",
      ),
    );
  if (platform) parts.push(PLATFORMS[platform]);
  return parts.length ? parts.join(" · ") : "All app patients";
}
