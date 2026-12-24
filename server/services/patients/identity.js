import pool from "../../config/db.js";
import { ENCRYPTION_MISSING, encryptAadhaar, encryptionReady } from "../../utils/aadhaarCrypt.js";
import {
  aadhaarDigits,
  cleanGovtId,
  hasIdNumber,
  identityEditProblems,
  identityProblems,
  schemeNeedsCard,
} from "../../../shared/patientIdentity.js";
import { consentProblems, isMinor } from "../../../shared/privacyConsent.js";

const clean = (v) => (v == null ? "" : String(v).trim());

export async function loadActiveScheme(code, db = pool) {
  if (!code) return null;
  const { rows } = await db.query(
    `SELECT s.code, s.parent_code, s.requires_ref FROM patient_schemes s
       LEFT JOIN patient_schemes p ON p.code = s.parent_code
      WHERE s.code = $1 AND s.is_active AND COALESCE(p.is_active, TRUE)`,
    [code],
  );
  return rows[0] || null;
}

const readIdentity = (p) => ({
  scheme_code: clean(p.scheme_code),
  scheme_ref: clean(p.scheme_ref),
  aadhaar: aadhaarDigits(p.aadhaar),
  govt_id_type: clean(p.govt_id_type),
  govt_id: cleanGovtId(p.govt_id),
});

const missingKey = (identity) =>
  (identity.aadhaar || identity.scheme_ref) && !encryptionReady()
    ? { status: 409, error: ENCRYPTION_MISSING }
    : null;

export async function checkIdentityEdit(p, patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT scheme_code, aadhaar, govt_id, govt_id_type, id_doc_id FROM patients WHERE id = $1`,
    [patientId],
  );
  const current = rows[0];
  if (!current) return { status: 404, error: "Patient not found" };
  const identity = readIdentity({ ...p, scheme_code: p.scheme_code ?? current.scheme_code });
  const scheme = await loadActiveScheme(identity.scheme_code, db);
  const fields = identityEditProblems(identity, current, {
    requiresCard: needsCard(scheme),
    useOtherId: Boolean(identity.govt_id_type),
  });
  if (Object.keys(fields).length) return { fields };
  const blocked = missingKey(identity);
  if (blocked) return blocked;
  if (identity.scheme_code === clean(current.scheme_code)) return { identity, idPending: null };
  const scan = requiredScanKind(identity.scheme_code, scheme);
  const idScanMissing =
    scan === "id_proof" && !current.id_doc_id && (hasIdNumber(identity) || hasIdNumber(current));
  return { identity, idPending: scan === "scheme_card" || idScanMissing };
}

export async function checkNewPatientIdentity(p, db = pool, { askConsent = false } = {}) {
  const identity = readIdentity(p);
  const scheme = await loadActiveScheme(identity.scheme_code, db);
  if (identity.scheme_code && !scheme) {
    return { fields: { scheme_code: "Choose a category from the list." } };
  }
  const fields = {
    ...identityProblems(identity, { requiresCard: needsCard(scheme) }),
    ...(askConsent ? consentProblems(p.consents, { minor: isMinor(p) }) : {}),
  };
  if (Object.keys(fields).length) return { fields };
  const blocked = missingKey(identity);
  if (blocked) return blocked;
  const scan = requiredScanKind(identity.scheme_code, scheme);
  return { identity, requiredScan: scan === "id_proof" && !hasIdNumber(identity) ? null : scan };
}

const needsCard = (scheme) =>
  schemeNeedsCard(scheme?.code, scheme?.parent_code, scheme?.requires_ref);

export const requiredScanKind = (schemeCode, scheme) =>
  !schemeCode ? "id_proof" : needsCard(scheme) ? "scheme_card" : null;

export const identityFailure = (res, { status = 400, error, fields }) =>
  res.status(status).json({
    error: error || Object.values(fields)[0],
    fields,
  });

export const sealIdentity = (value) => (clean(value) ? encryptAadhaar(clean(value)) : null);
