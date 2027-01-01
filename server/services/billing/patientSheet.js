import pool from "../../config/db.js";
import { paise, rupeesFromPaise } from "../../../shared/labPayment.js";
import {
  AUDIT_EXPORT_MAX,
  AUDIT_PAYMENT_MODES,
  AUDIT_PAYMENT_STATES,
} from "../../../shared/billingAudit.js";
import { DEPOSIT_MODE, MONEY_COLUMNS } from "../../../shared/billingVocab.js";
import { monthLabel } from "../../../shared/billingDashboardText.js";
import {
  machinesOnBillLine,
  MACHINE_SAMPLE_FLOW,
  MACHINE_STATUS_TO_STAGE,
} from "../../../shared/machineStages.js";
import {
  balanceOf,
  CHARGE_HEADS,
  filterValues,
  headOfLine,
  isSummed,
  OPTIONAL_KEYS,
  SHEET_GROUPS,
  SHEET_VISIT_TYPES,
  sheetColumns,
  STATUS_TESTS,
} from "../../../shared/patientSheet.js";
import { getMachines } from "../giniflow/machineCatalog.js";
import {
  BILL_SORT,
  billPage,
  billQuery,
  cleanAuditBillFilters,
  cleanChoice,
  cleanCode,
  cleanId,
  cleanPaging,
  optionsOf,
  shapeAuditBill,
  tooMany,
  workbookOf,
} from "./auditReport.js";
import { indiaToday } from "./categoryResolver.js";
import { MONEY_COLUMN, pharmacyBilledInScribe } from "./dashboard.js";
import { LINE_KIND } from "./dashboardCharges.js";
import { BILLED, CONCESSION, GROSS } from "./dashboardSql.js";
import { SIGN } from "./reports.js";

const VISIT_TYPE_SQL = {
  new: `a.visit_type ILIKE 'new%'`,
  follow_up: `a.visit_type ILIKE 'follow%'`,
};
const ALL_ROWS = "all";
const EXPORT_BATCH = 1000;
const STAGE_LABEL = {
  ordered: "Ordered",
  in_progress: "In progress",
  done: "Done",
  reported: "Reported",
};

const LIST_FILTERS = {
  consultant: (value) => cleanId(value, "Doctor"),
  visit_type: (value) => cleanChoice(value, SHEET_VISIT_TYPES, "Visit type"),
  category: (value) => cleanCode(value, "Category"),
  sub_category: (value) => cleanCode(value, "Sub-category"),
  payment: (value) => cleanChoice(value, AUDIT_PAYMENT_STATES, "Payment status"),
  mode: (value) => cleanChoice(value, AUDIT_PAYMENT_MODES, "Payment mode"),
};

function cleanFilters(input) {
  const lists = {};
  const single = { ...input };
  for (const [key, clean] of Object.entries(LIST_FILTERS)) {
    const values = filterValues(single[key]).map(clean);
    lists[key] = values.length ? values : null;
    delete single[key];
  }
  return { ...cleanAuditBillFilters(single), ...lists };
}

const PAID_STATE = `(payment_state = 'paid' OR (payment_state = 'not_applicable' AND draft_count > 0))`;

const paymentSql = (states, bind) => {
  const listed = `payment_state = ANY(${bind(states)}::text[])`;
  return states.includes("paid") ? `(${listed} OR ${PAID_STATE})` : listed;
};

function sheetQuery(filters) {
  const { payment, mode, visit_type: visitType, ...forBills } = filters;
  return billQuery(
    { ...forBills, payment: null, mode: null },
    {
      bills: [
        BILLED,
        ...(visitType ? [`(${visitType.map((type) => VISIT_TYPE_SQL[type]).join(" OR ")})`] : []),
      ],
      days: (bind) => [
        ...(payment ? [paymentSql(payment, bind)] : []),
        ...(mode ? [`modes::text[] && ${bind(mode)}::text[]`] : []),
      ],
    },
  );
}

