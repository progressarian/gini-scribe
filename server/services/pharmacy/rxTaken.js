import ExcelJS from "exceljs";
import pool from "../../config/db.js";
import { VISIT_STATUSES_COUNTED } from "../analytics/constants.js";
import { NOT_LAB_ONLY } from "../ghmDayWindow.js";
import { DISPENSABLE } from "../giniflow/draftRxMeds.js";
import { doctorNamesByVisit } from "../giniflow/visitPrescriptions.js";
import { today, reportRange } from "./reports.js";
import { doctorLabel } from "../../../shared/labOnly.js";
import {
  RX_COLLECT_DAYS,
  RX_NOT_GIVEN_REASON_LABEL,
  RX_TAKEN_LABEL,
  RX_TAKEN_MAX_DAYS,
  RX_UNTAKEN_EXTRA_LABEL,
  notGivenReasonOf,
} from "../../../shared/pharmacyVocab.js";
import { DATE_STYLE, excelDay } from "../../utils/excelDates.js";

const EXPORT_ROWS = 20000;
const DAILY_CHART_DAYS = 32;
const CHART_ROWS = 10;
const NOT_IN_STOCK_REASONS = ["out_of_stock", "not_available"];
const FINISHED = ["dispensed", "exited", "no_show", "cancelled"];

const COUNTED_BILL = (bill) =>
  `${bill}.status = 'final' AND ${bill}.bill_type = 'invoice' AND ${bill}.sale_type IN ('opd', 'walkin')`;

const FIRST_BILL_SQL = `SELECT MIN(f.bill_date) FROM pharmacy_bills f WHERE ${COUNTED_BILL("f")}`;

