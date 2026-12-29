import pool from "../../config/db.js";
import { publish } from "./eventHub.js";
import { publishEvents } from "./realtimeBus.js";
import { GHM_TAIL_SQL, applyGhmTail, ghmTailFrom, primeGhmWatermark, tailGhm } from "../ghmLive.js";

const TICK_MS = Number(process.env.GINIFLOW_TAIL_MS || 1000);
const BATCH = 200;

const STREAMS = [
  {
    kind: "visit",
    sql: `SELECT e.seq, e.visit_id, NULL::uuid AS order_id, e.status, v.visit_date::text AS date
            FROM giniflow_visit_events e
            JOIN giniflow_visits v ON v.id = e.visit_id
           WHERE e.seq > $1 ORDER BY e.seq LIMIT ${BATCH}`,
    map: (r) => ({ kind: "visit", visitId: r.visit_id, status: r.status, date: r.date }),
  },
  {
    kind: "lab_order",
    sql: `SELECT e.seq, o.visit_id, o.id AS order_id, e.status, v.visit_date::text AS date
            FROM giniflow_lab_order_events e
            JOIN giniflow_lab_orders o ON o.id = e.lab_order_id
            JOIN giniflow_visits v ON v.id = o.visit_id
           WHERE e.seq > $1 ORDER BY e.seq LIMIT ${BATCH}`,
    map: (r) => ({
      kind: "lab_order",
      visitId: r.visit_id,
      orderId: r.order_id,
      status: r.status,
      date: r.date,
    }),
  },
  {
    kind: "vitals",
    sql: `SELECT g.seq, g.visit_id, NULL::uuid AS order_id, NULL::text AS status,
                 v.visit_date::text AS date
            FROM giniflow_vitals g
            JOIN giniflow_visits v ON v.id = g.visit_id
           WHERE g.seq > $1 ORDER BY g.seq LIMIT ${BATCH}`,
    map: (r) => ({ kind: "vitals", visitId: r.visit_id, date: r.date }),
  },
  {
    kind: "triage",
    sql: `SELECT e.seq, e.visit_id, NULL::uuid AS order_id, e.action AS status,
                 v.visit_date::text AS date
            FROM giniflow_triage_events e
            JOIN giniflow_visits v ON v.id = e.visit_id
           WHERE e.seq > $1 ORDER BY e.seq LIMIT ${BATCH}`,
    map: (r) => ({ kind: "triage", visitId: r.visit_id, status: r.status, date: r.date }),
  },
  {
    kind: "lab_order",
    key: "cancellation",
    sql: `SELECT c.seq, c.visit_id, c.order_id, NULL::text AS status, c.visit_date::text AS date
            FROM giniflow_test_cancellations c
           WHERE c.seq > $1 ORDER BY c.seq LIMIT ${BATCH}`,
    map: (r) => ({
      kind: "lab_order",
      visitId: r.visit_id,
      orderId: r.order_id,
      status: "cancelled",
      date: r.date,
    }),
  },
  {
    kind: "lab_order",
    key: "analyzer_result",
    sql: `SELECT max(r.id) AS seq, NULL::uuid AS visit_id, r.lab_order_id AS order_id,
                 NULL::text AS status, max(lc.case_date)::text AS date
            FROM lab_analyzer_results r
            LEFT JOIN lab_cases lc ON lc.patient_case_no = r.lab_case_no
           WHERE r.id > $1
           GROUP BY r.intake_id, r.lab_order_id
           ORDER BY 1 LIMIT ${BATCH}`,
    map: (r) => ({
      kind: "lab_order",
      visitId: null,
      orderId: r.order_id,
      status: "analyzer_result",
      date: r.date,
    }),
  },
];

const streamKey = (s) => s.key || s.kind;
const GHM_KEY = "ghm";
const bySeq = (a, b) => Number(a.seq) - Number(b.seq);