const pairsOf = (rows) =>
  rows.flatMap((row) => row.bills.map((bill) => ({ row_key: row.row_key, bill_id: bill.id })));

const SCOPE = `scope AS (SELECT * FROM unnest($1::text[], $2::uuid[]) AS s(row_key, bill_id))`;
const scopeParams = (pairs) => [pairs.map((p) => p.row_key), pairs.map((p) => p.bill_id)];

async function lineFacts(pairs, db) {
  const { rows } = await db.query(
    `WITH ${SCOPE}
     SELECT s.row_key, l.bill_name AS name, sg.name AS group_name, ${LINE_KIND} AS kind,
            SUM(${SIGN} * l.quantity) AS quantity, SUM(${SIGN} * ${GROSS}) AS charges,
            SUM(${SIGN} * ${CONCESSION}) AS discount, SUM(${SIGN} * (l.cgst + l.sgst)) AS tax,
            SUM(${SIGN} * l.claim_amount) AS claim
       FROM scope s JOIN bills b ON b.id = s.bill_id JOIN bill_lines l ON l.bill_id = b.id
       LEFT JOIN service_items si ON si.id = l.service_item_id
       LEFT JOIN service_groups sg ON lower(sg.code) = lower(l.group_code)
      GROUP BY 1, 2, 3, 4
      ORDER BY 1, 2`,
    scopeParams(pairs),
  );
  return rows;
}

async function moneyFacts(pairs, db) {
  const { rows } = await db.query(
    `WITH ${SCOPE}
     SELECT s.row_key, ${MONEY_COLUMN} AS col,
            SUM(CASE WHEN m.direction = 'in' THEN m.amount ELSE -m.amount END) AS amount
       FROM scope s JOIN payments m ON m.bill_id = s.bill_id
      WHERE m.voided_at IS NULL
      GROUP BY 1, 2`,
    scopeParams(pairs),
  );
  return rows;
}

async function bookingFacts(pairs, db) {
  const { rows } = await db.query(
    `WITH ${SCOPE}
     SELECT s.row_key,
            string_agg(DISTINCT CASE WHEN a.visit_type ILIKE 'new%' THEN 'New'
                                     WHEN a.visit_type ILIKE 'follow%' THEN 'Follow Up'
                                     ELSE NULLIF(btrim(a.visit_type), '') END, ', ') AS visit_type,
            string_agg(DISTINCT COALESCE(NULLIF(btrim(a.condition), ''),
                                         NULLIF(btrim(a.sheet_condition), '')), ', ') AS condition,
            (SELECT string_agg(DISTINCT d.code, ', ') FROM scope x
               JOIN bill_lines l ON l.bill_id = x.bill_id
               JOIN bill_line_discounts d ON d.bill_line_id = l.id
              WHERE x.row_key = s.row_key AND d.code IS NOT NULL) AS codes
       FROM scope s JOIN bills b ON b.id = s.bill_id LEFT JOIN appointments a ON a.id = b.appointment_id
      GROUP BY s.row_key`,
    scopeParams(pairs),
  );
  return rows;
}

const DAY_SCOPE = `day AS (SELECT * FROM unnest($1::text[], $2::int[], $3::date[])
  AS d(row_key, patient_id, bill_date))`;
const dayParams = (rows) => [
  rows.map((r) => r.row_key),
  rows.map((r) => r.patient.id),
  rows.map((r) => r.bill_date),
];
const CLOCK = (col) => `to_char(${col} AT TIME ZONE 'Asia/Kolkata', 'HH24:MI')`;

async function visitFacts(rows, db) {
  const { rows: found } = await db.query(
    `WITH ${DAY_SCOPE}
     SELECT d.row_key, sd.name AS care_team,
            (SELECT ${CLOCK("MIN(e.occurred_at)")} FROM giniflow_visit_events e
              WHERE e.visit_id = v.id AND e.status = 'checked_in') AS check_in,
            (SELECT ${CLOCK("MAX(e.occurred_at)")} FROM giniflow_visit_events e
              WHERE e.visit_id = v.id AND e.status = 'exited' AND v.current_status = 'exited') AS check_out
       FROM day d
       JOIN giniflow_visits v ON v.patient_id = d.patient_id AND v.visit_date = d.bill_date
       LEFT JOIN doctors sd ON sd.id = v.assigned_sd_id`,
    dayParams(rows),
  );
  return found;
}

