import { col, section } from "../billing/reports.js";
import { IST, periodOf, reportScope } from "../billing/reportsFilters.js";
import { LIVE_LAB_CASE_SQL } from "../giniflow/testsHold.js";
import { LAB_ROUTE_OUTSIDE_SQL } from "./route.js";
import { REPORTED_LAB_STATUSES, UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";

const listSql = (values) => values.map((value) => `'${value}'`).join(", ");
const DONE = listSql([...REPORTED_LAB_STATUSES, "reported"]);
const UNDRAWN = listSql(UNDRAWN_SAMPLE_STATUSES);

const ORDER_COLUMNS = {
  day: { date: "v.visit_date" },
  consultant: "COALESCE(v.assigned_doctor_id, a.doctor_id)",
};
const CASE_COLUMNS = {
  day: { date: "lc.case_date" },
  consultant: "COALESCE(v.assigned_doctor_id, a.doctor_id)",
};

function workSql(filters) {
  const orders = reportScope(filters, ORDER_COLUMNS);
  const cases = reportScope(filters, CASE_COLUMNS, orders.params);
  const sql = `
    WITH picked_orders AS (
      SELECT o.id, v.visit_date AS day, v.patient_id, o.sample_status, o.is_outsourced, o.uploaded_at
        FROM giniflow_lab_orders o
        JOIN giniflow_visits v ON v.id = o.visit_id
        LEFT JOIN appointments a ON a.id = v.appointment_id
       WHERE o.kind = 'lab' AND o.urgency = 'today' AND o.sample_status <> 'cancelled'
         AND v.current_status NOT IN ('no_show', 'cancelled') AND ${orders.sql}
    ),
    order_marks AS (
      SELECT e.lab_order_id,
             MIN(e.occurred_at) FILTER (WHERE e.status IN ('sample_received', 'processing')) AS received_at,
             MAX(e.occurred_at) FILTER (WHERE e.status = 'uploaded') AS reported_at
        FROM giniflow_lab_order_events e
        JOIN picked_orders o ON o.id = e.lab_order_id
       WHERE e.track = 'sample'
       GROUP BY e.lab_order_id
    ),
    picked_cases AS (
      SELECT lc.case_no, lc.case_date AS day, COALESCE(lc.patient_id, uid.id) AS patient_id,
             lc.test_names, lc.lab_route, lc.case_source, lc.results_synced, lc.pdf_storage_path
        FROM lab_cases lc
        LEFT JOIN patients uid ON lc.patient_id IS NULL
             AND uid.file_no = lc.raw_list_json->'patient'->>'healthray_uid'
        LEFT JOIN giniflow_visits v ON v.patient_id = COALESCE(lc.patient_id, uid.id)
             AND v.visit_date = lc.case_date
        LEFT JOIN appointments a ON a.id = lc.appointment_id
       WHERE ${cases.sql} AND ${LIVE_LAB_CASE_SQL("lc")}
         AND NOT EXISTS (
           SELECT 1 FROM giniflow_lab_orders o
            WHERE o.visit_id = v.id AND o.kind = 'lab' AND o.urgency = 'today')
    ),
    case_marks AS (
      SELECT x.case_no,
             MIN(x.created_at) FILTER (WHERE x.action IN ('sample_received', 'processing')) AS received_at,
             MAX(x.created_at) FILTER (WHERE x.action = 'report_uploaded') AS reported_at,
             bool_or(x.action IN ('sample_taken', 'sample_sent', 'sample_received')) AS drawn
        FROM giniflow_lab_case_actions x
        JOIN picked_cases c ON c.case_no = x.case_no
       GROUP BY x.case_no
    ),
    work AS (
      SELECT o.day, 'p:' || o.patient_id AS person, t.test_name,
             ${LAB_ROUTE_OUTSIDE_SQL("t.lab_route", "o.is_outsourced")} AS outside,
             (o.sample_status IN (${DONE}) OR t.outside_uploaded_at IS NOT NULL) AS done,
             o.sample_status NOT IN (${UNDRAWN}) AS drawn,
             m.received_at, COALESCE(m.reported_at, o.uploaded_at) AS reported_at
        FROM picked_orders o
        JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id AND t.status <> 'cancelled'
        LEFT JOIN order_marks m ON m.lab_order_id = o.id
      UNION ALL
      SELECT c.day, COALESCE('p:' || c.patient_id, 'c:' || c.case_no), n.test_name,
             ${LAB_ROUTE_OUTSIDE_SQL("c.lab_route", "c.case_source = 'outsource'")},
             c.results_synced IS TRUE OR c.pdf_storage_path IS NOT NULL OR m.reported_at IS NOT NULL,
             c.results_synced IS TRUE OR c.pdf_storage_path IS NOT NULL OR COALESCE(m.drawn, FALSE),
             m.received_at, m.reported_at
        FROM picked_cases c
        CROSS JOIN LATERAL unnest(COALESCE(c.test_names, '{}'::text[])) AS n(test_name)
        LEFT JOIN case_marks m ON m.case_no = c.case_no
       WHERE btrim(n.test_name) <> ''
    )`;
  return { sql, params: orders.params };
}

const COUNTS_SQL = `
  COUNT(DISTINCT person) AS patients,
  COUNT(*) AS ordered,
  COUNT(*) FILTER (WHERE drawn) AS drawn,
  COUNT(*) FILTER (WHERE done) AS done,
  COUNT(*) FILTER (WHERE NOT done) AS pending,
  COUNT(*) FILTER (WHERE outside) AS outside`;

export const WORK_COLUMNS = [
  col("patients", "Patients tested", "count"),
  col("ordered", "Tests ordered", "count"),
  col("drawn", "Samples collected", "count"),
  col("done", "Reports ready", "count"),
  col("pending", "Reports pending", "count"),
  col("outside", "Outside lab", "count"),
];

export async function workByPeriod(filters, db) {
  const { sql, params } = workSql(filters);
  const { rows } = await db.query(
    `${sql}, dated AS (SELECT *, (${periodOf(filters, "day")})::text AS key FROM work)
     SELECT key, GROUPING(key) AS rolled, ${COUNTS_SQL}
       FROM dated GROUP BY GROUPING SETS ((key), ()) ORDER BY key`,
    params,
  );
  return {
    rows: rows.filter((row) => Number(row.rolled) === 0),
    total: rows.find((row) => Number(row.rolled) === 1),
  };
}

const MINUTES = `EXTRACT(EPOCH FROM reported_at - received_at) / 60`;
const TIMED = `NOT outside AND received_at IS NOT NULL AND reported_at > received_at`;
const TIMES_SQL = `
  COUNT(*) FILTER (WHERE ${TIMED}) AS timed,
  ROUND((percentile_cont(0.5) WITHIN GROUP (ORDER BY ${MINUTES}) FILTER (WHERE ${TIMED}))::numeric) AS typical,
  ROUND((percentile_cont(0.9) WITHIN GROUP (ORDER BY ${MINUTES}) FILTER (WHERE ${TIMED}))::numeric) AS slowest`;
const TIME_COLUMNS = [
  col("timed", "Tests timed", "count"),
  col("typical", "Typical minutes", "limit"),
  col("slowest", "9 in 10 ready within (minutes)", "limit"),
];

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const clock = (hour) => `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
const hourLabel = (hour) =>
  hour === null ? "Time not recorded" : `${clock(hour)} – ${clock((hour + 1) % 24)}`;
const perDay = (count, days) =>
  days ? Math.round((Number(count) / Number(days)) * 10) / 10 : null;
const busiest = (rows) =>
  rows.reduce((top, row) => (!top || Number(row.ordered) > Number(top.ordered) ? row : top), null);

export const workTiles = (total) => [
  {
    key: "patients",
    label: "Patients tested",
    kind: "count",
    value: Number(total?.patients ?? 0),
    sub: "each counted once",
  },
  {
    key: "ordered",
    label: "Tests ordered",
    kind: "count",
    value: Number(total?.ordered ?? 0),
    sub: "by visit date",
  },
  {
    key: "done",
    label: "Reports ready",
    kind: "count",
    value: Number(total?.done ?? 0),
    sub: "report uploaded",
  },
  {
    key: "pending",
    label: "Reports pending",
    kind: "count",
    value: Number(total?.pending ?? 0),
    sub: "still open",
  },
];

export async function workloadReport(filters, db) {
  const { sql, params } = workSql(filters);
  const { rows } = await db.query(
    `${sql}, timed_work AS (
       SELECT *, EXTRACT(HOUR FROM received_at AT TIME ZONE '${IST}')::int AS hour,
              EXTRACT(ISODOW FROM day)::int AS weekday
         FROM work
     )
     SELECT hour, weekday, test_name, GROUPING(hour) AS no_hour, GROUPING(weekday) AS no_weekday,
            GROUPING(test_name) AS no_test, COUNT(DISTINCT day) AS days, ${COUNTS_SQL}, ${TIMES_SQL}
       FROM timed_work
      GROUP BY GROUPING SETS ((hour), (weekday), (test_name), ())`,
    params,
  );
  const only = (flag) =>
    rows.filter((row) =>
      ["no_hour", "no_weekday", "no_test"].every(
        (key) => Number(row[key]) === (key === flag ? 0 : 1),
      ),
    );
  const total = only(null)[0];
  const hours = only("no_hour").sort((a, b) => (a.hour ?? 24) - (b.hour ?? 24));
  const weekdays = only("no_weekday").sort((a, b) => a.weekday - b.weekday);
  const tests = only("no_test").sort(
    (a, b) => Number(b.ordered) - Number(a.ordered) || a.test_name.localeCompare(b.test_name),
  );
  const topHour = busiest(hours.filter((row) => row.hour !== null));
  return {
    tiles: [
      ...workTiles(total),
      {
        key: "per_day",
        label: "Tests a day",
        kind: "limit",
        value: perDay(total?.ordered, total?.days),
        sub: "average on days with tests",
      },
      {
        key: "busiest",
        label: "Busiest hour",
        kind: "text",
        value: topHour ? hourLabel(topHour.hour) : null,
        sub: "samples received",
      },
      {
        key: "typical",
        label: "Typical minutes",
        kind: "limit",
        value: total?.typical === null || !total ? null : Number(total.typical),
        sub: "sample received to report",
      },
    ],
    sections: [
      section(
        "hours",
        "By hour the sample reached the lab",
        [
          col("label", "Hour", "text"),
          col("patients", "Patients tested", "count"),
          col("ordered", "Tests", "count"),
          col("per_day", "Tests a day", "limit"),
        ],
        hours.map((row) => ({
          ...row,
          label: hourLabel(row.hour),
          per_day: perDay(row.ordered, total.days),
        })),
        total,
      ),
      section(
        "weekdays",
        "By weekday",
        [
          col("label", "Weekday", "text"),
          col("days", "Days worked", "count"),
          ...WORK_COLUMNS,
          col("per_day", "Tests a day", "limit"),
        ],
        weekdays.map((row) => ({
          ...row,
          label: WEEKDAYS[row.weekday - 1],
          per_day: perDay(row.ordered, row.days),
        })),
        total,
      ),
      section(
        "turnaround",
        "By test, with time to report",
        [col("test_name", "Test", "text"), ...WORK_COLUMNS, ...TIME_COLUMNS],
        tests,
        total,
        {
          note: "Time runs from the sample reaching the lab to the report being uploaded, for in-house tests with both times recorded.",
        },
      ),
    ],
  };
}
