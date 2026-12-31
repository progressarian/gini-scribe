import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { CONSENT_PURPOSES, CONSENT_STATUS_LABEL } from "../../../shared/privacyConsent.js";
import { DATA_RECIPIENTS } from "../../../shared/serviceProviders.js";
import { buildRecordCopyHtml } from "../../templates/recordCopyTemplate.js";
import { httpError } from "../billing/transaction.js";
import { patientClinicalChart } from "../patientApp/clinicalChart.js";
import { renderHtmlToPdf } from "../prescriptionHtmlPdf.js";
import { patientConsents } from "./consents.js";
import { formatDate } from "../../../shared/dateFormat.js";

const day = (value) => (value ? formatDate(value) : null);

const joined = (...parts) =>
  parts.filter((p) => p !== null && p !== undefined && p !== "").join(" ");
const pair = (a, b) => (a && b ? `${a}/${b}` : null);

async function rowsOf(db, patientId) {
  const ask = async (sql) => (await db.query(sql, [patientId])).rows;
  const [visits, appointments, documents, bills] = await Promise.all([
    ask(`SELECT visit_date, visit_type, con_name, mo_name FROM consultations
          WHERE patient_id = $1 ORDER BY visit_date DESC, id DESC`),
    ask(`SELECT appointment_date, time_slot, doctor_name, status FROM appointments
          WHERE patient_id = $1 ORDER BY appointment_date DESC NULLS LAST, id DESC`),
    ask(`SELECT doc_type, title, file_name, doc_date, created_at FROM documents
          WHERE patient_id = $1 ORDER BY COALESCE(doc_date, created_at::date) DESC, id DESC`),
    ask(`SELECT bill_no, bill_date, bill_type, status, patient_payable, paid_amount FROM bills
          WHERE patient_id = $1 AND bill_no IS NOT NULL ORDER BY bill_date DESC, created_at DESC`),
  ]);
  return { visits, appointments, documents, bills };
}

function recordSections(patient, chart, rows, consents) {
  return [
    {
      title: "Your details",
      columns: ["Detail", "Value"],
      rows: [
        ["Name", patient.name],
        ["Phone", patient.phone],
        ["Date of birth", day(patient.dob)],
        ["Age", patient.age],
        ["Sex", patient.sex],
        ["Address", patient.address],
        ["Email", patient.email],
        ["Blood group", patient.blood_group],
        ["Allergies", joined(patient.allergy_status, patient.allergy_note)],
        ["Government ID held", patient.has_id ? "Yes" : "No"],
      ],
    },
    {
      title: "Conditions",
      columns: ["Condition", "Status", "Since"],
      rows: chart.conditions.map((c) => [c.label, c.status, c.since_year]),
    },
    {
      title: "Current medicines",
      columns: ["Medicine", "Dose", "Frequency", "Timing", "Started"],
      rows: chart.medications.map((m) => [
        m.name,
        m.dose,
        m.frequency,
        m.timing,
        day(m.started_date),
      ]),
    },
    {
      title: "Stopped medicines",
      columns: ["Medicine", "Dose", "Stopped", "Reason"],
      rows: chart.stoppedMedications.map((m) => [m.name, m.dose, day(m.stopped_on), m.stop_reason]),
    },
    {
      title: "Vital signs",
      columns: ["Date", "BP", "Pulse", "SpO2", "Weight", "Height", "BMI"],
      rows: chart.vitals.map((v) => [
        day(v.recorded_at),
        pair(v.bp_sys, v.bp_dia),
        v.pulse,
        v.spo2,
        v.weight,
        v.height,
        v.bmi,
      ]),
    },
    {
      title: "Lab results",
      columns: ["Date", "Test", "Result", "Reference range"],
      rows: chart.labs.map((l) => [
        day(l.test_date),
        l.test_name,
        joined(l.result ?? l.result_text, l.unit),
        l.ref_range,
      ]),
    },
    {
      title: "Consultations",
      columns: ["Date", "Type", "Doctors"],
      rows: rows.visits.map((v) => [
        day(v.visit_date),
        v.visit_type,
        [v.con_name, v.mo_name].filter(Boolean).join(", "),
      ]),
    },
    {
      title: "Appointments",
      columns: ["Date", "Time", "Doctor", "Status"],
      rows: rows.appointments.map((a) => [
        day(a.appointment_date),
        a.time_slot,
        a.doctor_name,
        a.status,
      ]),
    },
    {
      title: "Documents held",
      columns: ["Date", "Type", "Name"],
      rows: rows.documents.map((d) => [
        day(d.doc_date || d.created_at),
        d.doc_type,
        d.title || d.file_name,
      ]),
    },
    {
      title: "Bills",
      columns: ["Date", "Number", "Type", "Status", "Payable (₹)", "Paid (₹)"],
      rows: rows.bills.map((b) => [
        day(b.bill_date),
        b.bill_no,
        b.bill_type,
        b.status,
        b.patient_payable,
        b.paid_amount,
      ]),
    },
    {
      title: "Your consent answers",
      columns: ["Date", "Purpose", "Answer", "Given by"],
      rows: consents.history.map((c) => [
        day(c.created_at),
        CONSENT_PURPOSES.find((p) => p.value === c.purpose)?.label || c.purpose,
        CONSENT_STATUS_LABEL[c.status],
        c.given_by === "guardian" ? `${c.guardian_name} (${c.guardian_relation})` : "Patient",
      ]),
    },
    {
      title: "Who processes your information for us",
      columns: ["Provider", "Purpose"],
      rows: DATA_RECIPIENTS.map((r) => [r.name, r.purpose]),
    },
  ];
}

export async function recordCopyHtml(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT name, file_no, phone, dob, ${patientAgeSql("patients")} AS age, sex, address, email, blood_group, allergy_status,
            allergy_note, (COALESCE(aadhaar, '') <> '' OR COALESCE(govt_id, '') <> '') AS has_id
       FROM patients WHERE id = $1`,
    [patientId],
  );
  if (!rows[0]) throw httpError(404, "Patient not found");
  const [chart, lists, consents] = await Promise.all([
    patientClinicalChart(patientId, db),
    rowsOf(db, patientId),
    patientConsents(patientId, db),
  ]);
  return buildRecordCopyHtml({
    patient: rows[0],
    preparedOn: day(new Date()),
    sections: recordSections(rows[0], chart, lists, consents),
  });
}

export const recordCopyPdf = async (patientId, db = pool) =>
  renderHtmlToPdf(await recordCopyHtml(patientId, db));
