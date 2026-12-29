import { SUPABASE_URL, STORAGE_BUCKET } from "../../config/storage.js";
import { LAB_SIDE, sideOfTest } from "../../../shared/labRoute.js";
import { SENT_OUTSIDE, UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";
import { lockVisitOfOrder } from "./visitGate.js";

const COLLECTED = "sample_collected";
const UPLOADED = "uploaded";

export async function inTransaction(db, work) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export const isDrawn = (sampleStatus) =>
  sampleStatus !== "cancelled" && !UNDRAWN_SAMPLE_STATUSES.includes(sampleStatus);

export const storedObjectUrl = (storagePath) =>
  `${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${storagePath}`;

export async function lockLabOrder(client, orderId) {
  await lockVisitOfOrder(client, orderId);
  const { rows } = await client.query(
    `SELECT o.id, o.visit_id, o.kind, o.sample_status, o.is_outsourced, o.report_file_url,
            o.uploaded_at, sent.occurred_at AS sent_at, sent.actor_id AS sent_by
       FROM giniflow_lab_orders o
       LEFT JOIN LATERAL (
         SELECT e.occurred_at, e.actor_id FROM giniflow_lab_order_events e
          WHERE e.lab_order_id = o.id AND e.track = 'sample' AND e.status = '${SENT_OUTSIDE}'
          ORDER BY e.occurred_at DESC LIMIT 1
       ) sent ON TRUE
      WHERE o.id = $1
      FOR UPDATE OF o`,
    [orderId],
  );
  if (!rows.length) return null;
  const { rows: tests } = await client.query(
    `SELECT id, test_name, lab_route, outside_sent_at, outside_sent_by, outside_uploaded_at
       FROM giniflow_lab_order_tests
      WHERE lab_order_id = $1 ORDER BY test_name`,
    [orderId],
  );
  return { ...rows[0], tests };
}

function currentTests(order) {
  const whole = order.is_outsourced;
  const sent = whole && [SENT_OUTSIDE, UPLOADED].includes(order.sample_status);
  const uploaded = whole && order.sample_status === UPLOADED;
  return order.tests.map((test) => ({
    id: test.id,
    name: test.test_name,
    side: sideOfTest(test.lab_route, whole),
    sentAt: sent ? order.sent_at || order.uploaded_at : test.outside_sent_at,
    sentBy: sent ? order.sent_by : test.outside_sent_by,
    uploadedAt: uploaded ? order.uploaded_at : test.outside_uploaded_at,
  }));
}

const movedTo = (test, side) =>
  test.side === side ? test : { ...test, side, sentAt: null, sentBy: null, uploadedAt: null };

function nextStatus(order, tests, { whole, backInHouse }) {
  if (!isDrawn(order.sample_status)) return order.sample_status;
  if (whole) {
    if (tests.every((test) => test.uploadedAt)) return UPLOADED;
    return tests.every((test) => test.sentAt) ? SENT_OUTSIDE : COLLECTED;
  }
  if (order.is_outsourced) return COLLECTED;
  return backInHouse && order.sample_status === UPLOADED ? COLLECTED : order.sample_status;
}

export const keepReportAsExtra = (client, orderId) =>
  client.query(
    `UPDATE documents
        SET giniflow_extra_report_of = giniflow_lab_order_id, giniflow_lab_order_id = NULL
      WHERE giniflow_lab_order_id = $1`,
    [orderId],
  );

export async function makeExtraTheReport(client, orderId, side) {
  const { rows } = await client.query(
    `UPDATE documents SET giniflow_lab_order_id = $1, giniflow_extra_report_of = NULL
      WHERE id = (SELECT id FROM documents
                   WHERE giniflow_extra_report_of = $1 AND lab_side = $2
                   ORDER BY id DESC LIMIT 1)
      RETURNING id, storage_path`,
    [orderId, side],
  );
  if (!rows.length) return null;
  await client.query(
    `UPDATE giniflow_lab_orders
        SET report_file_url = $2, promoted_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [orderId, storedObjectUrl(rows[0].storage_path)],
  );
  return rows[0].id;
}

export const stampReportSides = (client, orderId, side) =>
  client.query(
    `UPDATE documents SET lab_side = $2
      WHERE (giniflow_lab_order_id = $1 OR giniflow_extra_report_of = $1) AND lab_side IS NULL`,
    [orderId, side],
  );

async function saveTests(client, tests) {
  await client.query(
    `UPDATE giniflow_lab_order_tests t
        SET lab_route = x.side, outside_sent_at = x.sent_at, outside_sent_by = x.sent_by,
            outside_uploaded_at = x.uploaded_at
       FROM jsonb_to_recordset($1::jsonb)
              AS x(id uuid, side text, sent_at timestamptz, sent_by int, uploaded_at timestamptz)
      WHERE t.id = x.id`,
    [
      JSON.stringify(
        tests.map((test) => ({
          id: test.id,
          side: test.side,
          sent_at: test.sentAt,
          sent_by: test.sentBy,
          uploaded_at: test.uploadedAt,
        })),
      ),
    ],
  );
}

export async function applyOrderSides(client, order, sideFor = () => null) {
  const before = currentTests(order);
  const tests = before.map((test) => movedTo(test, sideFor(test) || test.side));
  const whole = tests.length > 0 && tests.every((test) => test.side === LAB_SIDE.OUTSIDE);
  const backInHouse = tests.some(
    (test, i) => test.side === LAB_SIDE.INHOUSE && before[i].side === LAB_SIDE.OUTSIDE,
  );
  const status = nextStatus(order, tests, { whole, backInHouse });
  const flips = whole !== order.is_outsourced;
  const reopened = order.sample_status === UPLOADED && status !== UPLOADED;

  await stampReportSides(
    client,
    order.id,
    order.is_outsourced ? LAB_SIDE.OUTSIDE : LAB_SIDE.INHOUSE,
  );
  await saveTests(client, tests);
  const detach = !!order.report_file_url && (flips || status !== UPLOADED);
  if (detach) await keepReportAsExtra(client, order.id);
  const uploadedAt =
    status === UPLOADED
      ? flips
        ? new Date(Math.max(...tests.map((test) => new Date(test.uploadedAt).getTime())))
        : order.uploaded_at
      : null;
  await client.query(
    `UPDATE giniflow_lab_orders
        SET is_outsourced = $2, sample_status = $3, uploaded_at = $4,
            report_file_url = CASE WHEN $5 THEN NULL ELSE report_file_url END,
            promoted_at = CASE WHEN $5 THEN NULL ELSE promoted_at END,
            updated_at = NOW()
      WHERE id = $1`,
    [order.id, whole, status, uploadedAt, detach],
  );
  if (flips && status === UPLOADED) await makeExtraTheReport(client, order.id, LAB_SIDE.OUTSIDE);
  if (status !== order.sample_status) {
    await client.query(`UPDATE giniflow_lab_order_tests SET status = $2 WHERE lab_order_id = $1`, [
      order.id,
      status,
    ]);
  }
  if (order.visit_id && (reopened || (backInHouse && status === COLLECTED))) {
    await client.query(
      `UPDATE giniflow_visits SET results_status = 'partial', updated_at = NOW()
        WHERE id = $1 AND results_status = 'ready'`,
      [order.visit_id],
    );
  }
  return { status, whole, reopened, tests };
}

export async function normaliseOrderRoute(client, orderId) {
  const order = await lockLabOrder(client, orderId);
  if (!order || order.kind !== "lab" || !order.tests.length) return null;
  const whole = order.tests.every(
    (test) => sideOfTest(test.lab_route, order.is_outsourced) === LAB_SIDE.OUTSIDE,
  );
  return whole === order.is_outsourced ? null : applyOrderSides(client, order);
}

export const writeRouteLog = (
  db,
  {
    kind,
    ref,
    action,
    tests = [],
    side = null,
    documentId = null,
    fileName = null,
    reason = null,
    actorId = null,
  },
) =>
  db.query(
    `INSERT INTO giniflow_lab_route_log
       (kind, ref, action, tests, side, document_id, file_name, reason, actor_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [kind, String(ref), action, tests, side, documentId, fileName, reason, actorId],
  );