const BASE_SQL = `
  WITH written AS (
    SELECT v.patient_id, v.visit_date AS day, (e.meta->>'medicines')::int AS medicines
      FROM giniflow_visits v
      JOIN giniflow_visit_events e ON e.visit_id = v.id
     WHERE v.visit_date BETWEEN $1::date AND $2::date + $4::int
       AND e.meta->>'source' = 'consult_finalize' AND e.meta ? 'consultation_id'
       AND jsonb_typeof(e.meta->'medicines') = 'number'
    UNION ALL
    SELECT v.patient_id, v.visit_date,
           COUNT(DISTINCT UPPER(COALESCE(i.pharmacy_match, i.medicine_name)))::int
      FROM giniflow_visits v
      JOIN giniflow_visit_consults c ON c.visit_id = v.id AND c.status = 'done'
      JOIN giniflow_consult_rx_items i ON i.consult_id = c.id
     WHERE v.visit_date BETWEEN $1::date AND $2::date + $4::int
       AND i.change_type = ANY($5::text[])
     GROUP BY v.patient_id, v.visit_date
    UNION ALL
    SELECT m.patient_id, m.last_prescribed_date, COUNT(*)::int
      FROM medications m
     WHERE m.last_prescribed_date BETWEEN $1::date AND $2::date + $4::int
       AND m.external_doctor IS NULL
     GROUP BY m.patient_id, m.last_prescribed_date
    UNION ALL
    SELECT c.patient_id, c.visit_date::date,
           CASE WHEN jsonb_typeof(c.con_data->'medications_confirmed') = 'array'
                THEN jsonb_array_length(c.con_data->'medications_confirmed') ELSE 0 END
      FROM consultations c
     WHERE c.visit_date BETWEEN $1::date AND $2::date + $4::int
       AND c.patient_id IS NOT NULL AND c.con_data IS NOT NULL
  ),
  rx AS (
    SELECT w.patient_id, w.day, MAX(w.medicines)::int AS medicines,
           LEAST(w.day + $4::int,
                 LEAD(w.day) OVER (PARTITION BY w.patient_id ORDER BY w.day) - 1) AS last_day
      FROM written w
     WHERE w.medicines > 0 AND w.day >= (${FIRST_BILL_SQL})
       AND NOT EXISTS (SELECT 1 FROM giniflow_visits d
                        WHERE d.patient_id = w.patient_id AND d.visit_date = w.day AND d.is_demo)
     GROUP BY w.patient_id, w.day
  ),
  per_medicine AS (
    SELECT r.patient_id, r.day, mc.medication_id,
           BOOL_OR(mc.status IN ('given', 'partial')) AS taken,
           (ARRAY_AGG(COALESCE(mc.reason, 'other') ORDER BY mc.collected_date DESC))[1] AS reason
      FROM rx r
      JOIN medicine_collections mc
        ON mc.patient_id = r.patient_id AND mc.collected_date BETWEEN r.day AND r.last_day
     WHERE r.day <= $2::date
     GROUP BY r.patient_id, r.day, mc.medication_id
  ),
  marks AS (
    SELECT patient_id, day,
           BOOL_OR(taken) AS marked_given,
           MODE() WITHIN GROUP (ORDER BY reason) FILTER (WHERE NOT taken) AS reason
      FROM per_medicine
     GROUP BY patient_id, day
  ),
  sales AS (
    SELECT r.patient_id, r.day, COUNT(*)::int AS bills,
           COUNT(*) FILTER (WHERE b.net_amount > back.amount OR back.amount = 0)::int AS kept_bills,
           SUM(b.net_amount - back.amount) AS amount
      FROM rx r
      JOIN pharmacy_bills b
        ON b.patient_id = r.patient_id AND b.bill_date BETWEEN r.day AND r.last_day
       AND ${COUNTED_BILL("b")}
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(n.net_amount), 0) AS amount FROM pharmacy_bills n
         WHERE n.original_bill_id = b.id AND n.status = 'final' AND n.bill_type = 'credit_note'
      ) back
     WHERE r.day <= $2::date
     GROUP BY r.patient_id, r.day
  ),
  billed_medicines AS (
    SELECT r.patient_id, r.day, COUNT(DISTINCT l.medicine_id)::int AS medicines
      FROM rx r
      JOIN pharmacy_bills b
        ON b.patient_id = r.patient_id AND b.bill_date BETWEEN r.day AND r.last_day
       AND ${COUNTED_BILL("b")}
      JOIN pharmacy_bill_lines l ON l.bill_id = b.id
     WHERE r.day <= $2::date
       AND l.qty_units > (
         SELECT COALESCE(SUM(c.qty_units), 0)
           FROM pharmacy_bill_lines c
           JOIN pharmacy_bills n ON n.id = c.bill_id AND n.status = 'final'
          WHERE c.credited_line_id = l.id)
     GROUP BY r.patient_id, r.day
  ),
  people AS (SELECT DISTINCT patient_id FROM rx WHERE day <= $2::date),
  visit_days AS (
    SELECT c.patient_id, c.visit_date::date AS day
      FROM consultations c JOIN people USING (patient_id)
     WHERE c.visit_date < $2::date
    UNION
    SELECT a.patient_id, a.appointment_date
      FROM appointments a JOIN people USING (patient_id)
     WHERE a.appointment_date < $2::date AND a.status = ANY($6::text[])
       AND ${NOT_LAB_ONLY("a")}
  ),
  earlier AS (
    SELECT r.patient_id, r.day, COUNT(*)::int AS visits
      FROM rx r JOIN visit_days d ON d.patient_id = r.patient_id AND d.day < r.day
     WHERE r.day <= $2::date
     GROUP BY r.patient_id, r.day
  ),
  judged AS (
    SELECT r.patient_id, r.day, r.medicines, v.id AS visit_id,
           COALESCE(bm.medicines, 0) AS medicines_billed,
           COALESCE(m.marked_given, FALSE) AS marked_given, m.reason, COALESCE(s.bills, 0) AS bills, COALESCE(s.amount, 0) AS amount,
           COALESCE(e.visits, 0) + 1 AS visit_no,
           CASE WHEN COALESCE(e.visits, 0) = 0 THEN 'new' ELSE 'existing' END AS patient_type,
           COALESCE(s.bills > 0 AND s.kept_bills = 0, FALSE) AS returned,
           CASE
             WHEN s.kept_bills > 0 THEN 'taken'
             WHEN s.bills > 0 THEN 'not_taken'
             WHEN r.day = $3::date AND NOT COALESCE(v.current_status = ANY($7::text[]), FALSE)
               THEN 'waiting'
             ELSE 'not_taken'
           END AS result
      FROM rx r
      LEFT JOIN marks m USING (patient_id, day)
      LEFT JOIN sales s USING (patient_id, day)
      LEFT JOIN billed_medicines bm USING (patient_id, day)
      LEFT JOIN earlier e USING (patient_id, day)
      LEFT JOIN giniflow_visits v
        ON v.patient_id = r.patient_id AND v.visit_date = r.day AND v.merged_into_visit_id IS NULL
     WHERE r.day <= $2::date
  )`;

const COUNTS_SQL = `COUNT(*)::int AS prescriptions,
  COUNT(*) FILTER (WHERE result = 'taken')::int AS taken,
  COUNT(*) FILTER (WHERE result = 'not_taken')::int AS not_taken,
  COUNT(*) FILTER (WHERE result = 'waiting')::int AS waiting,
  SUM(amount) AS amount`;

const APPOINTMENT_DOCTOR_SQL = (row) => `LEFT JOIN LATERAL (
  SELECT a2.doctor_name FROM appointments a2
   WHERE a2.patient_id = ${row}.patient_id AND a2.appointment_date = ${row}.day
   ORDER BY (LOWER(COALESCE(a2.status, '')) = 'cancelled'), a2.created_at DESC
   LIMIT 1
) a ON TRUE`;

