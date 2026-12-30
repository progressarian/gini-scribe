import { col, section } from "../billing/reports.js";
import { IST, reportScope } from "../billing/reportsFilters.js";
import { ORDER_HOME_COLLECTED_SQL } from "../giniflow/homeCollection.js";
import { PATIENT_SEARCH_SQL, patientSearchParams } from "../giniflow/stepSql.js";
import { LAB_ROUTE_OUTSIDE_SQL } from "./route.js";
import { REPORTED_LAB_STATUSES } from "../../../shared/labStages.js";
import { LAB_TAT_ALL, labTatScopeLabel, tatDurationText } from "../../../shared/labTat.js";
import { PHONE_DIGITS } from "../../../shared/phone.js";

const PHONE_SEARCH_MIN = 4;
const DONE = [...REPORTED_LAB_STATUSES, "reported"].map((status) => `'${status}'`).join(", ");
const ISO_INSTANT = `'^\\d{4}-\\d{2}-\\d{2}T'`;

const IST_CLOCK = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: IST });
const IST_SHORT_DAY = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST,
  day: "numeric",
  month: "short",
});
const MOMENTS = ["invoice_at", "collected_at", "ready_at"];

const STATUS = {
  ready: "Ready",
  pending: "Report pending",
  unbilled: "Not billed",
  early: "Sample before bill",
};

const NOTE =
  "One row per patient per visit date. Invoice time is when the bill carrying the tests was finalised. Waiting TAT runs from the invoice to the first sample collected. Reporting TAT runs from the invoice to the last report being ready, once every value is approved. A time that is missing, or earlier than the invoice, is left blank and kept out of the averages.";

const ALL_OUTSIDE_SQL = `COALESCE(
  (SELECT bool_and(${LAB_ROUTE_OUTSIDE_SQL("t.lab_route", "o.is_outsourced")})
     FROM giniflow_lab_order_tests t
    WHERE t.lab_order_id = o.id AND t.status <> 'cancelled'),
  o.is_outsourced, FALSE)`;

const SCOPE_SQL = `CASE
  WHEN o.kind <> 'lab' THEN 'machine'
  WHEN ${ORDER_HOME_COLLECTED_SQL("o")} THEN 'home'
  WHEN ${ALL_OUTSIDE_SQL} THEN 'outside'
  ELSE 'in_house' END`;

const secondsFrom = (start, end) =>
  `CASE WHEN ${end} >= ${start} THEN ROUND(EXTRACT(EPOCH FROM ${end} - ${start}))::int END`;

const phoneDigitsOf = (raw, digits) =>
  /\p{L}/u.test(raw) || digits.length < PHONE_SEARCH_MIN ? "" : digits.slice(-PHONE_DIGITS);

function tatSql(filters) {
  const scope = reportScope(filters, { day: { date: "v.visit_date" } });
  const where = [scope.sql];
  if (filters.q) {
    const { raw, term, digits } = patientSearchParams(filters.q);
    where.push(PATIENT_SEARCH_SQL("p", scope.bind(term), scope.bind(phoneDigitsOf(raw, digits))));
  }
  const kept = filters.scope === LAB_TAT_ALL ? "" : `WHERE o.scope = ${scope.bind(filters.scope)}`;
  const sql = `
    WITH picked AS (
      SELECT o.id, o.sample_status, o.uploaded_at, v.id AS visit_id, v.visit_date AS day,
             v.patient_id, ${SCOPE_SQL} AS scope
        FROM giniflow_lab_orders o
        JOIN giniflow_visits v ON v.id = o.visit_id
        JOIN patients p ON p.id = v.patient_id
       WHERE o.urgency = 'today' AND o.sample_status <> 'cancelled'
         AND v.current_status NOT IN ('no_show', 'cancelled')
         AND ${where.join(" AND ")}
    ),
    kept AS (SELECT o.* FROM picked o ${kept}),
    marks AS (
      SELECT e.lab_order_id,
             MIN(CASE WHEN e.meta->>'collectedAt' ~ ${ISO_INSTANT}
                      THEN (e.meta->>'collectedAt')::timestamptz ELSE e.occurred_at END)
               FILTER (WHERE e.status = 'sample_collected') AS collected_at,
             MIN(e.occurred_at) FILTER (WHERE e.status IN (${DONE})) AS ready_at
        FROM giniflow_lab_order_events e
        JOIN kept o ON o.id = e.lab_order_id
       WHERE e.track = 'sample'
       GROUP BY e.lab_order_id
    ),
    invoices AS (
      SELECT DISTINCT ON (l.lab_order_id) l.lab_order_id, b.finalised_at, b.bill_no
        FROM bill_lines l
        JOIN bills b ON b.id = l.bill_id
        JOIN kept o ON o.id = l.lab_order_id
       WHERE b.bill_type = 'invoice' AND b.finalised_at IS NOT NULL
       ORDER BY l.lab_order_id, b.finalised_at
    ),
    timed AS (
      SELECT o.visit_id, o.day, o.patient_id, o.scope, i.finalised_at AS invoice_at, i.bill_no,
             m.collected_at,
             CASE WHEN o.sample_status IN (${DONE}) THEN COALESCE(m.ready_at, o.uploaded_at) END
               AS ready_at
        FROM kept o
        LEFT JOIN marks m ON m.lab_order_id = o.id
        LEFT JOIN invoices i ON i.lab_order_id = o.id
    ),
    visits AS (
      SELECT visit_id, day, patient_id,
             MIN(invoice_at) AS invoice_at,
             (array_agg(bill_no ORDER BY invoice_at) FILTER (WHERE invoice_at IS NOT NULL))[1]
               AS bill_no,
             MIN(collected_at) AS collected_at,
             CASE WHEN bool_and(ready_at IS NOT NULL) THEN MAX(ready_at) END AS ready_at,
             array_agg(DISTINCT scope ORDER BY scope) AS scopes
        FROM timed
       GROUP BY visit_id, day, patient_id
    )
    SELECT x.day::text AS day, p.name, p.file_no, p.sex, x.bill_no,
           x.invoice_at, x.collected_at, x.ready_at, x.scopes,
           ${secondsFrom("x.invoice_at", "x.collected_at")} AS waiting,
           ${secondsFrom("x.invoice_at", "x.ready_at")} AS reporting
      FROM visits x
      JOIN patients p ON p.id = x.patient_id
     ORDER BY x.day, x.invoice_at NULLS LAST, p.name, x.visit_id`;
  return { sql, params: scope.params };
}

