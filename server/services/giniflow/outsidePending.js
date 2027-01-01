import { labOrderMarks } from "./labOrderMarks.js";
import { patientAgeSql } from "../patientAgeSql.js";
import { CASE_REFERRER_SQL, REFERRER_NAME_SQL, referrerLabel } from "../lab/labReferrer.js";
import pool from "../../config/db.js";
import { LAB_SIDE } from "../../../shared/labRoute.js";
import { SENT_OUTSIDE, UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";
import { IST_TODAY } from "./statusEngine.js";
import { NOT_OUTSIDE_REMOVED_SQL } from "./testsHold.js";
import {
  CASE_PATIENT_JOIN,
  IN_WINDOW_SQL,
  caseAction,
  refreshQueuedOutsideStages,
} from "./outsideStage.js";

export const OUTSIDE_PAGE_SIZE = 50;

const STATUSES = ["collected", "sent", "uploaded"];

const istDay = (column) => `(${column} AT TIME ZONE 'Asia/Kolkata')::date`;

const pendingTtlMs = () => {
  const value = Number(process.env.GINIFLOW_OUTSIDE_PENDING_TTL_MS);
  return Number.isFinite(value) && value >= 0 ? value : 30_000;
};

const NOT_DRAWN_SQL = [...UNDRAWN_SAMPLE_STATUSES, "cancelled"].map((s) => `'${s}'`).join(", ");

const ORDER_TESTS_SQL = `(
  SELECT json_agg(json_build_object(
                    'id', t.id, 'name', t.test_name,
                    'side', COALESCE(t.lab_route,
                                     CASE WHEN o.is_outsourced THEN 'outside' ELSE 'inhouse' END))
                  ORDER BY t.test_name)
    FROM giniflow_lab_order_tests t WHERE t.lab_order_id = o.id)`;

const ORDER_REPORTS_SQL = `(
  SELECT count(*)::int FROM documents d
   WHERE (d.giniflow_lab_order_id = o.id OR d.giniflow_extra_report_of = o.id)
     AND COALESCE(d.lab_side, CASE WHEN o.is_outsourced THEN 'outside' ELSE 'inhouse' END)
         = 'outside')`;

const PENDING_CTE = `
  WITH pending AS (
    SELECT 'order' AS kind, o.id::text AS ref, v.visit_date,
           CASE o.sample_status WHEN '${SENT_OUTSIDE}' THEN 'sent'
                                WHEN 'uploaded' THEN 'uploaded'
                                ELSE 'collected' END AS status,
           p.id AS patient_id, p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex, p.phone,
           (SELECT array_agg(t.test_name ORDER BY t.test_name)
              FROM giniflow_lab_order_tests t WHERE t.lab_order_id = o.id) AS tests,
           (SELECT max(e.occurred_at) FROM giniflow_lab_order_events e
             WHERE e.lab_order_id = o.id AND e.track = 'sample'
               AND e.status = 'sample_collected') AS collected_at,
           sent.occurred_at AS sent_at,
           COALESCE(sender.short_name, sender.name) AS sent_by,
           CASE WHEN o.sample_status = 'uploaded' THEN o.uploaded_at END AS uploaded_at,
           COALESCE(uploader.short_name, uploader.name) AS uploaded_by,
           (SELECT d.id FROM documents d WHERE d.giniflow_lab_order_id = o.id) AS doc_id,
           o.created_at AS created,
           FALSE AS partial,
           ${ORDER_TESTS_SQL} AS test_list,
           ${ORDER_REPORTS_SQL} AS reports,
           ${REFERRER_NAME_SQL("o.ordered_by", "v")} AS referred_by
      FROM giniflow_lab_orders o
      JOIN giniflow_visits v ON v.id = o.visit_id
      JOIN patients p ON p.id = v.patient_id
      LEFT JOIN LATERAL (
        SELECT e.occurred_at, e.actor_id FROM giniflow_lab_order_events e
         WHERE e.lab_order_id = o.id AND e.track = 'sample' AND e.status = '${SENT_OUTSIDE}'
         ORDER BY e.occurred_at DESC LIMIT 1
      ) sent ON TRUE
      LEFT JOIN doctors sender ON sender.id = sent.actor_id
      LEFT JOIN LATERAL (
        SELECT e.actor_id FROM giniflow_lab_order_events e
         WHERE e.lab_order_id = o.id AND e.track = 'sample'
           AND e.status IN ('uploaded', 'report_replaced')
         ORDER BY e.occurred_at DESC LIMIT 1
      ) upload ON TRUE
      LEFT JOIN doctors uploader ON uploader.id = upload.actor_id
     WHERE o.is_outsourced AND o.kind = 'lab'
       AND ${NOT_OUTSIDE_REMOVED_SQL("order", "o.id::text")}
       AND (o.sample_status IN ('sample_collected', '${SENT_OUTSIDE}')
            OR (o.sample_status = 'uploaded' AND ${istDay("o.uploaded_at")} = ${IST_TODAY}))
    UNION ALL
    SELECT 'order', o.id::text, v.visit_date,
           CASE WHEN part.uploaded_at IS NOT NULL THEN 'uploaded'
                WHEN part.sent_at IS NOT NULL THEN 'sent'
                ELSE 'collected' END,
           p.id, p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex, p.phone, part.tests,
           (SELECT max(e.occurred_at) FROM giniflow_lab_order_events e
             WHERE e.lab_order_id = o.id AND e.track = 'sample'
               AND e.status = 'sample_collected'),
           part.sent_at, COALESCE(sender.short_name, sender.name), part.uploaded_at,
           COALESCE(adder.short_name, adder.name),
           added.document_id, o.created_at, TRUE, ${ORDER_TESTS_SQL}, ${ORDER_REPORTS_SQL},
           ${REFERRER_NAME_SQL("o.ordered_by", "v")}
      FROM giniflow_lab_orders o
      JOIN LATERAL (
        SELECT array_agg(t.test_name ORDER BY t.test_name) AS tests,
               CASE WHEN bool_and(t.outside_sent_at IS NOT NULL)
                    THEN max(t.outside_sent_at) END AS sent_at,
               max(t.outside_sent_by) AS sent_by,
               CASE WHEN bool_and(t.outside_uploaded_at IS NOT NULL)
                    THEN max(t.outside_uploaded_at) END AS uploaded_at
          FROM giniflow_lab_order_tests t
         WHERE t.lab_order_id = o.id AND t.lab_route = 'outside'
        HAVING count(*) > 0
      ) part ON TRUE
      JOIN giniflow_visits v ON v.id = o.visit_id
      JOIN patients p ON p.id = v.patient_id
      LEFT JOIN doctors sender ON sender.id = part.sent_by
      LEFT JOIN LATERAL (
        SELECT l.document_id, l.actor_id FROM giniflow_lab_route_log l
          JOIN documents d ON d.id = l.document_id
         WHERE l.kind = 'order' AND l.ref = o.id::text AND l.action = 'report_added'
           AND l.side = 'outside'
         ORDER BY l.id DESC LIMIT 1
      ) added ON TRUE
      LEFT JOIN doctors adder ON adder.id = added.actor_id
     WHERE o.id IN (SELECT ot.lab_order_id FROM giniflow_lab_order_tests ot
                     WHERE ot.lab_route = 'outside')
       AND NOT o.is_outsourced AND o.kind = 'lab'
       AND o.sample_status <> ALL (ARRAY[${NOT_DRAWN_SQL}])
       AND (part.uploaded_at IS NULL OR ${istDay("part.uploaded_at")} = ${IST_TODAY})
    UNION ALL
    SELECT 'case', lc.case_no, lc.case_date, lc.outside_stage,
           pt.id, COALESCE(pt.name, lc.raw_list_json->'patient'->>'patient_name'),
           COALESCE(pt.file_no, lc.raw_list_json->'patient'->>'healthray_uid'),
           ${patientAgeSql("pt")} AS age, pt.sex, pt.phone,
           COALESCE(lc.test_names, ARRAY[]::text[]),
           COALESCE(taken.created_at,
                    (COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'collected_on')::timestamptz),
           sent.created_at,
           COALESCE(sender.short_name, sender.name),
           lc.outside_uploaded_at,
           NULL,
           doc.id,
           lc.fetched_at,
           FALSE,
           NULL::json,
           (SELECT count(*)::int FROM documents d
             WHERE d.patient_id = pt.id AND COALESCE(d.lab_side, 'outside') = 'outside'
               AND (d.storage_path = lc.pdf_storage_path OR d.notes = 'lab_case:' || lc.case_no)),
           ${CASE_REFERRER_SQL("COALESCE(lc.raw_detail_json, lc.raw_list_json)")}
      FROM lab_cases lc
      ${CASE_PATIENT_JOIN}
      LEFT JOIN patients pt ON pt.id = COALESCE(lc.patient_id, uid.id)
      ${caseAction(SENT_OUTSIDE, "sent")}
      ${caseAction("sample_taken", "taken")}
      LEFT JOIN doctors sender ON sender.id = sent.actor_id
      LEFT JOIN LATERAL (
        SELECT d.id FROM documents d
         WHERE lc.outside_stage = 'uploaded' AND d.storage_path = lc.pdf_storage_path
         ORDER BY d.id DESC LIMIT 1
      ) doc ON TRUE
     WHERE (lc.outside_stage IN ('collected', 'sent')
            OR (lc.outside_stage = 'uploaded'
                AND lc.outside_uploaded_at >= ${IST_TODAY}::timestamp AT TIME ZONE 'Asia/Kolkata'))
       AND ${IN_WINDOW_SQL}
       AND ${NOT_OUTSIDE_REMOVED_SQL("case", "lc.case_no")}
  )`;

const PENDING_SQL = `
  ${PENDING_CTE}
  SELECT kind, ref, visit_date::text AS visit_date, status,
         (${IST_TODAY} - visit_date)::int AS days_waiting,
         patient_id, name, file_no, age, sex, phone, tests,
         collected_at, sent_at, sent_by, uploaded_at, uploaded_by, doc_id, created,
         partial, test_list, reports, referred_by
    FROM pending`;

async function withMarks(db, rows) {
  const { rows: orders } = await db.query(
    `SELECT id, visit_id FROM giniflow_lab_orders WHERE id = ANY($1::uuid[])`,
    [rows.filter((row) => row.kind === "order").map((row) => row.ref)],
  );
  const { sampleNo, refunded } = await labOrderMarks(
    db,
    orders.map((order) => order.visit_id),
  );
  return rows.map((row) => ({
    ...row,
    sample_no: sampleNo.get(row.ref) ?? 1,
    refunded: refunded.get(row.ref) ?? [],
  }));
}

const istDate = (when = new Date()) =>
  when.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const cache = { rows: null, day: null, at: 0, building: null, epoch: 0 };

export function forgetOutsidePending() {
  cache.rows = null;
  cache.epoch += 1;
}

export async function pendingRows(db = pool, now = Date.now()) {
  const day = istDate(new Date(now));
  if (cache.rows && cache.day === day && now - cache.at < pendingTtlMs()) return cache.rows;
  if (cache.building?.day === day && cache.building.epoch === cache.epoch) {
    return cache.building.promise;
  }
  const epoch = cache.epoch;
  const promise = (async () => {
    await refreshQueuedOutsideStages(db);
    const { rows: found } = await db.query(PENDING_SQL);
    const rows = await withMarks(db, found);
    if (cache.epoch === epoch) Object.assign(cache, { rows, day, at: now });
    return rows;
  })();
  cache.building = { day, epoch, promise };
  try {
    return await promise;
  } finally {
    if (cache.building?.promise === promise) cache.building = null;
  }
}

const countsOf = (rows) => {
  const by = (status) => rows.filter((row) => row.status === status).length;
  const collected = by("collected");
  const sent = by("sent");
  const uploaded = by("uploaded");
  return {
    pending: collected + sent,
    all: collected + sent + uploaded,
    collected,
    sent,
    uploaded,
  };
};

const time = (value) => (value ? new Date(value).getTime() : 0);

const listOrder = (a, b) =>
  Number(a.status === "uploaded") - Number(b.status === "uploaded") ||
  a.visit_date.localeCompare(b.visit_date) ||
  time(a.created) - time(b.created) ||
  (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

const matches = (row, term) =>
  [row.name, row.file_no, (row.tests || []).join(" ")].some((text) =>
    String(text || "")
      .toLowerCase()
      .includes(term),
  );

const shape = (row) => ({
  key: `${row.kind}:${row.ref}`,
  kind: row.kind,
  orderId: row.kind === "order" ? row.ref : null,
  caseNo: row.kind === "case" ? row.ref : null,
  visitDate: row.visit_date,
  daysWaiting: row.days_waiting,
  status: row.status,
  patient: {
    id: row.patient_id,
    name: row.name || "Unnamed patient",
    fileNo: row.file_no,
    age: row.age,
    sex: row.sex,
    phone: row.phone,
  },
  tests: row.tests || [],
  collectedAt: row.collected_at,
  sentAt: row.sent_at,
  sentBy: row.sent_by,
  uploadedAt: row.uploaded_at,
  uploadedBy: row.uploaded_by,
  docId: row.doc_id,
  partial: row.partial,
  sampleNo: row.sample_no,
  refunded: row.refunded,
  testList:
    row.test_list || (row.tests || []).map((name) => ({ id: name, name, side: LAB_SIDE.OUTSIDE })),
  reports: row.reports,
  referredBy: referrerLabel(row.referred_by) || null,
});

export async function listOutsidePending(
  { q = "", from = null, to = null, status = "all", page = 1 } = {},
  db = pool,
) {
  const term = String(q || "")
    .trim()
    .toLowerCase();
  const pageNo = Math.max(1, Math.floor(Number(page)) || 1);
  const all = await pendingRows(db);
  const wanted = STATUSES.includes(status) ? [status] : STATUSES;
  const shown = all
    .filter(
      (row) =>
        wanted.includes(row.status) &&
        (!from || row.visit_date >= from) &&
        (!to || row.visit_date <= to) &&
        (!term || matches(row, term)),
    )
    .sort(listOrder);
  const start = (pageNo - 1) * OUTSIDE_PAGE_SIZE;
  return {
    rows: shown.slice(start, start + OUTSIDE_PAGE_SIZE).map(shape),
    total: shown.length,
    page: pageNo,
    pages: Math.max(1, Math.ceil(shown.length / OUTSIDE_PAGE_SIZE)),
    pageSize: OUTSIDE_PAGE_SIZE,
    counts: countsOf(all),
  };
}

export async function countOutsidePending(db = pool) {
  return countsOf(await pendingRows(db));
}