async function testFacts(rows, db) {
  const [orders, declined] = await Promise.all([
    db.query(
      `WITH ${DAY_SCOPE}
       SELECT d.row_key, t.test_name, o.sample_status
         FROM day d
         JOIN giniflow_visits v ON v.patient_id = d.patient_id AND v.visit_date = d.bill_date
         JOIN giniflow_lab_orders o ON o.visit_id = v.id AND o.kind = 'machine'
         JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id AND t.status <> 'cancelled'`,
      dayParams(rows),
    ),
    db.query(
      `WITH ${DAY_SCOPE}
       SELECT d.row_key, x.test_key
         FROM day d
         JOIN giniflow_visits v ON v.patient_id = d.patient_id AND v.visit_date = d.bill_date
         JOIN giniflow_tests_due_decisions x ON x.visit_id = v.id AND x.decision = 'declined'`,
      dayParams(rows),
    ),
  ]);
  return { orders: orders.rows, declined: declined.rows };
}

async function pharmacyFacts(rows, db) {
  const { rows: found } = await db.query(
    `WITH ${DAY_SCOPE}
     SELECT d.row_key, string_agg(b.bill_no, ', ' ORDER BY b.bill_no) AS invoices,
            SUM(CASE WHEN b.bill_type = 'credit_note' THEN -b.net_amount ELSE b.net_amount END) AS amount
       FROM day d
       JOIN pharmacy_bills b ON b.patient_id = d.patient_id AND b.bill_date = d.bill_date
      WHERE b.status = 'final'
      GROUP BY d.row_key`,
    dayParams(rows),
  );
  return found;
}

function groupByRow(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.row_key)) groups.set(row.row_key, []);
    groups.get(row.row_key).push(row);
  }
  return groups;
}

const quantityText = (quantity) => (quantity === 1 ? "" : ` × ${quantity}`);

function lineCells(lines, machines) {
  const cells = { tax: 0, claim: 0, x_ray_count: 0, charge_total: 0, discount_total: 0 };
  for (const head of CHARGE_HEADS) {
    cells[`charge_${head.key}`] = 0;
    cells[`discount_${head.key}`] = 0;
  }
  const xRays = [];
  const others = [];
  for (const line of lines) {
    const head = headOfLine(line, machinesOnBillLine(machines, line.name));
    const charges = paise(line.charges);
    const discount = paise(line.discount);
    const quantity = Number(line.quantity);
    cells[`charge_${head}`] += charges;
    cells[`discount_${head}`] += discount;
    cells.charge_total += charges;
    cells.discount_total += discount;
    cells.tax += paise(line.tax);
    cells.claim += paise(line.claim);
    if (head === "x_ray") {
      cells.x_ray_count += quantity;
      xRays.push(`${line.name}${quantityText(quantity)}`);
    }
    if (head === "misc") others.push(`${line.name}${quantityText(quantity)}`);
  }
  for (const { key } of CHARGE_HEADS) {
    cells[`net_${key}`] = cells[`charge_${key}`] - cells[`discount_${key}`];
  }
  return { ...cells, x_ray_type: xRays.join(", "), misc_detail: others.join(", ") };
}

function moneyCells(payments) {
  const cells = Object.fromEntries(MONEY_COLUMNS.map((column) => [`pay_${column.key}`, 0]));
  cells.pay_deposit = 0;
  cells.received = 0;
  for (const payment of payments) {
    const key = payment.col === DEPOSIT_MODE ? "pay_deposit" : `pay_${payment.col}`;
    const amount = paise(payment.amount);
    cells[key] = (cells[key] ?? 0) + amount;
    cells.received += amount;
  }
  return cells;
}

