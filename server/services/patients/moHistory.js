import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { tableReady } from "../slots/readiness.js";
import { MO_HISTORY_STALE } from "../../../shared/moHistory.js";

const historyReady = tableReady("patient_mo_history_versions");

const NOT_READY =
  "Patient history needs a database update first. Ask an administrator to run the patient history migration.";

const shape = (row) => ({
  id: row.id,
  versionNo: row.version_no,
  body: row.body,
  authorName: row.author_name,
  createdAt: new Date(row.created_at).toISOString(),
});

const versionsOf = async (patientId, db) => {
  const { rows } = await db.query(
    `SELECT h.id::int AS id, h.body, h.created_at, d.name AS author_name,
            row_number() OVER (ORDER BY h.id)::int AS version_no
       FROM patient_mo_history_versions h
       LEFT JOIN doctors d ON d.id = h.created_by
      WHERE h.patient_id = $1
      ORDER BY h.id DESC`,
    [patientId],
  );
  return rows.map(shape);
};

export async function listMoHistory(patientId, db = pool) {
  if (!(await historyReady())) return { ready: false, versions: [] };
  return { ready: true, versions: await versionsOf(patientId, db) };
}

export async function saveMoHistory(patientId, { body, baseVersionId }, actorId, db = pool) {
  if (!(await historyReady())) throw httpError(409, NOT_READY, { code: "mo_history_unavailable" });
  return inTransaction(async (client) => {
    const patient = await client.query(`SELECT id FROM patients WHERE id = $1 FOR NO KEY UPDATE`, [
      patientId,
    ]);
    if (!patient.rows.length) throw httpError(404, "Patient not found");
    const versions = await versionsOf(patientId, client);
    const latest = versions[0];
    if (latest?.body === body) return { ready: true, versions };
    if ((latest?.id ?? 0) !== baseVersionId) {
      throw httpError(
        409,
        `${latest?.authorName || "Someone"} changed this history since you opened it. Check the latest version before saving.`,
        { code: MO_HISTORY_STALE },
      );
    }
    const inserted = await client.query(
      `INSERT INTO patient_mo_history_versions (patient_id, body, created_by)
       VALUES ($1, $2, $3) RETURNING id::int AS id`,
      [patientId, body, actorId],
    );
    await client.query(
      `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
       VALUES ($1, 'patient_history.save', 'patient', $2, $3)`,
      [actorId, patientId, JSON.stringify({ versionId: inserted.rows[0].id })],
    );
    return { ready: true, versions: await versionsOf(patientId, client) };
  }, db);
}
