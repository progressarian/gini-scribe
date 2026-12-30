import { timeText } from "../ui/TimePicker";
import { todayInIndia } from "../billing/RequestFilters";

export const VITALS = [
  { key: "height", label: "Height (cm)", min: 30, max: 250 },
  { key: "weight", label: "Weight (kg)", min: 1, max: 400 },
  { key: "bmi", label: "BMI", min: 5, max: 100 },
  { key: "bp_sys", label: "BP systolic", min: 40, max: 300 },
  { key: "bp_dia", label: "BP diastolic", min: 20, max: 200 },
  { key: "pulse", label: "Pulse", min: 20, max: 250 },
  { key: "waist", label: "Waist (cm)", min: 20, max: 250 },
  { key: "body_fat", label: "Body fat (%)", min: 1, max: 80 },
];

export const DIAGNOSIS_COLUMNS = [
  { key: "name", label: "Diagnosis", required: true, wide: true },
  { key: "details", label: "Details", wide: true },
  { key: "status", label: "Status", options: ["Present", "Absent"] },
];

export const LAB_COLUMNS = [
  { key: "test", label: "Test", required: true, wide: true },
  { key: "value", label: "Result", required: true },
  { key: "unit", label: "Unit" },
  { key: "date", label: "Test date", required: true, type: "date" },
];

export const MEDICINE_COLUMNS = [
  { key: "name", label: "Medicine", required: true, wide: true },
  { key: "dose", label: "Dose", medium: true },
  { key: "frequency", label: "Frequency", medium: true },
  { key: "timing", label: "Timing", wide: true },
  { key: "instructions", label: "Instructions" },
];

export const PREVIOUS_COLUMNS = [
  { key: "name", label: "Medicine", required: true, wide: true },
  { key: "dose", label: "Dose" },
  { key: "frequency", label: "Frequency" },
  { key: "reason", label: "Reason", wide: true },
];

export const VISIT_TYPES = ["Follow-Up", "New Patient"];

const lettersOf = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
export const isOtherPerson = (patient, header) =>
  Boolean(patient && header.name) && lettersOf(patient.name) !== lettersOf(header.name);

const isBlank = (value) => !String(value ?? "").trim();
let lastRow = 0;
export const withRowId = (row) => ({ ...row, row_id: ++lastRow });
const withoutRowId = ({ row_id, ...row }) => row;

export function formOf(result) {
  const { header, draft } = result;
  return {
    patient: result.patient,
    doctor_id: result.doctor_id,
    visit_date: header.visit_date ?? "",
    time: header.time ?? "",
    visit_type: result.visit_type,
    vitals: Object.fromEntries(VITALS.map(({ key }) => [key, String(draft.vitals[key] ?? "")])),
    diagnoses: draft.diagnoses.map(withRowId),
    labs: draft.labs.map((lab) => withRowId({ ...lab, date: lab.date ?? "" })),
    medications: draft.medications.map(withRowId),
    previous_medications: draft.previous_medications.map(withRowId),
    tests: draft.tests,
    follow_up_date: draft.follow_up_date ?? "",
    follow_up_with: draft.follow_up_with,
    advice: draft.advice,
  };
}

const rowsHaveGaps = (rows, columns) =>
  rows.some((row) => columns.some((c) => c.required && isBlank(row[c.key])));

export function problemsOf(form) {
  const problems = {};
  if (!form.patient) problems.patient = "Select the patient this prescription belongs to.";
  if (!form.doctor_id) problems.doctor_id = "Choose the doctor.";
  if (!form.visit_date) problems.visit_date = "Choose the visit date.";
  else if (form.visit_date > todayInIndia())
    problems.visit_date = "The visit date can't be in the future.";
  for (const { key, label, min, max } of VITALS) {
    if (isBlank(form.vitals[key])) continue;
    const value = Number(form.vitals[key]);
    if (!(value >= min && value <= max)) problems[key] = `Enter ${min} to ${max}.`;
  }
  if (rowsHaveGaps(form.diagnoses, DIAGNOSIS_COLUMNS))
    problems.diagnoses = "Name every diagnosis, or remove the empty row.";
  if (rowsHaveGaps(form.labs, LAB_COLUMNS))
    problems.labs = "Every test result needs a name, result and date. Fill them or remove the row.";
  else if (form.labs.some((lab) => lab.date > todayInIndia()))
    problems.labs = "A test date can't be in the future.";
  if (rowsHaveGaps(form.medications, MEDICINE_COLUMNS))
    problems.medications = "Name every medicine, or remove the empty row.";
  if (rowsHaveGaps(form.previous_medications, PREVIOUS_COLUMNS))
    problems.previous_medications = "Name every previous medicine, or remove the empty row.";
  return problems;
}

export const payloadOf = (form, result, existing) => ({
  update_visit: existing
    ? { appointment_id: existing.id, consultation_id: existing.consultation_id }
    : null,
  patient_id: form.patient.id,
  doctor_id: form.doctor_id,
  visit_date: form.visit_date,
  time_slot: timeText(form.time) || null,
  visit_type: form.visit_type,
  note: result.note,
  vitals: form.vitals,
  diagnoses: form.diagnoses.map(withoutRowId),
  labs: form.labs.map(withoutRowId),
  medications: form.medications.map(withoutRowId),
  previous_medications: form.previous_medications.map(withoutRowId),
  tests: form.tests,
  follow_up_date: form.follow_up_date || null,
  follow_up_with: form.follow_up_with,
  advice: form.advice,
});
