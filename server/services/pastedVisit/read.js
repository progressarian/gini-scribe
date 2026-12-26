import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { resolveDoctorIdByName } from "../bookingGuard.js";
import { sharesGivenName } from "../healthray/db.js";
import { readPrescriptionNotes } from "../healthray/parser.js";
import { draftOf } from "./draft.js";
import { splitPrescription } from "./header.js";
import { parseNote } from "./noteParser.js";

const lastTen = (phone) =>
  String(phone ?? "")
    .replace(/\D/g, "")
    .slice(-10);

async function matchPatient(header, db) {
  if (!header.file_no) return { patient: null, mismatch: null };
  const { rows } = await db.query(
    `SELECT id, name, file_no, health_id, phone, alt_phone, ${patientAgeSql("patients")} AS age, sex FROM patients
      WHERE upper(file_no) = $1 LIMIT 2`,
    [header.file_no],
  );
  if (rows.length !== 1) return { patient: null, mismatch: null };
  const { alt_phone, ...patient } = rows[0];
  const samePhone =
    header.phone && [patient.phone, ...(alt_phone ?? [])].some((p) => lastTen(p) === header.phone);
  const sameName = header.name && sharesGivenName(patient, header.name, header.sex);
  return samePhone || sameName
    ? { patient, mismatch: null }
    : { patient: null, mismatch: { name: patient.name, file_no: patient.file_no } };
}

export async function readPastedVisit(text, db = pool) {
  const { header, note } = splitPrescription(text);
  const [{ patient, mismatch }, doctorId, { parsed }] = await Promise.all([
    matchPatient(header, db),
    resolveDoctorIdByName(header.doctor_name, db),
    readPrescriptionNotes(note, header.visit_date),
  ]);
  const contents = parsed ?? parseNote(note, header.visit_date, header.doctor_name);
  return {
    header,
    note,
    patient,
    mismatch,
    doctor_id: doctorId,
    visit_type: /FOLLOW\s*-?\s*UP\s*(TODAY|ON)\b/i.test(note) ? "Follow-Up" : "New Patient",
    read_by: parsed ? "ai" : "rules",
    unclear: contents.unclear ?? [],
    draft: draftOf(contents, note, header.visit_date),
  };
}