const streamBranch = (stream, position) =>
  `SELECT '${streamKey(stream)}'::text AS stream, s.seq::bigint AS seq, s.visit_id, s.order_id,
          s.status, s.date, NULL::int AS appointment_id, NULL::int AS patient_id,
          NULL::bigint AS top
     FROM (${stream.sql.replace("$1", `$${position}`)}) s`;

const ghmBranch = (position) =>
  `SELECT '${GHM_KEY}'::text, g.seq::bigint, NULL::uuid, NULL::uuid, g.kind, NULL::text,
          g.appointment_id, g.patient_id, g.top::bigint
     FROM (${GHM_TAIL_SQL.replace("$1", `$${position}`)}) g`;

const STREAMS_SQL = STREAMS.map((stream, i) => streamBranch(stream, i + 1)).join("\nUNION ALL\n");
const STREAMS_AND_GHM_SQL = `${STREAMS_SQL}\nUNION ALL\n${ghmBranch(STREAMS.length + 1)}`;

let timer = null;
let running = false;
let fallbackWarned = false;
const watermarks = new Map();

async function primeWatermarks(db) {
  const { rows } = await db.query(
    `SELECT COALESCE((SELECT max(seq) FROM giniflow_visit_events), 0)     AS visit,
            COALESCE((SELECT max(seq) FROM giniflow_lab_order_events), 0) AS lab_order,
            COALESCE((SELECT max(seq) FROM giniflow_vitals), 0)           AS vitals,
            COALESCE((SELECT max(seq) FROM giniflow_triage_events), 0)    AS triage,
            COALESCE((SELECT max(seq) FROM giniflow_test_cancellations), 0) AS cancellation,
            COALESCE((SELECT max(id) FROM lab_analyzer_results), 0) AS analyzer_result`,
  );
  for (const s of STREAMS) watermarks.set(streamKey(s), Number(rows[0][streamKey(s)]));
}

function publishStream(stream, rows) {
  if (!rows.length) return;
  const envelopes = rows.map(stream.map);
  for (const ev of envelopes) publish(ev);
  publishEvents(envelopes);
  watermarks.set(streamKey(stream), Number(rows[rows.length - 1].seq));
}

async function tickTogether(db) {
  const ghmFrom = await ghmTailFrom(db);
  const from = STREAMS.map((stream) => watermarks.get(streamKey(stream)) ?? 0);
  const { rows } =
    ghmFrom === null
      ? await db.query(STREAMS_SQL, from)
      : await db.query(STREAMS_AND_GHM_SQL, [...from, ghmFrom]);
  for (const stream of STREAMS) {
    const key = streamKey(stream);
    publishStream(stream, rows.filter((r) => r.stream === key).sort(bySeq));
  }
  if (ghmFrom === null) return;
  await applyGhmTail(
    db,
    rows
      .filter((r) => r.stream === GHM_KEY)
      .sort(bySeq)
      .map((r) => ({ ...r, kind: r.status })),
  );
}

async function tickEach(db) {
  try {
    for (const stream of STREAMS) {
      const from = watermarks.get(streamKey(stream)) ?? 0;
      const { rows } = await db.query(stream.sql, [from]);
      publishStream(stream, rows);
    }
  } catch (e) {
    console.error("[giniflow] event tailer:", e.message);
  } finally {
    await tailGhm(db);
  }
}

async function tick(db) {
  if (running) return;
  running = true;
  try {
    await tickTogether(db).catch((e) => {
      if (!fallbackWarned) {
        fallbackWarned = true;
        console.warn("[giniflow] event tailer reading streams one by one:", e.message);
      }
      return tickEach(db);
    });
  } finally {
    running = false;
  }
}

export async function startEventTailer(db = pool) {
  if (timer) return { started: false };
  await primeWatermarks(db);
  await primeGhmWatermark(db);
  timer = setInterval(() => tick(db), TICK_MS);
  timer.unref?.();
  return { started: true, watermarks: Object.fromEntries(watermarks) };
}

export function stopEventTailer() {
  clearInterval(timer);
  timer = null;
}

export const tailerTick = tick;
export const tailerWatermarks = () => Object.fromEntries(watermarks);
