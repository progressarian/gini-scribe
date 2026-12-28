import pool from "../../config/db.js";
import { STORAGE_BUCKET, SUPABASE_SERVICE_KEY, SUPABASE_URL } from "../../config/storage.js";
import { t as clipText } from "../../utils/helpers.js";
import { LAB_SIDE, LAB_SIDE_LABEL, sideOfTest } from "../../../shared/labRoute.js";
import { issuedReportDoc } from "../lab/labReportIssue.js";
import { notifyReportReadyQuietly } from "../patientApp/reportLinks.js";
import { assertNotHeld } from "./cancelHold.js";
import { publish } from "./eventHub.js";
import { syncLabStepsFromLab } from "./journey.js";
import { removeCaseReportAndReopen, removeReportAndReopen } from "./labResults.js";
import {
  inTransaction,
  lockLabOrder,
  makeExtraTheReport,
  stampReportSides,
  writeRouteLog,
} from "./labRouteState.js";
import {
  advanceSample,
  assertReportUploadable,
  caseIsOutsourced,
  checkedReportType,
  outsideCaseRow,
  resolveVisitForCase,
  storeReportObject,
  uploadLabCaseReport,
} from "./labStation.js";
import { listPrintCopies } from "./labPrintCopyFiles.js";
import { forgetOutsidePending } from "./outsidePending.js";
import { refreshOutsideStage } from "./outsideStage.js";
import { ORDER_RESULT_DATE_SQL } from "./testsHold.js";
import { extractInBackground } from "./promote.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

const MIME_BY_EXT = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

const wholeSide = (isOutsourced) => (isOutsourced ? LAB_SIDE.OUTSIDE : LAB_SIDE.INHOUSE);

const ORDER_DOCS_SQL = `
  SELECT d.id, d.file_name, d.mime_type, d.storage_path, d.created_at, d.lab_side,
         d.giniflow_lab_order_id IS NOT NULL AS is_main
    FROM documents d
   WHERE d.giniflow_lab_order_id = $1::uuid OR d.giniflow_extra_report_of = $1::uuid
   ORDER BY d.id`;

const CASE_DOCS_SQL = `
  SELECT d.id, d.file_name, d.mime_type, d.storage_path, d.created_at, d.lab_side,
         COALESCE(d.storage_path = lc.pdf_storage_path, FALSE) AS is_main
    FROM lab_cases lc
    LEFT JOIN patients uid ON uid.file_no = lc.raw_list_json->'patient'->>'healthray_uid'
    JOIN documents d ON d.patient_id = COALESCE(lc.patient_id, uid.id)
     AND (d.storage_path = lc.pdf_storage_path OR d.notes = 'lab_case:' || lc.case_no)
   WHERE lc.case_no = $1
   ORDER BY d.id`;

export const deleteStoredObject = (storagePath) =>
  storagePath
    ? fetch(`${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${storagePath}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` },
      }).catch(() => {})
    : null;

const assertAllowed = (can, side) => {
  if (!can[side]) {
    throw fail(403, `You do not have permission to change ${LAB_SIDE_LABEL[side]} reports`);
  }
};

async function orderSides(orderId, db) {
  const { rows } = await db.query(
    `SELECT o.is_outsourced, o.kind, o.sample_status,
            COALESCE(json_agg(json_build_object('name', t.test_name, 'route', t.lab_route)
                              ORDER BY t.test_name)
                     FILTER (WHERE t.id IS NOT NULL), '[]'::json) AS tests
       FROM giniflow_lab_orders o
       LEFT JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE o.id = $1 GROUP BY o.id`,
    [orderId],
  );
  if (!rows.length || rows[0].kind !== "lab") throw fail(404, "Order not found");
  const own = wholeSide(rows[0].is_outsourced);
  return { own, tests: testsBySide(rows[0].tests, rows[0].is_outsourced) };
}

const testsBySide = (tests, isOutsourced) =>
  Object.fromEntries(
    Object.values(LAB_SIDE).map((side) => [
      side,
      tests.filter((test) => sideOfTest(test.route, isOutsourced) === side).map((t) => t.name),
    ]),
  );

