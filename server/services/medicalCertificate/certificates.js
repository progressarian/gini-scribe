import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { tableReady } from "../slots/readiness.js";
import { visitOwnership } from "../giniflow/doctorStation.js";
import { generateMedicalCertificatePdf } from "../prescriptionHtmlPdf.js";
import { sortDiagnoses } from "../../utils/diagnosisSort.js";
import { normalizeRole, ROLES } from "../../../shared/permissions.js";
import {
  CERTIFICATE_DIAGNOSIS_MAX,
  certificateNumber,
} from "../../../shared/medicalCertificate.js";

const certificatesReady = tableReady("medical_certificates");

const NOT_READY =
  "Medical certificates need a database update first. Ask an administrator to run the medical certificate migration.";
const CONSULTANT_ONLY =
  "Only a consultant can issue a medical certificate — it is signed in their name";
const NO_REGISTRATION = "Your registration number is missing. Ask an administrator to add it";

const COLUMNS = `
  c.id, c.cert_type, c.title, c.body, c.diagnosis,
  c.from_date::text AS from_date, c.to_date::text AS to_date,
  c.resume_date::text AS resume_date, c.patient_snapshot, c.doctor_snapshot, c.issued_at,
  (c.issued_at AT TIME ZONE 'Asia/Kolkata')::date::text AS issued_on`;

const shape = (row) => ({
  id: row.id,
  number: certificateNumber(row.id, row.issued_on.slice(0, 4)),
  type: row.cert_type,
  title: row.title,
  body: row.body,
  diagnosis: row.diagnosis,
  fromDate: row.from_date,
  toDate: row.to_date,
  resumeDate: row.resume_date,
  doctorName: row.doctor_snapshot.name,
  issuedOn: row.issued_on,
  issuedAt: new Date(row.issued_at).toISOString(),
});

const requireTable = async (db) => {
  if (!(await certificatesReady(db))) throw httpError(409, NOT_READY);
};

const patientOf = async (patientId, db) => {
  const { rows } = await db.query(
    `SELECT name, sex, file_no, health_id, address,
            COALESCE(date_part('year', age((NOW() AT TIME ZONE 'Asia/Kolkata')::date, dob))::int,
                     age) AS age
       FROM patients WHERE id = $1`,
    [patientId],
  );
  if (!rows.length) throw httpError(404, "Patient not found");
  const row = rows[0];
  return {
    name: row.name,
    age: row.age,
    sex: row.sex,
    fileNo: row.file_no,
    healthId: row.health_id,
    address: row.address,
  };
};

const visitOf = async (patientId, visitId, db) => {
  const { rows } = await db.query(
    `SELECT id, visit_date::text AS visit_date FROM giniflow_visits
      WHERE id = $1 AND patient_id = $2`,
    [visitId, patientId],
  );
  if (!rows.length) throw httpError(404, "That visit isn't this patient's");
  return rows[0];
};

const signerOf = async (doctorId, db) => {
  const { rows } = await db.query(
    `SELECT id, name, role, specialty, qualification, license_no FROM doctors WHERE id = $1`,
    [doctorId],
  );
  return rows[0] || null;
};

const refusalFor = async (signer, visitId, db) => {
  if (!signer || normalizeRole(signer.role) !== ROLES.CONSULTANT) {
    return httpError(403, CONSULTANT_ONLY);
  }
  const { readOnly, ownerName } = await visitOwnership(visitId, signer.id, db);
  if (readOnly) {
    return httpError(
      403,
      `${ownerName || "Another consultant"} is assigned to this patient — only they can issue a certificate for this visit`,
    );
  }
  if (!String(signer.license_no || "").trim()) return httpError(409, NO_REGISTRATION);
  return null;
};

const diagnosisText = async (patientId, db) => {
  const { rows } = await db.query(
    `SELECT diagnosis_id, label, category, sort_order FROM diagnoses
      WHERE patient_id = $1 AND is_active ORDER BY sort_order, id`,
    [patientId],
  );
  return sortDiagnoses(rows)
    .map((d) => d.label)
    .filter(Boolean)
    .join(", ")
    .slice(0, CERTIFICATE_DIAGNOSIS_MAX);
};

const audit = (db, actorId, action, certificateId, details) =>
  db.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'medical_certificate', $3, $4)`,
    [actorId, action, certificateId, JSON.stringify(details)],
  );

export async function certificateContext(patientId, visitId, actorId, db = pool) {
  await requireTable(db);
  const visit = await visitOf(patientId, visitId, db);
  const signer = await signerOf(actorId, db);
  const [patient, diagnosis, refusal, { rows }] = await Promise.all([
    patientOf(patientId, db),
    diagnosisText(patientId, db),
    refusalFor(signer, visitId, db),
    db.query(
      `SELECT ${COLUMNS} FROM medical_certificates c
        WHERE c.patient_id = $1 ORDER BY c.issued_at DESC, c.id DESC`,
      [patientId],
    ),
  ]);
  return {
    patient,
    diagnosis,
    visitDate: visit.visit_date,
    canIssue: !refusal,
    blockedReason: refusal?.message || null,
    certificates: rows.map(shape),
  };
}

export async function issueCertificate(patientId, input, actorId, db = pool) {
  await requireTable(db);
  return inTransaction(async (client) => {
    await visitOf(patientId, input.visitId, client);
    const signer = await signerOf(actorId, client);
    const refusal = await refusalFor(signer, input.visitId, client);
    if (refusal) throw refusal;
    const patient = await patientOf(patientId, client);
    const doctor = {
      name: signer.name,
      designation: signer.specialty,
      qualification: signer.qualification,
      registrationNumber: signer.license_no.trim(),
    };
    const leave = input.type === "sick_leave";
    const { rows } = await client.query(
      `INSERT INTO medical_certificates AS c
         (patient_id, visit_id, doctor_id, cert_type, title, body, diagnosis,
          from_date, to_date, resume_date, patient_snapshot, doctor_snapshot)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING ${COLUMNS}`,
      [
        patientId,
        input.visitId,
        signer.id,
        input.type,
        input.title,
        input.body,
        input.diagnosis || null,
        leave ? input.fromDate : null,
        leave ? input.toDate : null,
        input.type === "fitness" ? input.resumeDate : null,
        JSON.stringify(patient),
        JSON.stringify(doctor),
      ],
    );
    const certificate = shape(rows[0]);
    await audit(client, signer.id, "medical_certificate_issued", certificate.id, {
      patientId,
      visitId: input.visitId,
      number: certificate.number,
      type: certificate.type,
    });
    return certificate;
  }, db);
}

export async function certificatePdf(patientId, certificateId, actorId, db = pool) {
  await requireTable(db);
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM medical_certificates c WHERE c.id = $1 AND c.patient_id = $2`,
    [certificateId, patientId],
  );
  if (!rows.length) throw httpError(404, "Certificate not found");
  const certificate = shape(rows[0]);
  const pdf = await generateMedicalCertificatePdf({
    certificate,
    patient: rows[0].patient_snapshot,
    doctor: rows[0].doctor_snapshot,
  });
  await audit(db, actorId, "medical_certificate_printed", certificate.id, {
    patientId,
    number: certificate.number,
  });
  return { pdf, fileName: `${certificate.number}.pdf` };
}