function statusCells(orders, declined, machines) {
  const cells = {};
  for (const { key } of STATUS_TESTS) {
    const reached = orders
      .filter((order) => machinesOnBillLine(machines, order.test_name).includes(key))
      .map((order) => MACHINE_SAMPLE_FLOW.indexOf(order.sample_status));
    const stage = MACHINE_STATUS_TO_STAGE[MACHINE_SAMPLE_FLOW[Math.max(-1, ...reached)]];
    const wasDeclined = declined.some((decision) => decision.test_key === key);
    cells[`status_${key}`] =
      STAGE_LABEL[stage] ?? (reached.length ? "Ordered" : wasDeclined ? "Declined" : "");
  }
  return cells;
}

const checkCell = (cells) => (balanceOf(cells) === 0 ? "OK" : "Does not match");

async function fillRows(rows, machines, pharmacy, db) {
  if (!rows.length) return [];
  const pairs = pairsOf(rows);
  const [lines, money, bookings] = await Promise.all([
    lineFacts(pairs, db),
    moneyFacts(pairs, db),
    bookingFacts(pairs, db),
  ]);
  const visits = await visitFacts(rows, db);
  const tests = await testFacts(rows, db);
  const sales = pharmacy ? await pharmacyFacts(rows, db) : [];
  const linesOf = groupByRow(lines);
  const moneyOf = groupByRow(money);
  const bookingOf = groupByRow(bookings);
  const visitOf = groupByRow(visits);
  const ordersOf = groupByRow(tests.orders);
  const declinedOf = groupByRow(tests.declined);
  const salesOf = groupByRow(sales);
  return rows.map((row) => {
    const key = row.row_key;
    const booking = bookingOf.get(key)?.[0] ?? {};
    const visit = visitOf.get(key)?.[0] ?? {};
    const sale = salesOf.get(key)?.[0];
    const cells = {
      bill_no: row.bills.map((bill) => bill.bill_no ?? "Draft").join(", "),
      bill_date: row.bill_date,
      file_no: row.patient.file_no,
      patient_name: row.patient.name,
      visit_type: booking.visit_type,
      doctor: row.consultant,
      category: row.category_label,
      condition: booking.condition,
      care_team: visit.care_team,
      check_in: visit.check_in,
      check_out: visit.check_out,
      month: monthLabel(row.bill_date),
      ...lineCells(linesOf.get(key) ?? [], machines),
      ...statusCells(ordersOf.get(key) ?? [], declinedOf.get(key) ?? [], machines),
      ...moneyCells(moneyOf.get(key) ?? []),
      discount_codes: booking.codes,
      pending: row.amounts.due,
      net_revenue: row.amounts.payable,
      round_off: row.amounts.round_off,
      pharmacy_charges: sale ? paise(sale.amount) : 0,
      pharmacy_invoice: sale?.invoices ?? "",
    };
    cells.check = checkCell(cells);
    return { row_key: key, cells };
  });
}

async function allRows(q, db) {
  const { rows } = await db.query(
    `SELECT row_key, patient_id, day_text, bill_list, round_off FROM (${q.base}) every_row`,
    q.params,
  );
  return rows;
}

async function totalOf(q, totals, machines, pharmacy, db) {
  const rows = await allRows(q, db);
  const pairs = rows.flatMap((row) =>
    row.bill_list.map((bill) => ({ row_key: ALL_ROWS, bill_id: bill.id })),
  );
  const [lines, money] = await Promise.all([lineFacts(pairs, db), moneyFacts(pairs, db)]);
  const days = rows.map((row) => ({
    row_key: ALL_ROWS,
    patient: { id: row.patient_id },
    bill_date: row.day_text,
  }));
  const [sales] = pharmacy ? await pharmacyFacts(days, db) : [];
  const cells = {
    ...lineCells(lines, machines),
    ...moneyCells(money),
    pending: totals.due,
    net_revenue: totals.payable,
    round_off: rows.reduce((sum, row) => sum + paise(row.round_off ?? 0), 0),
    pharmacy_charges: sales ? paise(sales.amount) : 0,
  };
  cells.check = checkCell(cells);
  const { x_ray_type: _types, misc_detail: _detail, ...summed } = cells;
  return { count: rows.length, cells: summed };
}