async function caseSides(caseNo, db) {
  const c = await outsideCaseRow(db, caseNo);
  const own = wholeSide(await caseIsOutsourced(db, c));
  return {
    own,
    tests: { [LAB_SIDE.INHOUSE]: [], [LAB_SIDE.OUTSIDE]: [], [own]: c.test_names },
  };
}

const sidesFor = (kind, ref, db) => (kind === "case" ? caseSides(ref, db) : orderSides(ref, db));

const docsFor = async (kind, ref, own, db) => {
  const { rows } = await db.query(kind === "case" ? CASE_DOCS_SQL : ORDER_DOCS_SQL, [ref]);
  return rows.map((row) => ({ ...row, side: row.lab_side || own }));
};

const VALUES_AT_SQL = (column) => `
  SELECT MAX(created_at) AS at FROM lab_results
   WHERE ${column} = $1 AND document_id IS NULL
     AND (result IS NOT NULL OR NULLIF(btrim(result_text), '') IS NOT NULL)`;

const valuesAtFor = async (kind, ref, db) =>
  (await db.query(VALUES_AT_SQL(kind === "case" ? "lab_case_no" : "lab_order_id"), [ref])).rows[0]
    .at;

export async function listAttachments({ kind, ref, can }, db = pool) {
  const { own, tests } = await sidesFor(kind, ref, db);
  const docs = await docsFor(kind, ref, own, db);
  const { rows: added } = await db.query(
    `SELECT l.document_id, COALESCE(d.short_name, d.name) AS by
       FROM giniflow_lab_route_log l LEFT JOIN doctors d ON d.id = l.actor_id
      WHERE l.kind = $1 AND l.ref = $2 AND l.action = 'report_added'`,
    [kind, ref],
  );
  const [savedCopies, issued, valuesAt] = await Promise.all([
    listPrintCopies({ kind, ref }, db),
    issuedReportDoc(kind === "case" ? { caseNo: ref } : { orderId: ref }, db),
    valuesAtFor(kind, ref, db),
  ]);
  const adder = new Map(added.map((row) => [row.document_id, row.by]));
  return {
    kind,
    ref,
    savedCopies,
    issued,
    valuesAt,
    sides: Object.values(LAB_SIDE).map((side) => ({
      side,
      tests: tests[side],
      canAdd: !!can[side] && tests[side].length > 0,
      canDelete: !!can[side],
      files: docs
        .filter((doc) => doc.side === side)
        .map((doc) => ({
          docId: doc.id,
          fileName: doc.file_name,
          mimeType: doc.mime_type,
          uploadedAt: doc.created_at,
          uploadedBy: adder.get(doc.id) ?? null,
        })),
    })),
  };
}

const announce = (visitId, status) => {
  forgetOutsidePending();
  if (visitId) publish({ kind: "lab_order", visitId, status });
};

