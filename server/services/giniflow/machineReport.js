import { patientAgeSql } from "../patientAgeSql.js";
import ExcelJS from "exceljs";
import pool from "../../config/db.js";
import { getMachines } from "./machineCatalog.js";
import { sheet } from "../reports/opdSummaryExport.js";
import { machineFor, machineForTest, machinesForStation } from "../../../shared/machineStages.js";
import { formatDateRange } from "../../../shared/dateFormat.js";
import { DATE_STYLE, excelDay } from "../../utils/excelDates.js";

export const MACHINE_REPORT_PAGE_MAX = 100;

const DONE_TESTS_SQL = `
  WITH test_machine AS (
    SELECT * FROM unnest($3::text[], $4::text[]) AS m(test_name, machine)
  ),
  doc_machine AS (
    SELECT * FROM unnest($5::text[], $6::text[]) AS m(doc_type, machine)
  ),
  order_tests AS (
    SELECT v.patient_id, v.visit_date, m.machine, doc.short_name AS ordered_by,
           COALESCE(started.day, v.visit_date) AS day
      FROM giniflow_lab_orders o
      JOIN giniflow_visits v ON v.id = o.visit_id
      JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      JOIN test_machine m ON m.test_name = t.test_name
      LEFT JOIN doctors doc ON doc.id = o.ordered_by
      LEFT JOIN LATERAL (
        SELECT (max(e.occurred_at) AT TIME ZONE 'Asia/Kolkata')::date AS day
          FROM giniflow_lab_order_events e
         WHERE e.lab_order_id = o.id AND e.track = 'sample' AND e.status = 'in_progress'
      ) started ON TRUE
     WHERE o.kind = 'machine' AND o.sample_status IN ('done', 'reported')
  ),
  report_tests AS (
    SELECT d.patient_id, d.doc_date AS day, m.machine
      FROM documents d
      JOIN doc_machine m ON m.doc_type = d.doc_type
     WHERE d.source = 'healthray'
       AND d.doc_date BETWEEN $1::date AND $2::date
       AND d.giniflow_lab_order_id IS NULL
       AND d.giniflow_extra_report_of IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM order_tests ot
          WHERE ot.patient_id = d.patient_id AND ot.machine = m.machine
            AND d.doc_date IN (ot.day, ot.visit_date)
       )
  ),
  done AS (
    SELECT patient_id, day, machine, ordered_by
      FROM order_tests
     WHERE day BETWEEN $1::date AND $2::date
    UNION ALL
    SELECT patient_id, day, machine, NULL FROM report_tests
  ),
  rows AS (
    SELECT d.day, p.id AS patient_id, p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex,
           array_agg(DISTINCT d.machine) AS machines,
           string_agg(DISTINCT d.ordered_by, ', ') AS ordered_by
      FROM done d
      JOIN patients p ON p.id = d.patient_id
     WHERE NOT COALESCE(p.is_blocked, FALSE)
       AND ($7::text[] IS NULL OR d.machine = ANY($7))
       AND ($8::text IS NULL OR p.name ILIKE '%' || $8 || '%' OR p.file_no ILIKE '%' || $8 || '%')
     GROUP BY d.day, p.id
  )`;

const literalSearch = (q) => (q ? q.replace(/[\\%_]/g, "\\$&") : null);

async function reportScope(filters, station, db) {
  const catalogue = await getMachines(db);
  const machines = machinesForStation(catalogue, station);
  if (filters.machine?.some((id) => !machineFor(machines, id))) {
    throw Object.assign(new Error("That test is not done at this station"), { status: 400 });
  }
  const { rows } = await db.query(
    `SELECT DISTINCT t.test_name
       FROM giniflow_lab_order_tests t
       JOIN giniflow_lab_orders o ON o.id = t.lab_order_id
      WHERE o.kind = 'machine'`,
  );
  const tests = rows
    .map((r) => ({ name: r.test_name, machine: machineForTest(catalogue, r.test_name)?.id }))
    .filter((t) => machineFor(machines, t.machine));
  const docs = machines.flatMap((m) => m.docTypes.map((type) => ({ type, machine: m.id })));
  return {
    machines,
    params: [
      filters.from,
      filters.to,
      tests.map((t) => t.name),
      tests.map((t) => t.machine),
      docs.map((d) => d.type),
      docs.map((d) => d.machine),
      filters.machine ?? null,
      literalSearch(filters.q),
    ],
  };
}

