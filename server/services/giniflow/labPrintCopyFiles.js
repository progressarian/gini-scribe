import { LAB_PRINT_COPY_SOURCE } from "../../../shared/labReportLayout.js";

const FOLDER = "giniflow/lab-prints";
const UNSAFE = "[^a-zA-Z0-9-]";

export const printCopyFolder = ({ orderId, caseNo }) =>
  `${FOLDER}/${String(caseNo || orderId).replace(new RegExp(UNSAFE, "g"), "_")}`;

export const PRINT_COPY_COUNT_SQL = (patientId, ref) => `
  (SELECT COUNT(*)::int FROM documents pc
    WHERE pc.patient_id = ${patientId} AND pc.source = '${LAB_PRINT_COPY_SOURCE}'
      AND starts_with(pc.storage_path,
                      '${FOLDER}/' || regexp_replace(${ref}::text, '${UNSAFE}', '_', 'g') || '/'))`;

const PATIENT_SQL = {
  order: `SELECT v.patient_id FROM giniflow_lab_orders o
            JOIN giniflow_visits v ON v.id = o.visit_id WHERE o.id = $1::uuid`,
  case: `SELECT COALESCE(c.patient_id, uid.id) FROM lab_cases c
           LEFT JOIN patients uid ON uid.file_no = c.raw_list_json->'patient'->>'healthray_uid'
          WHERE c.case_no = $1`,
};

export async function listPrintCopies({ kind, ref }, db) {
  const folder = printCopyFolder(kind === "case" ? { caseNo: ref } : { orderId: ref });
  const { rows } = await db.query(
    `SELECT id, file_name, title, created_at FROM documents
      WHERE patient_id IN (${PATIENT_SQL[kind]}) AND source = $2 AND starts_with(storage_path, $3)
      ORDER BY id DESC`,
    [ref, LAB_PRINT_COPY_SOURCE, `${folder}/`],
  );
  return rows.map((row) => ({
    docId: row.id,
    fileName: row.file_name,
    title: row.title,
    uploadedAt: row.created_at,
  }));
}