async function addToOrder(orderId, { side, base64, fileName, mediaType, actorId }, db) {
  const order = await assertReportUploadable(orderId, db);
  await assertNotHeld(db, { orderId });
  const { storagePath, safeName } = await storeReportObject({
    base64,
    fileName,
    mediaType: checkedReportType({ base64, fileName, mediaType }),
    kind: "lab",
    patientId: order.patient_id,
  });
  let saved;
  try {
    saved = await inTransaction(db, async (client) => {
      const locked = await lockLabOrder(client, orderId);
      const own = wholeSide(locked.is_outsourced);
      const names = locked.tests
        .filter((test) => sideOfTest(test.lab_route, locked.is_outsourced) === side)
        .map((test) => test.test_name);
      if (!names.length) {
        throw fail(409, `No test on this order is with the ${LAB_SIDE_LABEL[side].toLowerCase()}`);
      }
      await stampReportSides(client, orderId, own);
      const { rows } = await client.query(
        `INSERT INTO documents
           (patient_id, doc_type, title, file_name, storage_path, mime_type, doc_date,
            source, notes, giniflow_extra_report_of, lab_side)
         SELECT v.patient_id, 'lab_report', $2, $3, $4, $5, (${ORDER_RESULT_DATE_SQL("o", "v")})::date,
                'giniflow_lab', $6, o.id, $7
           FROM giniflow_lab_orders o JOIN giniflow_visits v ON v.id = o.visit_id
          WHERE o.id = $1
         RETURNING id`,
        [
          orderId,
          clipText(names.join(", "), 200),
          clipText(safeName, 200),
          storagePath,
          MIME_BY_EXT[safeName.split(".").pop()?.toLowerCase()] || "application/octet-stream",
          names.join(", "),
          side,
        ],
      );
      const isOwn = side === own;
      if (isOwn && !locked.report_file_url) await makeExtraTheReport(client, orderId, side);
      if (!isOwn) {
        await client.query(
          `UPDATE giniflow_lab_order_tests
              SET outside_uploaded_at = NOW(), outside_sent_at = COALESCE(outside_sent_at, NOW()),
                  outside_sent_by = COALESCE(outside_sent_by, $2)
            WHERE lab_order_id = $1 AND lab_route = 'outside'`,
          [orderId, actorId],
        );
      }
      await writeRouteLog(client, {
        kind: "order",
        ref: orderId,
        action: "report_added",
        tests: names,
        side,
        documentId: rows[0].id,
        fileName: safeName,
        actorId,
      });
      return {
        documentId: rows[0].id,
        finishes: isOwn && locked.sample_status !== "uploaded",
      };
    });
  } catch (e) {
    await deleteStoredObject(storagePath);
    throw e;
  }
  if (saved.finishes) await advanceSample(orderId, { to: "uploaded", actorId }, db);
  announce(order.visit_id, "report_added");
  notifyReportReadyQuietly({ documentId: saved.documentId });
  await extractInBackground(saved.documentId, db);
  return { documentId: saved.documentId, fileName: safeName, finished: saved.finishes };
}

async function addToCase(caseNo, { side, base64, fileName, mediaType, actorId }, db) {
  const { own, tests } = await caseSides(caseNo, db);
  if (side !== own) {
    throw fail(409, `This case is not with the ${LAB_SIDE_LABEL[side].toLowerCase()}`);
  }
  await db.query(
    `UPDATE documents d SET lab_side = $2 FROM lab_cases lc
      WHERE lc.case_no = $1 AND d.storage_path = lc.pdf_storage_path AND d.lab_side IS NULL`,
    [caseNo, own],
  );
  const saved = await uploadLabCaseReport(
    caseNo,
    { base64, fileName, mediaType, actorId, confirmAdditional: true },
    db,
  );
  const { rows } = await db.query(
    `UPDATE documents SET lab_side = $2 WHERE storage_path = $1 RETURNING id`,
    [saved.storagePath, side],
  );
  await writeRouteLog(db, {
    kind: "case",
    ref: caseNo,
    action: "report_added",
    tests: tests[side],
    side,
    documentId: rows[0]?.id ?? null,
    fileName: saved.fileName,
    actorId,
  });
  await refreshOutsideStage(db, [caseNo]);
  announce(await resolveVisitForCase(db, caseNo), "report_added");
  return { documentId: rows[0]?.id ?? null, fileName: saved.fileName, finished: true };
}

export async function addAttachment({ kind, ref, can, ...input }, db = pool) {
  assertAllowed(can, input.side);
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) throw fail(503, "Storage is not configured");
  return kind === "case" ? addToCase(ref, input, db) : addToOrder(ref, input, db);
}

const findDoc = (docs, docId) => {
  const doc = docs.find((row) => row.id === docId);
  if (!doc) throw fail(404, "That report was already deleted. Refresh and try again");
  return doc;
};

const removalLog = (kind, ref, doc, tests, { reason, actorId }) => ({
  kind,
  ref,
  action: "report_removed",
  tests,
  side: doc.side,
  documentId: doc.id,
  fileName: doc.file_name,
  reason,
  actorId,
});

