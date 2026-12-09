import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { writeLabAudit } from "./audit.js";

export async function listReportSampleTypes(db = pool) {
  const { rows } = await db.query(
    `SELECT r.id, r.name,
            COALESCE(array_agg(l.sample_type_id ORDER BY t.sort) FILTER (WHERE l.sample_type_id IS NOT NULL),
                     '{}') AS sample_type_ids
       FROM lab_report_catalog r
       LEFT JOIN lab_report_sample_types l ON l.report_id = r.id
       LEFT JOIN lab_sample_types t ON t.id = l.sample_type_id
      WHERE COALESCE(r.is_active, TRUE)
      GROUP BY r.id, r.name
      ORDER BY (count(l.sample_type_id) = 0) DESC, lower(r.name)`,
  );
  return rows.map((row) => ({
    reportId: String(row.id),
    name: row.name,
    sampleTypeIds: row.sample_type_ids.map(Number),
  }));
}

export function setReportSampleTypes(reportId, sampleTypeIds, actorId, db = pool) {
  const wanted = [...new Set(sampleTypeIds.map(Number))].sort((a, b) => a - b);
  return inTransaction(async (client) => {
    const { rows: report } = await client.query(
      `SELECT id, name FROM lab_report_catalog
        WHERE id = $1 AND COALESCE(is_active, TRUE) FOR UPDATE`,
      [reportId],
    );
    if (!report[0]) throw httpError(404, "That report is not available");
    if (wanted.length) {
      const { rows: known } = await client.query(
        `SELECT id FROM lab_sample_types WHERE id = ANY($1::int[]) AND is_active`,
        [wanted],
      );
      if (known.length !== wanted.length) {
        throw httpError(400, "Choose sample types that are switched on");
      }
    }
    const { rows: before } = await client.query(
      `SELECT sample_type_id FROM lab_report_sample_types WHERE report_id = $1 ORDER BY 1`,
      [reportId],
    );
    const previous = before.map((row) => row.sample_type_id);
    if (previous.join() === wanted.join())
      return { reportId: String(reportId), sampleTypeIds: wanted };
    await client.query(
      `DELETE FROM lab_report_sample_types WHERE report_id = $1 AND NOT (sample_type_id = ANY($2::int[]))`,
      [reportId, wanted],
    );
    await client.query(
      `INSERT INTO lab_report_sample_types (report_id, sample_type_id)
       SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING`,
      [reportId, wanted],
    );
    await writeLabAudit(client, {
      actorId,
      entity: "report_sample_type",
      entityId: reportId,
      action: "set",
      before: { reportName: report[0].name, sampleTypeIds: previous },
      after: { reportName: report[0].name, sampleTypeIds: wanted },
    });
    return { reportId: String(reportId), sampleTypeIds: wanted };
  }, db);
}