const statusOf = (row) => {
  if (!row.invoice_at) return STATUS.unbilled;
  if (row.collected_at && row.waiting === null) return STATUS.early;
  return row.ready_at ? STATUS.ready : STATUS.pending;
};

const shownDay = (day) => day.split("-").reverse().join("/");
const countOf = (count, noun) =>
  `${count.toLocaleString("en-IN")} ${noun}${count === 1 ? "" : "s"}`;

function averages(rows) {
  const mean = (key) => {
    const values = rows.map((row) => row[key]).filter((value) => value !== null);
    return {
      timed: values.length,
      value: values.length
        ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
        : null,
    };
  };
  return {
    patients: rows.length,
    waiting: mean("waiting"),
    reporting: mean("reporting"),
    pending: rows.filter((row) => !row.ready_at).length,
  };
}

const patientRow = (row) => ({
  ...row,
  label: row.name,
  status: statusOf(row),
  tests: row.scopes.map(labTatScopeLabel).join(", "),
});

function clockText(value, day) {
  if (!value) return null;
  const at = new Date(value);
  const clock = IST_CLOCK.format(at);
  return IST_DAY.format(at) === day ? clock : `${IST_SHORT_DAY.format(at)}, ${clock}`;
}

const withClocks = (row) => ({
  ...row,
  ...Object.fromEntries(MOMENTS.map((key) => [key, clockText(row[key], row.day)])),
});

function dayGroups(rows) {
  const days = new Map();
  for (const row of rows) days.set(row.day, [...(days.get(row.day) ?? []), row]);
  return [...days].flatMap(([day, list]) => {
    const total = averages(list);
    return [
      {
        depth: 1,
        label: `${shownDay(day)} · ${countOf(total.patients, "patient")}`,
        waiting: total.waiting.value,
        reporting: total.reporting.value,
      },
      ...list.map((row) => ({ ...withClocks(row), depth: 2 })),
    ];
  });
}

const timedText = (mean, patients) =>
  `${mean.timed.toLocaleString("en-IN")} of ${countOf(patients, "patient")} timed`;

const tilesFor = (total) => [
  {
    key: "tat_patients",
    label: "Total patients",
    kind: "count",
    value: total.patients,
    sub: "one per visit date",
  },
  {
    key: "avg_waiting",
    label: "Avg waiting TAT",
    kind: "duration",
    value: total.waiting.value,
    sub: timedText(total.waiting, total.patients),
  },
  {
    key: "avg_reporting",
    label: "Avg reporting TAT",
    kind: "duration",
    value: total.reporting.value,
    sub: timedText(total.reporting, total.patients),
  },
  {
    key: "tat_pending",
    label: "Reports pending",
    kind: "count",
    value: total.pending,
    sub: "not ready yet",
  },
];

const summaryFor = (total) => [
  `Total patients: ${total.patients}`,
  `Average waiting TAT: ${tatDurationText(total.waiting.value)} (${timedText(total.waiting, total.patients)})`,
  `Average reporting TAT: ${tatDurationText(total.reporting.value)} (${timedText(total.reporting, total.patients)})`,
  `Reports pending: ${total.pending}`,
];

const columnsFor = (filters, flat) => [
  ...(flat
    ? [col("day", "Date of visit", "date"), col("label", "Patient name", "text")]
    : [col("label", "Date / patient", "text")]),
  col("file_no", "UHID", "text"),
  col("sex", "Gender", "text"),
  col("bill_no", "Bill no.", "text"),
  col("invoice_at", "Invoice time", flat ? "instant" : "text"),
  col("collected_at", "Sample collected", flat ? "instant" : "text"),
  col("ready_at", "Report ready", flat ? "instant" : "text"),
  col("waiting", "Waiting TAT", "duration"),
  col("reporting", "Reporting TAT", "duration"),
  col("status", "Status", "text"),
  ...(filters.scope === LAB_TAT_ALL ? [col("tests", "Tests", "text")] : []),
];

export async function tatReport(filters, db, { flat = false } = {}) {
  const { sql, params } = tatSql(filters);
  const { rows } = await db.query(sql, params);
  const patients = rows.map(patientRow);
  const total = averages(patients);
  return {
    tiles: tilesFor(total),
    sections: [
      section(
        "tat",
        "Turnaround time by patient",
        columnsFor(filters, flat),
        flat ? patients : dayGroups(patients),
        null,
        {
          note: NOTE,
          count: patients.length,
          ...(flat ? { summary: summaryFor(total) } : {}),
        },
      ),
    ],
  };
}