function baseParams(input) {
  const [from, to] = reportRange(input, RX_TAKEN_MAX_DAYS);
  return {
    from,
    to,
    params: [from, to, today(), RX_COLLECT_DAYS, DISPENSABLE, VISIT_STATUSES_COUNTED, FINISHED],
  };
}

const untakenReason = ({ result, returned, marked_given, reason }) => {
  if (result !== "not_taken") return null;
  if (returned) return "returned";
  if (marked_given) return "marked_no_bill";
  return reason ? notGivenReasonOf(reason).reason : "not_recorded";
};

const reasonLabel = (key) => RX_NOT_GIVEN_REASON_LABEL[key] ?? RX_UNTAKEN_EXTRA_LABEL[key] ?? null;

const EMPTY = {
  prescriptions: 0,
  taken: 0,
  not_taken: 0,
  waiting: 0,
  amount: 0,
};

const addUp = (rows) => {
  const sum = rows.reduce(
    (total, row) =>
      Object.fromEntries(Object.keys(EMPTY).map((key) => [key, total[key] + Number(row[key])])),
    EMPTY,
  );
  return { ...sum, amount: sum.amount.toFixed(2) };
};

export async function rxTakenSummary(input = {}, db = pool) {
  const { from, to, params } = baseParams(input);
  const { rows: first } = await db.query(`SELECT (${FIRST_BILL_SQL}) AS day`);
  const { rows } = await db.query(
    `${BASE_SQL}
     SELECT patient_type, result, returned, marked_given,
            CASE WHEN result = 'not_taken' THEN reason END AS reason,
            ${COUNTS_SQL},
            (SELECT COUNT(*)::int FROM people) AS patients
       FROM judged
      GROUP BY 1, 2, 3, 4, 5`,
    params,
  );
  const reasons = new Map();
  for (const row of rows) {
    const key = untakenReason(row);
    if (key) reasons.set(key, (reasons.get(key) ?? 0) + row.prescriptions);
  }
  return {
    from,
    to,
    counted_from: first[0].day,
    patients: rows[0]?.patients ?? 0,
    totals: addUp(rows),
    by_type: ["new", "existing"].map((type) => ({
      patient_type: type,
      ...addUp(rows.filter((row) => row.patient_type === type)),
    })),
    reasons: [...reasons]
      .map(([key, count]) => ({ key, label: reasonLabel(key), count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}

const BUCKET_SQL = {
  day: "j.day",
  week: "GREATEST(date_trunc('week', j.day)::date, $1::date)",
};

const addDays = (day, days) =>
  new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);

const bucketOf = (from, to) =>
  (Date.parse(to) - Date.parse(from)) / 86400000 < DAILY_CHART_DAYS ? "day" : "week";

function bucketStarts(from, to, bucket) {
  const starts = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const monday = new Date(day).getUTCDay() === 1;
    if (bucket === "day" || day === from || monday) starts.push(day);
  }
  return starts;
}

const groupedBy = (rows, key) => {
  const groups = new Map();
  for (const row of rows) groups.set(row[key], [...(groups.get(row[key]) ?? []), row]);
  return groups;
};

function byDoctor(rows) {
  const ranked = [...groupedBy(rows, "doctor_name")]
    .map(([name, group]) => ({ name: doctorLabel(name) ?? "Not recorded", ...addUp(group) }))
    .sort((a, b) => b.prescriptions - a.prescriptions || a.name.localeCompare(b.name));
  if (ranked.length <= CHART_ROWS) return ranked;
  const rest = ranked.slice(CHART_ROWS);
  return [...ranked.slice(0, CHART_ROWS), { name: `${rest.length} other doctors`, ...addUp(rest) }];
}

function missedMedicines(rows) {
  const medicines = [...groupedBy(rows, "medicine")].map(([name, group]) => {
    const unavailable = group
      .filter((row) => NOT_IN_STOCK_REASONS.includes(notGivenReasonOf(row.reason).reason))
      .reduce((sum, row) => sum + row.times, 0);
    const total = group.reduce((sum, row) => sum + row.times, 0);
    return { name, unavailable, other: total - unavailable, total };
  });
  return medicines
    .sort(
      (a, b) => b.unavailable - a.unavailable || b.total - a.total || a.name.localeCompare(b.name),
    )
    .slice(0, CHART_ROWS);
}

export async function rxTakenCharts(input = {}, db = pool) {
  const { from, to, params } = baseParams(input);
  const bucket = bucketOf(from, to);
  const [{ rows }, { rows: missed }] = await Promise.all([
    db.query(
      `${BASE_SQL}
       SELECT ${BUCKET_SQL[bucket]} AS start, COALESCE(pair.names, a.doctor_name) AS doctor_name,
              ${COUNTS_SQL}
         FROM judged j
         LEFT JOIN LATERAL (
           SELECT string_agg(COALESCE(d.short_name, d.name), ' & ' ORDER BY c.side) AS names
             FROM giniflow_visit_consults c JOIN doctors d ON d.id = c.doctor_id
            WHERE c.visit_id = j.visit_id
           HAVING COUNT(*) = 2
         ) pair ON TRUE
         ${APPOINTMENT_DOCTOR_SQL("j")}
        GROUP BY 1, 2`,
      params,
    ),
    db.query(
      `${BASE_SQL}
       SELECT UPPER(COALESCE(m.pharmacy_match, m.name)) AS medicine, x.reason,
              COUNT(*)::int AS times
         FROM per_medicine x JOIN medications m ON m.id = x.medication_id
        WHERE NOT x.taken
        GROUP BY 1, 2`,
      params,
    ),
  ]);
  const buckets = groupedBy(rows, "start");
  const starts = bucketStarts(from, to, bucket);
  return {
    from,
    to,
    bucket,
    trend: starts.map((start, i) => ({
      start,
      end: starts[i + 1] ? addDays(starts[i + 1], -1) : to,
      ...addUp(buckets.get(start) ?? []),
    })),
    doctors: byDoctor(rows),
    medicines: missedMedicines(missed),
  };
}

async function patientRows(input, db) {
  const { from, to, params } = baseParams(input);
  const add = (value) => `$${params.push(value)}`;
  const where = [];
  if (input.result) where.push(`j.result = ${add(input.result)}`);
  if (input.patient_type) where.push(`j.patient_type = ${add(input.patient_type)}`);
  if (input.q) {
    const term = add(`%${input.q.toLowerCase()}%`);
    where.push(
      `(lower(p.name) LIKE ${term} OR lower(COALESCE(p.file_no, '')) LIKE ${term}
        OR COALESCE(p.phone, '') LIKE ${term})`,
    );
  }
  const { rows } = await db.query(
    `${BASE_SQL},
     listed AS (
       SELECT j.*, p.name AS patient_name, p.file_no, p.phone, COUNT(*) OVER ()::int AS total_rows
         FROM judged j JOIN patients p ON p.id = j.patient_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY j.day DESC, lower(p.name), j.patient_id
        LIMIT ${add(input.limit ?? 25)} OFFSET ${add(input.offset ?? 0)}
     )
     SELECT l.*, a.doctor_name
       FROM listed l
       ${APPOINTMENT_DOCTOR_SQL("l")}
      ORDER BY l.day DESC, lower(l.patient_name), l.patient_id`,
    params,
  );
  const doctors = await doctorNamesByVisit(
    db,
    rows.map((row) => row.visit_id),
  );
  return {
    from,
    to,
    total: rows[0]?.total_rows ?? 0,
    rows: rows.map((row) => ({
      patient_id: row.patient_id,
      patient_name: row.patient_name,
      file_no: row.file_no,
      phone: row.phone,
      day: row.day,
      doctor_name: doctors.get(row.visit_id) ?? doctorLabel(row.doctor_name),
      patient_type: row.patient_type,
      visit_no: row.visit_no,
      medicines: row.medicines,
      medicines_billed: row.medicines_billed,
      result: row.result,
      reason: reasonLabel(untakenReason(row)),
      billed: row.bills > 0,
      amount: row.amount,
    })),
  };
}

export const rxTakenPatients = (input = {}, db = pool) => patientRows(input, db);

export async function rxTakenWorkbook(input = {}, db = pool) {
  const { from, to, rows } = await patientRows({ ...input, limit: EXPORT_ROWS, offset: 0 }, db);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Prescriptions taken");
  sheet.columns = [
    { key: "day", header: "Date", width: 14, style: DATE_STYLE },
    { key: "patient_name", header: "Patient", width: 28 },
    { key: "file_no", header: "File no", width: 14 },
    { key: "phone", header: "Mobile", width: 14 },
    { key: "doctor_name", header: "Doctor", width: 26 },
    { key: "patient_type", header: "Patient type", width: 12 },
    { key: "visit_no", header: "Visit number", width: 12 },
    { key: "medicines", header: "Medicines prescribed", width: 14 },
    { key: "medicines_billed", header: "Medicines billed", width: 14 },
    { key: "result", header: "Result", width: 14 },
    { key: "reason", header: "Reason not taken", width: 24 },
    { key: "amount", header: "Bill amount", width: 14, style: { numFmt: "#,##0.00" } },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  for (const row of rows) {
    sheet.addRow({
      ...row,
      day: excelDay(row.day),
      patient_type: row.patient_type === "new" ? "New" : "Existing",
      result: RX_TAKEN_LABEL[row.result],
      amount: row.billed ? Number(row.amount) : null,
    });
  }
  return {
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    filename: `Pharmacy_prescriptions_taken_${from}_to_${to}.xlsx`,
  };
}
