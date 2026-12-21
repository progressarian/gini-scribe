import { EventEmitter } from "node:events";
import pool from "../../config/db.js";
import { ORDER_SEND_STATUS, SPECIMEN, specimenOf } from "../../../shared/labBridge.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { SENDS_ORDERS_SQL, machineRouter } from "./machines.js";
import { SAMPLE_SQL, liveTubeTests } from "./orders.js";

const SEND_WITHIN = "12 hours";
const MAX_ATTEMPTS = 10;
const RETRY_S = 15;
const RETRY_MAX_S = 300;
const BATCH = 20;
const PAGE = 300;
const RECHECK_MS = 3000;

const printed = new EventEmitter();
printed.setMaxListeners(0);
const PRINTED = "printed";
const UNDEFINED_TABLE = "42P01";

const sameCodes = (a, b) => a.length === b.length && a.every((code) => b.includes(code));

async function sendingAnalyzers(client, analyzerId) {
  const { rows } = await client.query(
    `SELECT a.id, a.model_id
       FROM lab_analyzers a
       JOIN lab_analyzer_models m ON m.id = a.model_id
       JOIN lab_bridges b ON b.id = a.bridge_id
      WHERE ${SENDS_ORDERS_SQL} AND ($1::int IS NULL OR a.id = $1)
      ORDER BY a.id`,
    [analyzerId],
  );
  return rows;
}

async function machineAlreadyHas(client, analyzerId, sampleId) {
  const { rows } = await client.query(
    `SELECT COALESCE((SELECT host_codes FROM (
              SELECT host_codes, requested_at FROM lab_analyzer_order_sends
               WHERE analyzer_id = $1 AND sample_id = $2 AND status IN ('waiting', 'sent')
              UNION ALL
              SELECT host_codes, requested_at FROM lab_analyzer_order_requests
               WHERE analyzer_id = $1 AND sample_id = $2 AND cardinality(host_codes) > 0
            ) known ORDER BY requested_at DESC LIMIT 1), '{}') AS codes,
            COALESCE((SELECT array_agg(DISTINCT host_code) FROM lab_analyzer_results
                       WHERE analyzer_id = $1 AND sample_id = $2
                         AND status NOT IN ('observed', 'rejected')), '{}') AS done`,
    [analyzerId, sampleId],
  );
  return rows[0];
}

