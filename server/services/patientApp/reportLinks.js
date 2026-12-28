// "Your report is ready" — share links and push for lab reports.
//
// A share link is an opaque 32-byte token in report_share_links, valid for
// LINK_TTL_DAYS, behind https://<site>/r/<token>. Staff paste it into WhatsApp
// themselves (the scribe shows Copy / Share on WhatsApp — no MSG91 template).
// On a phone with the app the link opens the app on the report (Android App
// Links / iOS universal links); otherwise the web page shows the report.
//
// The public payload is deliberately small: patient name, report title/date,
// values with flags, and a short-lived signed file URL. No phone, file number
// or other records — the token is a bearer secret and may be forwarded.
//
// notifyReportReady never throws: a failed push or link must not fail the
// upload that triggered it.
import crypto from "node:crypto";
import pool from "../../config/db.js";
import { assertNotHeld } from "../giniflow/cancelHold.js";
import { patientTitleOf } from "../lab/labReportName.js";
import { notifyPatient } from "./notifications.js";

const LINK_TTL_DAYS = 30;
const REPORT_KIND = "lab_report";
const FRESH_REPORT_DAYS = 3;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export const publicSiteUrl = () =>
  String(process.env.PUBLIC_SITE_URL || "https://scribe.ginihealth.com").replace(/\/+$/, "");

export const reportLinkUrl = (token) => `${publicSiteUrl()}/r/${token}`;

export const newShareToken = () => crypto.randomBytes(32).toString("base64url");

export async function liveQrToken(documentId, db = pool) {
  const { rows } = await db.query(
    `SELECT token FROM report_share_links
      WHERE document_id = $1 AND purpose = 'print_qr' AND revoked_at IS NULL`,
    [documentId],
  );
  return rows[0]?.token ?? null;
}

export const saveQrToken = ({ token, patientId, documentId, createdBy }, db = pool) =>
  db.query(
    `INSERT INTO report_share_links (token, patient_id, document_id, expires_at, created_by, purpose)
     VALUES ($1, $2, $3, NULL, $4, 'print_qr')`,
    [token, patientId, documentId, createdBy],
  );

export const revokeQr = (documentId, db = pool) =>
  db.query(
    `UPDATE report_share_links SET revoked_at = NOW()
      WHERE document_id = $1 AND purpose = 'print_qr' AND revoked_at IS NULL`,
    [documentId],
  );

export async function closeReportLinks(documentId, db = pool) {
  await db.query(
    `UPDATE report_share_links SET revoked_at = NOW() WHERE document_id = $1 AND revoked_at IS NULL`,
    [documentId],
  );
  await db.query(
    `UPDATE patient_notifications SET read_at = NOW()
      WHERE kind = $1 AND data->>'documentId' = $2 AND read_at IS NULL
        AND patient_id = (SELECT patient_id FROM documents WHERE id = $3)`,
    [REPORT_KIND, String(documentId), documentId],
  );
}

async function documentFor({ documentId, labOrderId }, db) {
  const { rows } = await db.query(
    `SELECT d.id, d.patient_id, d.title, d.source, d.doc_date::text AS doc_date,
            d.giniflow_lab_order_id,
            (SELECT r.snapshot FROM lab_reports r WHERE r.document_id = d.id
              ORDER BY r.version DESC LIMIT 1) AS snapshot
       FROM documents d
      WHERE ($1::int IS NOT NULL AND d.id = $1::int)
         OR ($2::uuid IS NOT NULL AND d.giniflow_lab_order_id = $2::uuid)
      ORDER BY d.id DESC
      LIMIT 1`,
    [documentId ?? null, labOrderId ?? null],
  );
  if (!rows.length) return null;
  const { snapshot, source, ...doc } = rows[0];
  return { ...doc, title: patientTitleOf({ title: doc.title, source, snapshot }) };
}

export const reportReadyText = (name) => {
  const fullName = String(name || "")
    .trim()
    .replace(/\s+/g, " ");
  return `Hello${fullName ? ` ${fullName}` : ""}, your lab report from Gini Health is ready.`;
};

export async function reportMessageFor(documentId, db = pool) {
  const { rows } = await db.query(
    `SELECT p.name, p.phone FROM documents d JOIN patients p ON p.id = d.patient_id WHERE d.id = $1`,
    [documentId],
  );
  if (!rows.length) throw Object.assign(new Error("Report not found"), { status: 404 });
  return { phone: rows[0].phone, text: reportReadyText(rows[0].name) };
}

export async function createShareLink(
  { documentId, labOrderId = null, createdBy = null },
  db = pool,
) {
  const doc = await documentFor({ documentId, labOrderId }, db);
  if (!doc) throw Object.assign(new Error("Report not found"), { status: 404 });
  const { rows: live } = await db.query(
    `SELECT token, expires_at FROM report_share_links
      WHERE document_id = $1 AND purpose = 'share' AND revoked_at IS NULL
        AND expires_at > NOW() + INTERVAL '7 days'
      ORDER BY created_at DESC LIMIT 1`,
    [doc.id],
  );
  if (live.length) {
    return { token: live[0].token, url: reportLinkUrl(live[0].token), document: doc };
  }
  const token = newShareToken();
  await db.query(
    `INSERT INTO report_share_links
       (token, patient_id, document_id, lab_order_id, expires_at, created_by)
     VALUES ($1, $2, $3, $4, NOW() + make_interval(days => $5), $6)`,
    [token, doc.patient_id, doc.id, doc.giniflow_lab_order_id, LINK_TTL_DAYS, createdBy],
  );
  return { token, url: reportLinkUrl(token), document: doc };
}

