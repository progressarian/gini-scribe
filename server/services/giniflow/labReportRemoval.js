import pool from "../../config/db.js";
import { auditLabReport, issuedReportDoc, lockedTransaction } from "../lab/labReportIssue.js";
import { closeReportLinks } from "../patientApp/reportLinks.js";
import { deleteStoredObject } from "./labAttachments.js";
import { listPrintCopies } from "./labPrintCopyFiles.js";

const bad = (message, status = 409) => Object.assign(new Error(message), { status });

export async function removeReportPdfs(target, { docIds, reason, actorId = null }, db = pool) {
  const wanted = [...new Set(docIds)];
  const [kind, ref] = target.caseNo ? ["case", target.caseNo] : ["order", target.orderId];
  const removed = await lockedTransaction(target, db, async (client) => {
    const issued = await issuedReportDoc(target, client);
    const copies = await listPrintCopies({ kind, ref }, client);
    const known = new Set([issued?.docId, ...copies.map((copy) => copy.docId)]);
    if (wanted.some((id) => !known.has(id)))
      throw bad("This PDF was already removed or replaced. Refresh and try again");
    const removesIssued = wanted.includes(issued?.docId);
    if (removesIssued) await closeReportLinks(issued.docId, client);
    const { rows } = await client.query(
      `DELETE FROM documents WHERE id = ANY($1::int[]) RETURNING id, title, storage_path`,
      [wanted],
    );
    await auditLabReport(client, {
      actorId,
      action: "remove_lab_report_pdf",
      reportId: issued?.reportId ?? null,
      details: {
        source: ref,
        reason,
        removesIssued,
        documents: rows.map((row) => ({ id: row.id, title: row.title })),
      },
    });
    return {
      removesIssued,
      copyPaths: rows.filter((row) => row.id !== issued?.docId).map((row) => row.storage_path),
    };
  });
  await Promise.all(removed.copyPaths.map(deleteStoredObject));
  return { removed: wanted.length, issuedRemoved: removed.removesIssued };
}
