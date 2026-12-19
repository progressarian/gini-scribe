// Who a patient-app session may read. Shared by every /api/patient/app/* route
// that takes a hospital patient id, so a new endpoint cannot forget the
// family/dev scoping the clinical chart already enforces.
import pool from "../../config/db.js";
import { listLinkedPatients } from "../../routes/patientAuth.js";
import { getGenieDb } from "../genieImport.js";
import { isPatientBlocked } from "../patientBlockGuard.js";

export const last10 = (p) =>
  String(p || "")
    .replace(/\D/g, "")
    .slice(-10);

const devPhones = () =>
  String(process.env.PATIENT_APP_DEV_PHONES || "")
    .split(",")
    .map(last10)
    .filter((phone) => phone.length === 10);

export function isDevPhone(phone) {
  const l10 = last10(phone);
  if (l10.length !== 10) return false;
  return devPhones().includes(l10);
}

// Hospital patient ids this session may read: its own record plus linked
// family. The dev switcher widens this per request (devPatientId).
export async function familyHospitalIds(patient) {
  const hasPhone = last10(patient.phone).length === 10;
  const linked = hasPhone ? await listLinkedPatients("hospital", patient.phone) : [];
  const own = patient.db === "hospital" ? [Number(patient.id)] : [];
  return [...new Set([...own, ...linked.map((p) => Number(p.id))])].filter(Number.isInteger);
}

// Resolves the hospital patient id a patient-app request is about and checks
// the session may act for it. Sends the error response itself and returns
// null when it may not, so callers just `if (!id) return;`.
export async function authorizeAppPatient(req, res, rawId) {
  const patient = req.patient;
  if (!patient) {
    res.status(401).json({ error: "Patient login required" });
    return null;
  }
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid patient id" });
    return null;
  }
  const allowed =
    (await familyHospitalIds(patient)).includes(id) ||
    (isDevPhone(patient.phone) &&
      (await pool.query("SELECT 1 FROM patients WHERE id = $1", [id])).rowCount > 0);
  if (!allowed) {
    res.status(403).json({ error: "Not allowed" });
    return null;
  }
  if (await isPatientBlocked(id)) {
    res.status(403).json({ error: "Your account is not active.", code: "account_blocked" });
    return null;
  }
  return id;
}

const APP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isAppPatientId = (id) => APP_ID.test(String(id ?? ""));

async function hospitalIdOfAppPatient(appId) {
  const db = getGenieDb();
  if (!db) return null;
  const { data } = await db
    .from("patients")
    .select("gini_patient_id")
    .eq("id", appId)
    .maybeSingle();
  return Number(data?.gini_patient_id) || null;
}

export async function mayActForAppPatient(patient, rawId) {
  const id = String(rawId ?? "")
    .trim()
    .toLowerCase();
  if (/^\d{1,9}$/.test(id)) return (await familyHospitalIds(patient)).includes(Number(id));
  if (!isAppPatientId(id)) return false;
  if (isDevPhone(patient.phone)) return true;
  if (patient.db === "app" && String(patient.id).toLowerCase() === id) return true;
  const linked = await listLinkedPatients("app", patient.phone || "");
  if (linked.some((p) => String(p.id).toLowerCase() === id)) return true;
  const hospitalId = await hospitalIdOfAppPatient(id);
  return hospitalId !== null && (await familyHospitalIds(patient)).includes(hospitalId);
}
