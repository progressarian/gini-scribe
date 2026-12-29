import { buildPrescriptionHtml } from "../templates/prescriptionTemplate.js";
import { normalizePrescriptionFooter } from "./prescriptionFooter.js";
import { getPrescriptionLogo, withAccreditationLogo } from "./prescriptionLogo.js";

const SAMPLE_READINGS = {
  height: 170,
  weight: 78,
  bmi: 27,
  bp: "128/82",
  pulse: 76,
  hba1c: 7.4,
};

const SAMPLE_VISIT = {
  patient: { name: "Sample Patient", age: 54, sex: "Male", file_no: "SAMPLE-0001" },
  doctor: {
    name: "Dr. Sample Doctor",
    qualification: "MBBS, MD (Medicine)",
    designation: "Consultant",
    reg_no: "00000",
  },
  summary: { totalVisits: 3 },
  activeDx: [
    { label: "Type 2 Diabetes Mellitus", status: "Controlled", since_year: 2019 },
    { label: "Hypertension", status: "Monitoring", since_year: 2021 },
  ],
  activeMeds: [
    {
      name: "Sample Tablet 500",
      composition: "Metformin 500 mg",
      dose: "1-0-1",
      timing: "After meals",
    },
    { name: "Sample Tablet 5", composition: "Amlodipine 5 mg", dose: "1-0-0", timing: "Morning" },
  ],
  rxDate: "2026-01-15",
  printedOn: "2026-01-15",
  history: "Diabetes since 2019",
  rxParameters: {
    columns: [{ date: "2026-01-15", today: true }],
    rows: [
      { key: "bp", label: "BP", unit: "mmHg", values: ["128/82"] },
      { key: "weight", label: "Weight", unit: "kg", values: [78] },
    ],
  },
  complaints: ["Tiredness", "Increased thirst"],
  floorTests: ["Lipid Profile"],
  goals: [{ marker: "HbA1c", target_value: "7", current_value: "7.4" }],
  advice: "Walk for 30 minutes every day",
  appt_plan: { follow_up: { date: "2026-04-15" }, investigations_to_order: [] },
  labResults: [
    { test_name: "HbA1c", canonical_name: "HbA1c", result: 7.4, test_date: "2026-01-15" },
  ],
  labHistory: {
    HbA1c: [
      { result: 7.4, date: "2026-01-15" },
      { result: 8.1, date: "2025-10-15" },
    ],
  },
  followUpNote: "Bring the sugar log and all medicines to every visit",
  referralNote: "Eye check-up with an ophthalmologist",
  rxNotes: "Sample prescription. Not a real patient.",
};

const sampleParameters = (parameters) => ({
  ...SAMPLE_VISIT.rxParameters,
  rows: parameters.map(({ key, label, unit }) => ({
    key,
    label,
    unit,
    values: [SAMPLE_READINGS[key] ?? null],
    show: true,
  })),
});

export async function buildPrescriptionPreviewHtml({ parameters, ...footer }) {
  const logo = await getPrescriptionLogo();
  return buildPrescriptionHtml({
    ...SAMPLE_VISIT,
    ...(parameters && { rxParameters: sampleParameters(parameters) }),
    rx_footer: await withAccreditationLogo(normalizePrescriptionFooter(footer)),
    rx_logo: logo.dataUri,
  });
}
