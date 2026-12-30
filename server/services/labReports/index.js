import pool from "../../config/db.js";
import { col, reportCatalog, ROW_CAP, section } from "../billing/reports.js";
import { cleanFilters, FILTER_LABELS } from "../billing/reportsFilters.js";
import { httpError } from "../billing/transaction.js";
import {
  billedByPeriod,
  categoriesReport,
  consultantsReport,
  detailsReport,
  MONEY,
  revenueTiles,
  testsReport,
} from "./revenue.js";
import { tatReport } from "./tat.js";
import { WORK_COLUMNS, workByPeriod, workloadReport, workTiles } from "./workload.js";
import {
  LAB_TAT_DEFAULT_SCOPE,
  LAB_TAT_REPORT,
  LAB_TAT_SCOPE_KEYS,
} from "../../../shared/labTat.js";

const REVENUE_FILTERS = ["group", "subgroup", "category", "sub_category", "consultant"];
const PERIOD_TITLES = { none: "Whole range", day: "Day", week: "Week of", month: "Month of" };

async function overviewReport(filters, db) {
  const [work, billed] = await Promise.all([
    workByPeriod(filters, db),
    billedByPeriod(filters, db),
  ]);
  const byKey = new Map();
  for (const row of work.rows) byKey.set(row.key, row);
  for (const { key, patients, ...row } of billed.rows)
    byKey.set(key, { ...byKey.get(key), key, ...row, billed_patients: patients });
  const label = (key) => key ?? `${filters.from} to ${filters.to}`;
  const rows = [...byKey.values()]
    .sort((a, b) => String(b.key).localeCompare(String(a.key)))
    .map((row) => ({ ...row, label: label(row.key) }));
  return {
    tiles: [...workTiles(work.total), ...revenueTiles(billed.total)],
    sections: [
      section(
        "overview",
        "Lab work and revenue",
        [
          col("label", PERIOD_TITLES[filters.period], "text"),
          ...WORK_COLUMNS,
          col("bills", "Bills", "count"),
          col("billed", "Tests billed", "quantity"),
          ...MONEY,
        ],
        rows,
        rows.length ? { ...billed.total, ...work.total } : null,
        {
          note: "Tests are counted on the visit date. Money is counted on the bill date, from finalised Gini bills, less credit notes. Bills made in HealthRay are not included.",
        },
      ),
    ],
  };
}

export const LAB_REPORTS = {
  overview: {
    title: "Overview",
    filters: ["period", "consultant"],
    period: "day",
    run: overviewReport,
  },
  tests: { title: "Revenue by test", filters: REVENUE_FILTERS, run: testsReport },
  details: { title: "Details", filters: REVENUE_FILTERS, search: true, run: detailsReport },
  workload: { title: "Workload", filters: ["consultant"], run: workloadReport },
  categories: { title: "By category", filters: REVENUE_FILTERS, run: categoriesReport },
  consultants: { title: "By consultant", filters: REVENUE_FILTERS, run: consultantsReport },
  [LAB_TAT_REPORT]: {
    title: "Turnaround time",
    filters: ["scope"],
    choices: { scope: { values: LAB_TAT_SCOPE_KEYS, fallback: LAB_TAT_DEFAULT_SCOPE } },
    search: true,
    standalone: true,
    run: tatReport,
  },
};

const reportFor = (key) => {
  if (!Object.hasOwn(LAB_REPORTS, key)) throw httpError(404, "There is no such lab report");
  return LAB_REPORTS[key];
};

function filtersFor(report, { q, ...input }) {
  const filters = cleanFilters(input, report);
  const search = typeof q === "string" ? q.trim() : "";
  if (!search) return filters;
  if (!report.search)
    throw httpError(400, `The ${report.title} report can't be searched by patient`);
  return { ...filters, q: search };
}

export async function runLabReport(
  key,
  input = {},
  db = pool,
  { cap = ROW_CAP, flat = false } = {},
) {
  const report = reportFor(key);
  const filters = filtersFor(report, input);
  const { tiles, sections } = await report.run(filters, db, { flat });
  return {
    key,
    title: report.title,
    filters,
    generated_at: new Date().toISOString(),
    tiles,
    sections: sections.map((part) => ({
      ...part,
      rows: part.rows.slice(0, cap),
      row_count: part.rows.length,
      truncated: part.rows.length > cap,
    })),
  };
}

export async function labReportCatalog(db = pool) {
  const [catalog, used] = await Promise.all([
    reportCatalog(db),
    db.query(
      `SELECT DISTINCT g.code AS group_code, s.code
         FROM service_items i
         JOIN giniflow_test_catalog tc ON tc.id = i.test_catalog_id AND tc.category <> 'machine'
         JOIN service_subgroups s ON s.id = i.subgroup_id
         JOIN service_groups g ON g.id = s.group_id
        WHERE i.kind = 'test'`,
    ),
  ]);
  const groups = new Set(used.rows.map((row) => row.group_code));
  const subgroups = new Set(used.rows.map((row) => row.code));
  return {
    reports: Object.entries(LAB_REPORTS).map(([key, report]) => ({
      key,
      title: report.title,
      filters: report.filters,
      period: report.period ?? null,
      open_start: false,
      search: Boolean(report.search),
      standalone: Boolean(report.standalone),
    })),
    filter_labels: FILTER_LABELS,
    periods: catalog.periods,
    range_days_max: catalog.range_days_max,
    today: catalog.today,
    options: {
      groups: catalog.options.groups.filter((group) => groups.has(group.code)),
      subgroups: catalog.options.subgroups.filter((sub) => subgroups.has(sub.code)),
      categories: catalog.options.categories,
      consultants: catalog.options.consultants,
      users: [],
    },
  };
}