const settleReportNotice = (document, db) =>
  db
    .query(
      `UPDATE patient_notifications SET read_at = NOW()
        WHERE patient_id = $1 AND kind = $2 AND data->>'documentId' = $3 AND read_at IS NULL`,
      [document.patient_id, REPORT_KIND, String(document.id)],
    )
    .catch((e) => console.warn("[reportLinks] could not settle:", e.message));

export async function notifyReportReady({ documentId = null, labOrderId = null }, db = pool) {
  try {
    const { token, url, document } = await createShareLink({ documentId, labOrderId }, db);
    await settleReportNotice(document, db);
    const result = await notifyPatient(document.patient_id, {
      kind: REPORT_KIND,
      title: "Your lab report is ready",
      message: `${document.title || "Your report"} is ready to view.`,
      pushText: "Open the app to see your report.",
      data: { documentId: document.id },
      pushData: { token, url },
    });
    return { url, ...result };
  } catch (e) {
    console.warn("[reportLinks] notify failed:", e?.message || e);
    return { sent: 0, error: e?.message || String(e) };
  }
}

export function notifyReportReadyQuietly(target) {
  notifyReportReady(target).catch(() => {});
}

export async function notifySyncedReport({ documentId, caseNo }, db = pool) {
  try {
    await assertNotHeld(db, { caseNo });
    const { rows } = await db.query(
      `SELECT 1 FROM documents d
        WHERE d.id = $1
          AND d.doc_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ${FRESH_REPORT_DAYS}
          AND NOT EXISTS (SELECT 1 FROM documents o
                           WHERE o.patient_id = d.patient_id AND o.notes = d.notes
                             AND o.id <> d.id)`,
      [documentId],
    );
    if (rows.length) await notifyReportReady({ documentId }, db);
  } catch (e) {
    console.warn("[reportLinks] synced report not announced:", e?.message || e);
  }
}

const reportRow = (testDate) => (row) => ({
  test_name: row.name,
  value: row.result,
  unit: row.unit,
  flag: row.flag || null,
  ref_range: row.refRange || null,
  test_date: testDate,
});

const snapshotSections = ({ sections }, testDate) =>
  sections.map(({ groupName, rows }) => ({
    name: groupName || null,
    rows: rows.map(reportRow(testDate)),
  }));

const storedSections = (values) => {
  const panels = new Map();
  for (const { panel_name: panel, result, result_text: text, ...value } of values) {
    const row = { ...value, value: result ?? text };
    panels.set(panel || null, [...(panels.get(panel || null) || []), row]);
  }
  return [...panels].map(([name, rows]) => ({ name, rows }));
};

export async function resolveShareLink(token, db = pool) {
  if (!TOKEN_RE.test(String(token || ""))) return null;
  const { rows } = await db.query(
    `UPDATE report_share_links
        SET opened_count = opened_count + 1, last_opened_at = NOW()
      WHERE token = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())
      RETURNING patient_id, document_id, expires_at`,
    [token],
  );
  if (!rows.length) return null;
  const link = rows[0];
  const [{ rows: docs }, { rows: patients }, { rows: values }, { rows: issued }] =
    await Promise.all([
      db.query(
        `SELECT id, title, source, doc_type, doc_date::text AS doc_date, file_name
         FROM documents WHERE id = $1 AND patient_id = $2`,
        [link.document_id, link.patient_id],
      ),
      db.query(`SELECT name FROM patients WHERE id = $1`, [link.patient_id]),
      db.query(
        `SELECT panel_name, test_name, result, result_text, unit, flag, ref_range, test_date::text AS test_date
         FROM lab_results WHERE document_id = $1 AND patient_id = $2
        ORDER BY panel_name NULLS LAST, test_name`,
        [link.document_id, link.patient_id],
      ),
      db.query(
        `SELECT snapshot FROM lab_reports WHERE document_id = $1 AND patient_id = $2
        ORDER BY version DESC LIMIT 1`,
        [link.document_id, link.patient_id],
      ),
    ]);
  if (!docs.length) return null;
  const snapshot = issued[0]?.snapshot ?? null;
  const sections = snapshot ? snapshotSections(snapshot, docs[0].doc_date) : storedSections(values);
  return {
    patientId: link.patient_id,
    document: { ...docs[0], title: patientTitleOf({ ...docs[0], snapshot }) },
    firstName:
      String(patients[0]?.name || "")
        .trim()
        .split(/\s+/)[0] || null,
    patientName: snapshot?.patient?.name || String(patients[0]?.name || "").trim() || null,
    amended: snapshot?.amended === true,
    referrer: snapshot?.patient?.referrer || null,
    collected: snapshot?.dates?.collected ?? null,
    reported: snapshot?.dates?.reported ?? null,
    sections,
    values: snapshot
      ? snapshot.sections.flatMap(({ rows }) =>
          rows.filter((row) => !row.shared).map(reportRow(docs[0].doc_date)),
        )
      : sections.flatMap(({ rows }) => rows),
    expiresAt: link.expires_at,
  };
}
