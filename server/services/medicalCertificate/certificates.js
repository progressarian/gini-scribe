import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { tableReady } from "../slots/readiness.js";
import { visitOwnership } from "../giniflow/doctorStation.js";
import { generateMedicalCertificatePdf } from "../prescriptionHtmlPdf.js";
import { normalizeRole, ROLES } from "../../../shared/permissions.js";
import { CERTIFICATE_TITLE, certificateNumber } from "../../../shared/medicalCertificate.js";

const certificatesReady = tableReady("medical_certificates");

const NOT_READY =
  "Medical certificates need a database update first. Ask an administrator to run the medical certificate migration.";
const CONSULTANT_ONLY =
  "Only a consultant can issue a medical certificate — it is signed in their name";

const COLUMNS = `
  c.id, c.title, c.body, c.patient_snapshot, c.doctor_snapshot, c.issued_at,
  (c.issued_at AT TIME ZONE 'Asia/Kolkata')::date::text AS issued_on`;

const shape = (row) => ({
  id: row.id,
  number: certificateNumber(row.id, row.issued_on.slice(0, 4)),
  title: row.title,
  body: row.body,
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

const requireVisit = async (patientId, visitId, db) => {
  const { rows } = await db.query(
    `SELECT 1 FROM giniflow_visits WHERE id = $1 AND patient_id = $2`,
    [visitId, patientId],
  );
  if (!rows.length) throw httpError(404, "That visit isn't this patient's");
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
  return null;
};

const audit = (db, actorId, action, certificateId, details) =>
  db.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'medical_certificate', $3, $4)`,
    [actorId, action, certificateId, JSON.stringify(details)],
  );

export async function certificateContext(patientId, visitId, actorId, db = pool) {
  await requireTable(db);
  await requireVisit(patientId, visitId, db);
  const signer = await signerOf(actorId, db);
  const [patient, refusal, { rows }] = await Promise.all([
    patientOf(patientId, db),
    refusalFor(signer, visitId, db),
    db.query(
      `SELECT ${COLUMNS} FROM medical_certificates c
        WHERE c.patient_id = $1 ORDER BY c.issued_at DESC, c.id DESC`,
      [patientId],
    ),
  ]);
  return {
    patient,
    canIssue: !refusal,
    blockedReason: refusal?.message || null,
    certificates: rows.map(shape),
  };
}

export async function issueCertificate(patientId, input, actorId, db = pool) {
  await requireTable(db);
  return inTransaction(async (client) => {
    await requireVisit(patientId, input.visitId, client);
    const signer = await signerOf(actorId, client);
    const refusal = await refusalFor(signer, input.visitId, client);
    if (refusal) throw refusal;
    const patient = await patientOf(patientId, client);
    const doctor = {
      name: signer.name,
      designation: signer.specialty,
      qualification: signer.qualification,
      registrationNumber: String(signer.license_no || "").trim() || null,
    };
    const { rows } = await client.query(
      `INSERT INTO medical_certificates AS c
         (patient_id, visit_id, doctor_id, cert_type, title, body,
          patient_snapshot, doctor_snapshot)
       VALUES ($1, $2, $3, 'custom', $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [
        patientId,
        input.visitId,
        signer.id,
        CERTIFICATE_TITLE,
        input.body,
        JSON.stringify(patient),
        JSON.stringify(doctor),
      ],
    );
    const certificate = shape(rows[0]);
    await audit(client, signer.id, "medical_certificate_issued", certificate.id, {
      patientId,
      visitId: input.visitId,
      number: certificate.number,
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
