import { patientAgeSql } from "./patientAgeSql.js";
import pool from "../config/db.js";
import { readReferralSource } from "../crm/registration.js";
import { decryptAadhaarFull, encryptionReady } from "../utils/aadhaarCrypt.js";

export async function findRefNoClash(refNo, exceptPatientId = null, db = pool) {
  if (!refNo) return null;
  const { rows } = await db.query(
    `SELECT id, name, file_no FROM patients
      WHERE (upper(ref_no) = upper($1) OR upper(file_no) = upper($1))
        AND ($2::int IS NULL OR id <> $2::int)
      ORDER BY id
      LIMIT 1`,
    [refNo, exceptPatientId],
  );
  return rows[0] || null;
}

export const refNoClashResponse = (refNo, owner) => ({
  error: `Ref no ${refNo} already belongs to ${owner.name || "another patient"} (${owner.file_no || "no file no"})`,
  field: "ref_no",
});

export const isRefNoUniqueViolation = (e) =>
  e?.code === "23505" && String(e.constraint || "").includes("patients_ref_no_uq");

const onFile = (number) => {
  if (!number) return null;
  const text = String(number);
  return { last4: text.length > 4 ? text.slice(-4) : null };
};

const sealedOnFile = (stored) =>
  stored ? onFile(encryptionReady() ? decryptAadhaarFull(stored) : null) || { last4: null } : null;

export async function registrationDetails(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.phone, ${patientAgeSql("p")} AS age, p.dob, p.sex, p.address, p.email, p.file_no, p.ref_no,
            p.abha_id, p.scheme_code, s.label AS scheme_label, p.scheme_ref, p.aadhaar, p.govt_id,
            p.govt_id_type, p.id_doc_id, p.scheme_card_doc_id
       FROM patients p LEFT JOIN patient_schemes s ON s.code = p.scheme_code
      WHERE p.id = $1`,
    [patientId],
  );
  if (!rows[0]) return null;
  const {
    scheme_code,
    scheme_label,
    scheme_ref,
    aadhaar,
    govt_id,
    govt_id_type,
    id_doc_id,
    scheme_card_doc_id,
    ...details
  } = rows[0];
  return {
    ...details,
    identity: {
      scheme_code: scheme_code || "",
      scheme_label,
      scheme_ref: sealedOnFile(scheme_ref),
      aadhaar: sealedOnFile(aadhaar),
      govt_id: onFile(govt_id),
      govt_id_type: govt_id_type || "",
      has_id_scan: Boolean(id_doc_id),
      has_card_scan: Boolean(scheme_card_doc_id),
    },
    referral: await readReferralSource(patientId),
  };
}