async function removeFromOrder(orderId, { docId, can, reason, actorId }, db) {
  const outcome = await inTransaction(db, async (client) => {
    const order = await lockLabOrder(client, orderId);
    if (!order || order.kind !== "lab") throw fail(404, "Order not found");
    await assertNotHeld(client, { orderId });
    const own = wholeSide(order.is_outsourced);
    await stampReportSides(client, orderId, own);
    const docs = await docsFor("order", orderId, own, client);
    const doc = findDoc(docs, docId);
    assertAllowed(can, doc.side);
    const names = order.tests
      .filter((test) => sideOfTest(test.lab_route, order.is_outsourced) === doc.side)
      .map((test) => test.test_name);
    await writeRouteLog(client, removalLog("order", orderId, doc, names, { reason, actorId }));
    const left = docs.filter((row) => row.id !== doc.id && row.side === doc.side);
    if (doc.is_main && !left.length) return { doc, visitId: order.visit_id, reopens: true };
    await client.query(`DELETE FROM documents WHERE id = $1`, [doc.id]);
    if (doc.is_main) await makeExtraTheReport(client, orderId, doc.side);
    if (!order.is_outsourced && doc.side === LAB_SIDE.OUTSIDE && !left.length) {
      await client.query(
        `UPDATE giniflow_lab_order_tests SET outside_uploaded_at = NULL
          WHERE lab_order_id = $1 AND lab_route = 'outside'`,
        [orderId],
      );
    }
    return { doc, visitId: order.visit_id, reopens: false };
  });
  if (outcome.reopens) await removeReportAndReopen(orderId, { actorId }, db);
  else await deleteStoredObject(outcome.doc.storage_path);
  announce(outcome.visitId, "report_removed");
  return { documentId: docId, reopened: outcome.reopens };
}

async function removeFromCase(caseNo, { docId, can, reason, actorId }, db) {
  const { own, tests } = await caseSides(caseNo, db);
  await assertNotHeld(db, { caseNo });
  const docs = await docsFor("case", caseNo, own, db);
  const doc = findDoc(docs, docId);
  assertAllowed(can, doc.side);
  const next = docs.filter((row) => row.id !== doc.id && row.side === doc.side).pop();
  const reopens = doc.is_main && !next;
  if (reopens) {
    await removeCaseReportAndReopen(caseNo, db);
  } else {
    await inTransaction(db, async (client) => {
      if (doc.is_main) {
        await client.query(`UPDATE lab_cases SET pdf_storage_path = $2 WHERE case_no = $1`, [
          caseNo,
          next.storage_path,
        ]);
      }
      await client.query(`DELETE FROM documents WHERE id = $1`, [doc.id]);
    });
    await deleteStoredObject(doc.storage_path);
  }
  await writeRouteLog(db, removalLog("case", caseNo, doc, tests[doc.side], { reason, actorId }));
  await refreshOutsideStage(db, [caseNo]);
  const visitId = await resolveVisitForCase(db, caseNo);
  if (visitId) await syncLabStepsFromLab(db, visitId);
  announce(visitId, "report_removed");
  return { documentId: docId, reopened: reopens };
}

export async function removeAttachment({ kind, ref, ...input }, db = pool) {
  return kind === "case" ? removeFromCase(ref, input, db) : removeFromOrder(ref, input, db);
}

export async function replaceAttachment({ kind, ref, can, docId, ...input }, db = pool) {
  const { own } = await sidesFor(kind, ref, db);
  const old = findDoc(await docsFor(kind, ref, own, db), docId);
  assertAllowed(can, old.side);
  const added = await addAttachment({ kind, ref, can, side: old.side, ...input }, db);
  if (!added.documentId) throw fail(500, "The new file was not added. The old one is unchanged");
  await db.query(`UPDATE report_share_links SET document_id = $2 WHERE document_id = $1`, [
    docId,
    added.documentId,
  ]);
  await removeAttachment(
    {
      kind,
      ref,
      can,
      docId,
      reason: clipText(`Replaced with ${added.fileName}`, 300),
      actorId: input.actorId,
    },
    db,
  );
  return { documentId: added.documentId, fileName: added.fileName };
}