export async function queueOrders(
  sampleIds,
  { actorId = null, analyzerId = null, again = false } = {},
  db = pool,
) {
  const queued = await inTransaction(async (client) => {
    const analyzers = await sendingAnalyzers(client, analyzerId);
    if (!analyzers.length) return 0;
    await client.query(
      `SELECT id FROM giniflow_lab_samples WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [sampleIds],
    );
    const { rows } = await client.query(`${SAMPLE_SQL} WHERE s.id = ANY($1::uuid[])`, [sampleIds]);
    const tubes = rows
      .filter((row) => specimenOf(row.suffix) !== SPECIMEN.UNKNOWN)
      .map((row) => ({ row, names: liveTubeTests(row) }));
    const router = await machineRouter(
      { testNames: tubes.flatMap((tube) => tube.names), caseNos: rows.map((row) => row.case_no) },
      client,
    );
    let count = 0;
    for (const { row, names } of tubes) {
      for (const analyzer of analyzers) {
        const { tests, sent } = router.ordersFor(names, row.case_no, analyzer.model_id);
        const known = await machineAlreadyHas(client, analyzer.id, row.id);
        const left = (codes) => codes.filter((code) => !known.done.includes(code));
        const codes = left(tests.map((test) => test.code));
        if (!codes.length || (!again && sameCodes(codes, left(known.codes)))) continue;
        const testNames = sent.filter((name) =>
          router.codesFor(name, analyzer.model_id).some((code) => codes.includes(code)),
        );
        await client.query(
          `INSERT INTO lab_analyzer_order_sends
             (analyzer_id, sample_id, accession_no, host_codes, test_names, requested_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (analyzer_id, sample_id) WHERE status = 'waiting' DO UPDATE
              SET host_codes = EXCLUDED.host_codes, test_names = EXCLUDED.test_names,
                  requested_by = EXCLUDED.requested_by, requested_at = NOW(), next_try_at = NOW(),
                  attempts = 0, problem = NULL`,
          [analyzer.id, row.id, row.accession_no, codes, testNames, actorId],
        );
        count += 1;
      }
    }
    return count;
  }, db);
  if (queued) printed.emit(PRINTED);
  return queued;
}

export async function queuePrintedOrders(sampleIds, actorId, db = pool) {
  try {
    return await queueOrders(sampleIds, { actorId }, db);
  } catch (error) {
    console.error(`[lab-bridge] printed labels were not queued for a machine: ${error.message}`);
    return 0;
  }
}

export async function sendAgain(id, actorId, db = pool) {
  const { rows } = await db.query(
    `SELECT analyzer_id, sample_id FROM lab_analyzer_order_sends WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw httpError(404, "That order was not found — reload");
  const { analyzer_id: analyzerId, sample_id: sampleId } = rows[0];
  const queued = await queueOrders([sampleId], { actorId, analyzerId, again: true }, db);
  if (!queued) {
    throw httpError(
      409,
      "Nothing to send: the tests are cancelled or already have results, or this machine does not take orders now",
    );
  }
  return { queued };
}

async function dueOrders(bridgeId, db) {
  const { rows } = await db.query(
    `SELECT q.id, q.analyzer_id, q.sample_id, q.accession_no, q.host_codes, q.test_names, a.model_id
       FROM lab_analyzer_order_sends q
       JOIN lab_analyzers a ON a.id = q.analyzer_id
      WHERE q.status = 'waiting' AND q.next_try_at <= NOW()
        AND q.requested_at > NOW() - $2::interval
        AND a.bridge_id = $1 AND a.is_active AND a.mode = 'host_query'
      ORDER BY q.next_try_at, q.id LIMIT $3`,
    [bridgeId, SEND_WITHIN, BATCH],
  );
  if (!rows.length) return [];
  const { rows: samples } = await db.query(`${SAMPLE_SQL} WHERE s.id = ANY($1::uuid[])`, [
    rows.map((row) => row.sample_id),
  ]);
  const tubes = new Map(samples.map((row) => [row.id, { row, names: liveTubeTests(row) }]));
  const router = await machineRouter(
    {
      testNames: [...tubes.values()].flatMap((tube) => tube.names),
      caseNos: samples.map((row) => row.case_no),
    },
    db,
  );
  const orders = [];
  for (const send of rows) {
    const { row, names } = tubes.get(send.sample_id);
    const wanted = router
      .ordersFor(names, row.case_no, send.model_id)
      .tests.map((test) => test.code);
    const codes = send.host_codes.filter((code) => wanted.includes(code));
    let testNames = send.test_names;
    if (!codes.length) {
      await db.query(
        `UPDATE lab_analyzer_order_sends SET status = 'cancelled'
          WHERE id = $1 AND status = 'waiting' AND host_codes = $2`,
        [send.id, send.host_codes],
      );
      continue;
    }
    if (codes.length < send.host_codes.length) {
      testNames = names.filter((name) =>
        router.codesFor(name, send.model_id).some((code) => codes.includes(code)),
      );
      await db.query(
        `UPDATE lab_analyzer_order_sends SET host_codes = $3, test_names = $4
          WHERE id = $1 AND status = 'waiting' AND host_codes = $2`,
        [send.id, send.host_codes, codes, testNames],
      );
    }
    orders.push({
      id: Number(send.id),
      analyzerId: send.analyzer_id,
      accession: send.accession_no,
      specimen: specimenOf(row.suffix),
      tests: codes.map((code) => ({ code })),
      names: testNames,
    });
  }
  return orders;
}

const nextPrint = (ms, signal) =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      printed.off(PRINTED, done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    printed.once(PRINTED, done);
    signal.addEventListener("abort", done, { once: true });
  });

export async function waitForOrders(bridgeId, { waitMs, signal }, db = pool) {
  const until = Date.now() + waitMs;
  for (;;) {
    const orders = await dueOrders(bridgeId, db);
    const left = until - Date.now();
    if (orders.length || left <= 0 || signal.aborted) return { orders };
    await nextPrint(Math.min(left, RECHECK_MS), signal);
  }
}

export async function recordSend(bridgeId, id, { sent, codes, problem }, db = pool) {
  const mine = `id = $1 AND status = 'waiting' AND host_codes = $3
        AND analyzer_id IN (SELECT id FROM lab_analyzers WHERE bridge_id = $2)`;
  const { rowCount } = sent
    ? await db.query(
        `UPDATE lab_analyzer_order_sends
            SET status = 'sent', sent_at = NOW(), attempts = attempts + 1, problem = NULL
          WHERE ${mine}`,
        [id, bridgeId, codes],
      )
    : await db.query(
        `UPDATE lab_analyzer_order_sends
            SET attempts = attempts + 1, problem = $4,
                status = CASE WHEN attempts + 1 >= $5 THEN 'failed' ELSE 'waiting' END,
                next_try_at = NOW() + LEAST($6 * power(2, attempts), $7) * interval '1 second'
          WHERE ${mine}`,
        [id, bridgeId, codes, problem, MAX_ATTEMPTS, RETRY_S, RETRY_MAX_S],
      );
  return { recorded: rowCount > 0 };
}

export async function lastOrderTimes(db = pool) {
  try {
    const { rows } = await db.query(
      `SELECT analyzer_id, max(sent_at) AS at FROM lab_analyzer_order_sends
        WHERE status = 'sent' GROUP BY analyzer_id`,
    );
    return new Map(rows.map((row) => [row.analyzer_id, row.at]));
  } catch (error) {
    if (error.code !== UNDEFINED_TABLE) throw error;
    return new Map();
  }
}

export async function listOrderSends({ analyzerId = null, date }, db = pool) {
  const { rows } = await db.query(
    `SELECT q.id, q.accession_no, q.host_codes, q.test_names, q.attempts, q.problem,
            q.requested_at, q.sent_at,
            (SELECT count(DISTINCT r.host_code)::int FROM lab_analyzer_results r
              WHERE r.analyzer_id = q.analyzer_id AND r.sample_id = q.sample_id
                AND r.host_code = ANY(q.host_codes) AND r.created_at >= q.sent_at) AS results_in,
            a.name AS analyzer_name, d.name AS requested_by,
            p.name AS patient_name, p.health_id,
            CASE WHEN q.status = 'waiting' AND q.requested_at <= NOW() - $4::interval
                 THEN $5 ELSE q.status END AS status
       FROM lab_analyzer_order_sends q
       JOIN lab_analyzers a ON a.id = q.analyzer_id
       JOIN giniflow_lab_samples s ON s.id = q.sample_id
       LEFT JOIN patients p ON p.id = s.patient_id
       LEFT JOIN doctors d ON d.id = q.requested_by
      WHERE q.requested_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
        AND q.requested_at < ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
        AND ($2::int IS NULL OR q.analyzer_id = $2)
      ORDER BY q.requested_at DESC, q.id DESC
      LIMIT $3`,
    [date, analyzerId, PAGE + 1, SEND_WITHIN, ORDER_SEND_STATUS.EXPIRED],
  );
  return {
    more: rows.length > PAGE,
    sends: rows.slice(0, PAGE).map((row) => ({
      id: Number(row.id),
      accession: row.accession_no,
      hostCodes: row.host_codes,
      tests: row.test_names,
      status: row.status,
      attempts: row.attempts,
      problem: row.problem,
      requestedAt: row.requested_at,
      requestedBy: row.requested_by,
      sentAt: row.sent_at,
      resultsIn: row.results_in,
      analyzerName: row.analyzer_name,
      patient: row.patient_name ? { name: row.patient_name, healthId: row.health_id } : null,
    })),
  };
}