const usedOf = (total, rows) =>
  OPTIONAL_KEYS.filter((key) => total.cells[key] || rows.some((row) => row.cells[key]));

export async function listPatientSheet(input = {}, db = pool) {
  const filters = cleanFilters(input);
  const { page, size } = cleanPaging(input);
  const machines = await getMachines(db);
  const pharmacy = await pharmacyBilledInScribe(db);
  const found = await billPage(db, sheetQuery(filters), BILL_SORT[filters.sort], {
    limit: size,
    offset: (page - 1) * size,
  });
  const total = await totalOf(sheetQuery(filters), found.totals, machines, pharmacy, db);
  const rows = await fillRows(found.rows.map(shapeAuditBill), machines, pharmacy, db);
  return {
    filters,
    rows,
    total: { ...total, used: usedOf(total, rows) },
    page,
    page_size: size,
    pharmacy,
    today: indiaToday(),
    options: await optionsOf(db),
  };
}

const sheetValue = (column, cells) => {
  const value = cells[column.key];
  if (column.type === "money") return rupeesFromPaise(value ?? 0);
  if (column.type === "date" && value) return new Date(`${value}T00:00:00Z`);
  return value ?? "";
};

const FORMATS = { money: "#,##0.00", date: "dd/mmm/yyyy" };

function groupRow(ws, columns) {
  ws.spliceRows(1, 0, []);
  let start = 0;
  columns.forEach((column, index) => {
    if (columns[index + 1]?.group === column.group) return;
    ws.getCell(1, start + 1).value = SHEET_GROUPS[column.group];
    if (index > start) ws.mergeCells(1, start + 1, 1, index + 1);
    ws.getCell(1, start + 1).alignment = { horizontal: "center" };
    start = index + 1;
  });
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 2, xSplit: 1 }];
}

export async function exportPatientSheet(input = {}, db = pool) {
  const filters = cleanFilters(input);
  const machines = await getMachines(db);
  const pharmacy = await pharmacyBilledInScribe(db);
  const found = await billPage(db, sheetQuery(filters), BILL_SORT[filters.sort], {
    limit: AUDIT_EXPORT_MAX,
  });
  if (found.totals.bills > AUDIT_EXPORT_MAX) throw tooMany(found.totals.bills, "rows");
  const total = await totalOf(sheetQuery(filters), found.totals, machines, pharmacy, db);
  const shaped = found.rows.map(shapeAuditBill);
  const rows = [];
  for (let at = 0; at < shaped.length; at += EXPORT_BATCH) {
    rows.push(...(await fillRows(shaped.slice(at, at + EXPORT_BATCH), machines, pharmacy, db)));
  }
  const columns = sheetColumns(usedOf(total, rows), { pharmacy });
  const { ws, workbook } = await workbookOf(
    "OPD master sheet",
    columns.map((column) => ({
      header: column.label,
      key: column.key,
      width: column.width ?? 16,
      style: FORMATS[column.type] ? { numFmt: FORMATS[column.type] } : {},
    })),
    rows.map(({ cells }) =>
      Object.fromEntries(columns.map((column) => [column.key, sheetValue(column, cells)])),
    ),
  );
  const totals = Object.fromEntries(
    columns.filter(isSummed).map((column) => [column.key, sheetValue(column, total.cells)]),
  );
  ws.addRow({ ...totals, bill_no: "Grand Total", check: total.cells.check }).font = { bold: true };
  groupRow(ws, columns);
  return {
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    fileName: `opd-master-sheet-${filters.from}-to-${filters.to}.xlsx`,
    count: rows.length,
    filters,
  };
}
