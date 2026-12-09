import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { tableReady } from "../slots/readiness.js";
import { sortDiagnoses } from "../../utils/diagnosisSort.js";
import {
  DIAGNOSIS_LINE_MAX,
  DIAGNOSIS_TEXT_STALE,
  diagnosisKey,
  diagnosisLines,
  isListedDiagnosis,
  textFromDiagnoses,
} from "../../../shared/diagnosisText.js";

const textReady = tableReady("patient_diagnosis_text_versions");

const NOT_READY =
  "Editing diagnoses as text needs a database update first. Ask an administrator to run the diagnosis text migration.";
const NEW_STATUS = "Present";

const latestVersion = async (patientId, db) => {
  const { rows } = await db.query(
    `SELECT t.id::int AS id, t.body, t.created_at, d.name AS author_name
       FROM patient_diagnosis_text_versions t
       LEFT JOIN doctors d ON d.id = t.created_by
      WHERE t.patient_id = $1
      ORDER BY t.id DESC LIMIT 1`,
    [patientId],
  );
  const row = rows[0];
  return row
    ? {
        id: row.id,
        body: row.body,
        authorName: row.author_name,
        createdAt: new Date(row.created_at).toISOString(),
      }
    : null;
};

const diagnosisRows = async (patientId, db) =>
  (
    await db.query(
      `SELECT id, diagnosis_id, label, status, category, complication_type, sort_order, is_active
         FROM diagnoses WHERE patient_id = $1
        ORDER BY is_active DESC, updated_at DESC, id DESC`,
      [patientId],
    )
  ).rows;

const chartFallback = async (patientId, db) => {
  const { rows } = await db.query(
    `SELECT opd_diagnoses FROM appointments
      WHERE patient_id = $1 AND jsonb_typeof(opd_diagnoses) = 'array'
        AND jsonb_array_length(opd_diagnoses) > 0
      ORDER BY appointment_date DESC NULLS LAST, id DESC LIMIT 1`,
    [patientId],
  );
  return rows[0]?.opd_diagnoses || [];
};

const describe = async (patientId, version, db) => {
  const rows = await diagnosisRows(patientId, db);
  const active = rows.filter((row) => row.is_active !== false);
  if (!version) {
    const listed = rows.length ? sortDiagnoses(active) : await chartFallback(patientId, db);
    return { version: null, text: textFromDiagnoses(listed), missing: [] };
  }
  const written = new Set(diagnosisLines(version.body).map((line) => line.key));
  const missing = diagnosisLines(textFromDiagnoses(active.filter(isListedDiagnosis)))
    .filter((line) => !written.has(line.key))
    .map((line) => line.label);
  return { version, text: version.body, missing };
};

export async function getDiagnosisText(patientId, db = pool) {
  const ready = await textReady();
  const version = ready ? await latestVersion(patientId, db) : null;
  return { ready, ...(await describe(patientId, version, db)) };
}

export async function writtenDiagnosisText(patientId, db = pool) {
  if (!(await textReady())) return null;
  const version = await latestVersion(patientId, db);
  return version?.body.trim() ? version.body : null;
}

const slugOf = (key, taken) => {
  const base = key.replaceAll(" ", "_").slice(0, 96);
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}_${n}`;
  taken.add(slug);
  return slug;
};

async function syncList(client, patientId, lines, baseLines, actorId) {
  const rows = await diagnosisRows(patientId, client);
  const wanted = new Set(lines.map((line) => line.key));
  const dropped = new Set(baseLines.filter((l) => !wanted.has(l.key)).map((l) => l.key));
  const removed = rows.filter(
    (row) =>
      row.is_active !== false && isListedDiagnosis(row) && dropped.has(diagnosisKey(row.label)),
  );
  if (removed.length) {
    await client.query(
      `UPDATE diagnoses
          SET is_active = FALSE, removed_at = NOW(), removed_by = $2, updated_at = NOW()
        WHERE id = ANY($1::int[]) AND removed_at IS NULL`,
      [removed.map((row) => row.id), actorId],
    );
  }

  const taken = new Set(rows.map((row) => row.diagnosis_id));
  const added = [];
  for (const line of lines) {
    const matches = rows.filter((row) => diagnosisKey(row.label) === line.key);
    if (matches.some((row) => row.is_active !== false && isListedDiagnosis(row))) continue;
    if (matches.length) {
      await client.query(
        `UPDATE diagnoses
            SET label = $2, is_active = TRUE, removed_at = NULL, removed_by = NULL,
                status = CASE WHEN status ILIKE '%absent%' THEN $3 ELSE status END,
                updated_at = NOW()
          WHERE id = $1`,
        [matches[0].id, line.label, NEW_STATUS],
      );
    } else {
      await client.query(
        `INSERT INTO diagnoses (patient_id, diagnosis_id, label, status)
         VALUES ($1, $2, $3, $4)`,
        [patientId, slugOf(line.key, taken), line.label, NEW_STATUS],
      );
    }
    added.push(line.label);
  }
  return { added: added.length, removed: removed.length };
}

export async function saveDiagnosisText(patientId, input, actorId, db = pool) {
  if (!(await textReady())) {
    throw httpError(409, NOT_READY, { code: "diagnosis_text_unavailable" });
  }
  const { body, baseText, baseVersionId } = input;
  const lines = diagnosisLines(body);
  if (lines.some((line) => line.label.length > DIAGNOSIS_LINE_MAX)) {
    throw httpError(400, `Keep each line under ${DIAGNOSIS_LINE_MAX} characters`);
  }
  return inTransaction(async (client) => {
    const patient = await client.query(`SELECT id FROM patients WHERE id = $1 FOR NO KEY UPDATE`, [
      patientId,
    ]);
    if (!patient.rows.length) throw httpError(404, "Patient not found");
    const latest = await latestVersion(patientId, client);
    if (latest?.body !== body) {
      if ((latest?.id ?? 0) !== baseVersionId) {
        throw httpError(
          409,
          `${latest?.authorName || "Someone"} changed the diagnoses since you opened them. Check the saved text before saving.`,
          { code: DIAGNOSIS_TEXT_STALE },
        );
      }
      const changes = await syncList(client, patientId, lines, diagnosisLines(baseText), actorId);
      const inserted = await client.query(
        `INSERT INTO patient_diagnosis_text_versions (patient_id, body, created_by)
         VALUES ($1, $2, $3) RETURNING id::int AS id`,
        [patientId, body, actorId],
      );
      await client.query(
        `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
         VALUES ($1, 'diagnosis_text.save', 'patient', $2, $3)`,
        [actorId, patientId, JSON.stringify({ versionId: inserted.rows[0].id, ...changes })],
      );
    }
    const version = await latestVersion(patientId, client);
    return { ready: true, ...(await describe(patientId, version, client)) };
  }, db);
}
