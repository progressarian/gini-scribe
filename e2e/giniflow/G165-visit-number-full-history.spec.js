import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

const istDay = (offset = 0) =>
  new Date(Date.now() + 330 * 60 * 1000 + offset * 86_400_000).toISOString().slice(0, 10);

const DOCTOR = CONSULTANTS.banshali;
const patients = [];

const consultation = (patient, offset, overrides = {}) =>
  insertRow("consultations", {
    patient_id: patient.id,
    visit_date: istDay(offset),
    visit_type: "OPD",
    status: "completed",
    ...overrides,
  });

const appointment = (patient, offset, status, overrides = {}) =>
  insertRow("appointments", {
    patient_id: patient.id,
    patient_name: patient.name,
    file_no: patient.file_no,
    appointment_date: istDay(offset),
    visit_type: "OPD",
    doctor_id: DOCTOR.id,
    doctor_name: DOCTOR.name,
    status,
    ...overrides,
  });

const todaysVisit = async (patient) => {
  const booking = await appointment(patient, 0, "checkedin");
  const visit = await insertRow("giniflow_visits", {
    patient_id: patient.id,
    visit_date: istDay(),
    appointment_id: booking.id,
    assigned_doctor_id: DOCTOR.id,
    current_status: "checked_in",
  });
  await insertRow("giniflow_visit_events", { visit_id: visit.id, status: "checked_in" });
  return visit.id;
};

const newPatient = async () => {
  const patient = await buildPatient();
  patients.push(patient.id);
  return patient;
};

const cardFor = (node, patient) => {
  if (!node || typeof node !== "object") return null;
  if (node.name === patient.name && "visitNumber" in node) return node;
  for (const child of Object.values(node)) {
    const found = cardFor(child, patient);
    if (found) return found;
  }
  return null;
};

const visitNumbers = async (patient, visitId) => {
  const api = await apiAs("admin");
  const read = async (path) => {
    const res = await api.get(path);
    expect(res.status(), path).toBe(200);
    return res.json();
  };
  const numbers = {};
  for (const station of ["mo", "vitals", "doctor"]) {
    const body = await read(`/api/giniflow/stations/${station}/${visitId}`);
    numbers[station] = cardFor(body, patient)?.visitNumber;
  }
  numbers.board = cardFor(await read("/api/giniflow/board"), patient)?.visitNumber;
  const triageCard = cardFor(await read(`/api/giniflow/triage?date=${istDay()}`), patient);
  numbers.triage = triageCard?.visitNumber;
  numbers.newPatient = triageCard?.isNewPatient;
  const timeline = await read(`/api/giniflow/visits/${visitId}/timeline`);
  numbers.timeline = timeline.visit.visit_number;
  await api.dispose();
  return numbers;
};

const everywhere = (number) => ({
  mo: number,
  vitals: number,
  doctor: number,
  board: number,
  triage: number,
  timeline: number,
  newPatient: number === 1,
});

test.afterAll(async () => {
  await query(`DELETE FROM giniflow_visits WHERE patient_id = ANY($1::int[])`, [patients]);
  await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [patients]);
  await query(`DELETE FROM consultations WHERE patient_id = ANY($1::int[])`, [patients]);
  await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [patients]);
});

test("G165 every screen counts each earlier visit date once, from both records", async () => {
  const patient = await newPatient();
  await consultation(patient, -400);
  await consultation(patient, -300);
  await consultation(patient, -300, { con_doctor_id: DOCTOR.id, con_name: DOCTOR.name });
  await consultation(patient, -200);
  await appointment(patient, -200, "seen");
  await appointment(patient, -100, "seen");
  await appointment(patient, -50, "completed");
  await consultation(patient, 0);

  const visitId = await todaysVisit(patient);
  expect(await visitNumbers(patient, visitId)).toEqual(everywhere(6));
});

test("G165 lab-only days and bookings that never happened are not visits", async () => {
  const patient = await newPatient();
  await consultation(patient, -90, { visit_type: "LAB" });
  await appointment(patient, -80, "completed", { doctor_name: "Dr. Hospital Admin" });
  await appointment(patient, -70, "cancelled");
  await appointment(patient, -60, "no_show");
  await appointment(patient, -40, "scheduled");

  const visitId = await todaysVisit(patient);
  expect(await visitNumbers(patient, visitId)).toEqual(everywhere(1));
});