const shapeRow = (machines) => (row) => ({
  date: row.day,
  patientId: row.patient_id,
  name: row.name,
  fileNo: row.file_no,
  age: row.age,
  sex: row.sex,
  tests: machines.filter((m) => row.machines.includes(m.id)).map((m) => m.name),
  orderedBy: row.ordered_by,
});

async function summaryOf({ machines, params }, filters, db) {
  const { rows } = await db.query(
    `${DONE_TESTS_SQL}
     SELECT (SELECT count(*)::int FROM rows) AS total,
            (SELECT count(DISTINCT patient_id)::int FROM rows) AS patients,
            (SELECT COALESCE(sum(cardinality(machines)), 0)::int FROM rows) AS tests,
            (SELECT COALESCE(json_object_agg(c.machine, c.n), '{}'::json)
               FROM (SELECT m.machine, count(*)::int AS n
                       FROM rows r, unnest(r.machines) AS m(machine)
                      GROUP BY m.machine) c) AS by_machine`,
    params,
  );
  const { total, patients, tests, by_machine: counts } = rows[0];
  return {
    total,
    summary: {
      patients,
      tests,
      byMachine: machines
        .filter((m) => !filters.machine || filters.machine.includes(m.id))
        .map((m) => ({ id: m.id, name: m.name, icon: m.icon, tests: counts[m.id] ?? 0 })),
    },
  };
}

async function listRows({ machines, params }, db, { limit = null, offset = 0 } = {}) {
  const { rows } = await db.query(
    `${DONE_TESTS_SQL}
     SELECT * FROM rows ORDER BY day DESC, name, patient_id LIMIT $9 OFFSET $10`,
    [...params, limit, offset],
  );
  return rows.map(shapeRow(machines));
}

export async function getMachineReport(filters, station, db = pool) {
  const page = filters.page ?? 1;
  const pageSize = Math.min(filters.pageSize ?? 25, MACHINE_REPORT_PAGE_MAX);
  const scope = await reportScope(filters, station, db);
  const { total, summary } = await summaryOf(scope, filters, db);
  const rows = await listRows(scope, db, { limit: pageSize, offset: (page - 1) * pageSize });
  return {
    from: filters.from,
    to: filters.to,
    machines: scope.machines.map((m) => ({ id: m.id, name: m.name })),
    rows,
    total,
    page,
    pageSize,
    summary,
  };
}

export async function machineReportWorkbook(filters, station, { label, prefix }, db = pool) {
  const scope = await reportScope(filters, station, db);
  const { total, summary } = await summaryOf(scope, filters, db);
  const rows = await listRows(scope, db);
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  sheet(
    workbook,
    "Summary",
    [
      { header: "Measure", key: "label", width: 34 },
      { header: "Value", key: "value", width: 28 },
    ],
    [
      { label: "Station", value: label },
      { label: "Dates", value: formatDateRange(filters.from, filters.to) },
      ...(filters.machine
        ? [{ label: "Tests chosen", value: summary.byMachine.map((m) => m.name).join(", ") }]
        : []),
      ...(filters.q ? [{ label: "Search", value: filters.q }] : []),
      { label: "Patients", value: summary.patients },
      { label: "Patient visits", value: total },
      { label: "Tests done", value: summary.tests },
      ...summary.byMachine.map((m) => ({ label: `${m.name} done`, value: m.tests })),
    ],
  );
  sheet(
    workbook,
    "Patients",
    [
      {
        header: "Date",
        key: "date",
        width: 14,
        style: DATE_STYLE,
      },
      { header: "Patient", key: "name", width: 30 },
      { header: "UHID", key: "fileNo", width: 16 },
      { header: "Age", key: "age", width: 8 },
      { header: "Sex", key: "sex", width: 10 },
      { header: "Tests done", key: "tests", width: 32 },
      { header: "Number of tests", key: "count", width: 18 },
      { header: "Ordered by", key: "orderedBy", width: 26 },
    ],
    rows.map((r) => ({
      ...r,
      date: excelDay(r.date),
      tests: r.tests.join(", "),
      count: r.tests.length,
    })),
  );
  return {
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    fileName: `${prefix}-report-${filters.from}-to-${filters.to}.xlsx`,
  };
}
