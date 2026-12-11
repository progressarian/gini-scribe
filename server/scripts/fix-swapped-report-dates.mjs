import "../loadEnv.js";
import { appendFileSync } from "node:fs";
import pool from "../config/db.js";
import { swapDayAndMonth, withDayFirstDates } from "../../shared/reportDate.js";
import { NOTE_LAB_SOURCES } from "../services/lab/labSources.js";
import { syncBiomarkersFromLatestLabs } from "../services/healthray/db.js";

const APPLY = process.argv.includes("--apply");
const BACKUP = process.argv.find((a) => a.startsWith("--backup="))?.slice("--backup=".length);
if (APPLY && !BACKUP) throw new Error("--apply needs --backup=<file outside the repo>");

async function assertDatabaseCalm() {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS slow FROM pg_stat_activity
      WHERE datname = current_database() AND state = 'active'
        AND xact_start < NOW() - INTERVAL '30 seconds' AND pid <> pg_backend_pid()
        AND backend_type = 'client backend'`,
  );
  if (rows[0].slow > 3) throw new Error(`${rows[0].slow} long-running queries — try again later`);
}

async function swappedDocuments() {
  const { rows } = await pool.query(
    `SELECT id, extracted_data->>'report_date' AS wrong, doc_date::text AS right
       FROM documents
      WHERE doc_type = 'lab_report' AND extracted_data->>'report_date' <> doc_date::text
      ORDER BY id`,
  );
  return rows.filter((d) => swapDayAndMonth(d.wrong) === d.right);
}

async function correctLabDates(client, doc, patientId) {
  const notes = await client.query(
    `DELETE FROM lab_results n
      USING lab_results l
      WHERE l.document_id = $1 AND l.test_date = $2::date
        AND n.patient_id = l.patient_id AND n.canonical_name = l.canonical_name
        AND n.test_date = $3::date AND n.source = ANY($4::text[])
        AND n.patient_id = $5
      RETURNING n.*`,
    [doc.id, doc.wrong, doc.right, NOTE_LAB_SOURCES, patientId],
  );
  const repeats = await client.query(
    `DELETE FROM lab_results l
      WHERE l.document_id = $1 AND l.test_date = $2::date
        AND EXISTS (SELECT 1 FROM lab_results o
                     WHERE o.patient_id = l.patient_id AND o.canonical_name = l.canonical_name
                       AND o.test_date = $3::date AND o.id <> l.id AND o.result = l.result)
      RETURNING l.*`,
    [doc.id, doc.wrong, doc.right],
  );
  const moved = await client.query(
    `UPDATE lab_results SET test_date = $3::date
      WHERE document_id = $1 AND test_date = $2::date RETURNING id`,
    [doc.id, doc.wrong, doc.right],
  );
  return { notes: notes.rows, repeats: repeats.rows, moved: moved.rows.map((r) => r.id) };
}

async function correctBiomarkerDates(client, doc, patientId) {
  const { rows } = await client.query(
    `SELECT id, biomarkers->'_lab_dates' AS dates FROM appointments
      WHERE patient_id = $1 AND appointment_date >= $2::date
        AND jsonb_typeof(biomarkers->'_lab_dates') = 'object'
      FOR UPDATE`,
    [patientId, doc.right],
  );
  const changed = [];
  for (const appt of rows) {
    const entries = Object.entries(appt.dates);
    if (!entries.some(([, date]) => date === doc.wrong)) continue;
    const dates = Object.fromEntries(
      entries.map(([key, date]) => [key, date === doc.wrong ? doc.right : date]),
    );
    await client.query(
      `UPDATE appointments SET biomarkers = jsonb_set(biomarkers, '{_lab_dates}', $2::jsonb)
        WHERE id = $1`,
      [appt.id, JSON.stringify(dates)],
    );
    changed.push({ id: appt.id, before: appt.dates });
  }
  return changed;
}

async function fixDocument(doc) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT patient_id, extracted_data FROM documents
        WHERE id = $1 AND extracted_data->>'report_date' = $2 FOR UPDATE`,
      [doc.id, doc.wrong],
    );
    if (!rows.length) {
      await client.query("ROLLBACK");
      return null;
    }
    const { patient_id: patientId, extracted_data: extracted } = rows[0];
    const labs = await correctLabDates(client, doc, patientId);
    const appointments = await correctBiomarkerDates(client, doc, patientId);
    const { report_date, collection_date } = withDayFirstDates(extracted, doc.right);
    await client.query(
      `UPDATE documents SET extracted_data = extracted_data || $2::jsonb WHERE id = $1`,
      [doc.id, JSON.stringify({ report_date, collection_date: collection_date ?? null })],
    );
    if (APPLY) {
      const entry = {
        doc,
        patientId,
        collection_date: extracted.collection_date,
        labs,
        appointments,
      };
      appendFileSync(BACKUP, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    }
    await client.query(APPLY ? "COMMIT" : "ROLLBACK");
    return { patientId, labs, appointments };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function refreshBiomarkers(patientId) {
  const { rows } = await pool.query(
    `SELECT id FROM appointments WHERE patient_id = $1
      ORDER BY appointment_date DESC NULLS LAST LIMIT 1`,
    [patientId],
  );
  if (rows[0]) await syncBiomarkersFromLatestLabs(patientId, rows[0].id);
}

try {
  await assertDatabaseCalm();
  const docs = await swappedDocuments();
  console.log(`${APPLY ? "APPLY" : "DRY RUN"}: ${docs.length} reports with day and month swapped`);
  const total = { moved: 0, notes: 0, repeats: 0, appointments: 0 };
  const patients = new Set();
  for (const doc of docs) {
    const fixed = await fixDocument(doc);
    if (!fixed) continue;
    patients.add(fixed.patientId);
    const counts = {
      moved: fixed.labs.moved.length,
      notes: fixed.labs.notes.length,
      repeats: fixed.labs.repeats.length,
      appointments: fixed.appointments.length,
    };
    for (const key of Object.keys(total)) total[key] += counts[key];
    console.log(`doc ${doc.id} ${doc.wrong} → ${doc.right}`, JSON.stringify(counts));
  }
  if (APPLY) for (const patientId of patients) await refreshBiomarkers(patientId);
  console.log(`patients ${patients.size}`, JSON.stringify(total));
} finally {
  await pool.end();
}
