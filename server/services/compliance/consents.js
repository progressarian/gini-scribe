import pool from "../../config/db.js";
import {
  CONSENT_PURPOSES,
  NOTICE_VERSION,
  giverProblems,
  isMinor,
} from "../../../shared/privacyConsent.js";
import { httpError } from "../billing/transaction.js";

const UNDEFINED_TABLE = "42P01";

const whenReady = async (read, fallback) => {
  try {
    return await read();
  } catch (e) {
    if (e.code === UNDEFINED_TABLE) return fallback;
    throw e;
  }
};

export async function recordConsents(patientId, consents, doctorId, db = pool) {
  const answers = CONSENT_PURPOSES.map((p) => p.value)
    .filter((purpose) => consents?.[purpose])
    .map((purpose) => ({ purpose, status: consents[purpose] }));
  if (!answers.length) return;
  const byGuardian = consents.given_by === "guardian";
  await db.query(
    `INSERT INTO patient_consents (patient_id, purpose, status, notice_version, captured_by,
                                   given_by, guardian_name, guardian_relation)
     SELECT $1, a.purpose, a.status, $2, $3, $5, $6, $7
       FROM jsonb_to_recordset($4::jsonb) AS a(purpose text, status text)`,
    [
      patientId,
      NOTICE_VERSION,
      doctorId,
      JSON.stringify(answers),
      byGuardian ? "guardian" : "patient",
      byGuardian ? consents.guardian_name.trim() : null,
      byGuardian ? consents.guardian_relation : null,
    ],
  );
}

export async function patientConsents(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT c.id, c.purpose, c.status, c.notice_version, c.created_at,
            c.given_by, c.guardian_name, c.guardian_relation, d.name AS captured_by_name
       FROM patient_consents c
       LEFT JOIN doctors d ON d.id = c.captured_by
      WHERE c.patient_id = $1
      ORDER BY c.id DESC`,
    [patientId],
  );
  const current = Object.fromEntries(
    CONSENT_PURPOSES.map((p) => [p.value, rows.find((r) => r.purpose === p.value) || null]),
  );
  const patient = await db.query("SELECT dob, age FROM patients WHERE id = $1", [patientId]);
  return { current, history: rows, minor: isMinor(patient.rows[0]) };
}

export async function saveConsents(patientId, consents, doctorId, db = pool) {
  const { rows } = await db.query("SELECT dob, age FROM patients WHERE id = $1", [patientId]);
  if (!rows[0]) throw httpError(404, "Patient not found");
  const withdrawOnly = CONSENT_PURPOSES.every((p) =>
    [undefined, "withdrawn"].includes(consents[p.value]),
  );
  const problems = giverProblems(consents, { minor: !withdrawOnly && isMinor(rows[0]) });
  if (Object.keys(problems).length) {
    throw Object.assign(httpError(400, Object.values(problems)[0]), { fields: problems });
  }
  const { current } = await patientConsents(patientId, db);
  const withdrawing = Object.keys(consents).find(
    (purpose) => consents[purpose] === "withdrawn" && current[purpose]?.status !== "granted",
  );
  if (withdrawing) throw httpError(409, "Only an agreement that was given can be withdrawn");
  await recordConsents(patientId, consents, doctorId, db);
  return patientConsents(patientId, db);
}

export const messagesRefused = (patientId, db = pool) =>
  whenReady(async () => {
    if (!patientId) return false;
    const { rows } = await db.query(
      `SELECT status FROM patient_consents
        WHERE patient_id = $1 AND purpose = 'messages' ORDER BY id DESC LIMIT 1`,
      [patientId],
    );
    return Boolean(rows.length) && rows[0].status !== "granted";
  }, false);

export const patientsRefusingMessages = (patientIds, db = pool) =>
  whenReady(async () => {
    const { rows } = await db.query(
      `SELECT DISTINCT ON (patient_id) patient_id AS id, status FROM patient_consents
        WHERE patient_id = ANY($1::int[]) AND purpose = 'messages'
        ORDER BY patient_id, id DESC`,
      [patientIds],
    );
    return new Set(rows.filter((r) => r.status !== "granted").map((r) => r.id));
  }, new Set());

export const patientsWithoutConsent = (patientIds, db = pool) =>
  whenReady(async () => {
    const ids = [...new Set(patientIds)];
    if (!ids.length) return new Set();
    const { rows } = await db.query(
      `SELECT p.id FROM unnest($1::int[]) AS p(id)
        WHERE NOT EXISTS (SELECT 1 FROM patient_consents c WHERE c.patient_id = p.id)`,
      [ids],
    );
    return new Set(rows.map((r) => r.id));
  }, new Set());
