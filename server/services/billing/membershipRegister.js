import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import {
  MEMBERSHIP_APPOINTMENT_FILTERS,
  MEMBERSHIP_ATTENDED_APPOINTMENT_STATUSES,
  MEMBERSHIP_CARD_STATUSES,
  MEMBERSHIP_CLOSED_APPOINTMENT_STATUSES,
  MEMBERSHIP_PAGE_SIZE,
  MEMBERSHIP_PAGE_SIZE_MAX,
  MEMBERSHIP_SORTS,
} from "../../../shared/billingVocab.js";
import { indiaToday } from "./categoryResolver.js";
import { wholeNumber } from "./common.js";
import { httpError } from "./transaction.js";

const SEARCH_MAX = 60;

const SORT_SQL = {
  next_appointment: "r.next_appointment_on ASC NULLS LAST, r.holder_name ASC, r.id",
  newest: "r.created_at DESC, r.id",
  fewest_left: "r.consult_left ASC, r.holder_name ASC, r.id",
  name: "r.holder_name ASC, r.id",
};

const oneOf = (value, choices, label) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "";
  if (!choices.some((choice) => choice.key === text))
    throw httpError(400, `Choose a valid ${label}`);
  return text;
};

function cleanFilters(input = {}) {
  const q = typeof input.q === "string" ? input.q.trim().slice(0, SEARCH_MAX) : "";
  return {
    q,
    status: oneOf(input.status, MEMBERSHIP_CARD_STATUSES, "card status"),
    appointments: oneOf(input.appointments, MEMBERSHIP_APPOINTMENT_FILTERS, "appointment filter"),
    sort: oneOf(input.sort, MEMBERSHIP_SORTS, "sort") || MEMBERSHIP_SORTS[0].key,
  };
}

function cleanPaging(input = {}) {
  const page = wholeNumber(input.page, "Page", { min: 1 }) ?? 1;
  const size =
    wholeNumber(input.page_size, "Page size", { min: 1, max: MEMBERSHIP_PAGE_SIZE_MAX }) ??
    MEMBERSHIP_PAGE_SIZE;
  return { page, size };
}

const REGISTER_SQL = `
  WITH pending AS (
    SELECT a.patient_id,
           count(*)::int AS pending_count,
           min(a.appointment_date) AS next_appointment_on,
           jsonb_agg(jsonb_build_object(
             'id', a.id,
             'date', a.appointment_date::text,
             'time', a.time_slot,
             'doctor', a.doctor_name,
             'status', a.status,
             'visit_type', a.visit_type,
             'mode', a.appointment_type
           ) ORDER BY a.appointment_date, a.time_slot NULLS LAST, a.id) AS appointments
      FROM appointments a
     WHERE a.patient_id IN (SELECT holder_patient_id FROM membership_cards)
       AND a.appointment_date >= $1::date
       AND a.status <> ALL($2::text[])
     GROUP BY a.patient_id
  ),
  attended AS (
    SELECT a.patient_id, max(a.appointment_date) AS last_visit_on
      FROM appointments a
     WHERE a.patient_id IN (SELECT holder_patient_id FROM membership_cards)
       AND a.status = ANY($3::text[])
       AND a.appointment_date <= $1::date
     GROUP BY a.patient_id
  ),
  r AS (
    SELECT c.id, c.card_no, c.status, c.source, c.started_on::text AS started_on, c.created_at,
           c.price, c.consult_total, c.consult_left, c.dietitian_total, c.dietitian_left,
           p.id AS plan_id, p.code AS plan_code, p.name AS plan_name,
           h.id AS holder_id, h.name AS holder_name, h.file_no AS holder_file_no,
           h.phone AS holder_phone,
           sb.bill_no AS sold_bill_no,
           COALESCE(pe.pending_count, 0) AS pending_count,
           pe.next_appointment_on::text AS next_appointment_on,
           COALESCE(pe.appointments, '[]'::jsonb) AS appointments,
           at.last_visit_on::text AS last_visit_on
      FROM membership_cards c
      JOIN membership_plans p ON p.id = c.plan_id
      JOIN patients h ON h.id = c.holder_patient_id
      LEFT JOIN bills sb ON sb.id = c.sold_bill_id
      LEFT JOIN pending pe ON pe.patient_id = c.holder_patient_id
      LEFT JOIN attended at ON at.patient_id = c.holder_patient_id
  )`;

function whereOf(filters) {
  const params = [];
  const bind = (value) => {
    params.push(value);
    return `$${params.length + 3}`;
  };
  const parts = [filters.status ? `r.status = ${bind(filters.status)}` : `r.status <> 'cancelled'`];
  if (filters.appointments === "pending") parts.push("r.pending_count > 0");
  if (filters.appointments === "none") parts.push("r.pending_count = 0");
  if (filters.q) {
    const text = bind(filters.q);
    const digits = filters.q.replace(/\D/g, "");
    const phone =
      digits.length >= 6
        ? ` OR regexp_replace(COALESCE(r.holder_phone, ''), '\\D', '', 'g') LIKE '%' || ${bind(digits)}`
        : "";
    parts.push(
      `(r.holder_name ILIKE '%' || ${text} || '%' OR lower(r.holder_file_no) = lower(${text})
        OR lower(r.card_no) LIKE '%' || lower(${text})${phone})`,
    );
  }
  return { sql: parts.join(" AND "), params };
}

const maskPhone = (phone) => {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? `••••••${digits.slice(-4)}` : null;
};

const shapeRow = (row) => ({
  id: row.id,
  card_no: row.card_no,
  status: row.status,
  source: row.source,
  started_on: row.started_on ?? row.created_at,
  plan: { id: row.plan_id, code: row.plan_code, name: row.plan_name },
  holder: {
    id: row.holder_id,
    name: row.holder_name,
    file_no: row.holder_file_no,
    phone: maskPhone(row.holder_phone),
  },
  price: paise(row.price),
  sold_bill_no: row.sold_bill_no,
  consult_total: row.consult_total,
  consult_left: row.consult_left,
  dietitian_total: row.dietitian_total,
  dietitian_left: row.dietitian_left,
  pending_count: row.pending_count,
  next_appointment_on: row.next_appointment_on,
  appointments: row.appointments,
  last_visit_on: row.last_visit_on,
});

export async function membershipRegister(input = {}, db = pool) {
  const filters = cleanFilters(input);
  const { page, size } = cleanPaging(input);
  const today = indiaToday();
  const base = [
    today,
    MEMBERSHIP_CLOSED_APPOINTMENT_STATUSES,
    MEMBERSHIP_ATTENDED_APPOINTMENT_STATUSES,
  ];
  const where = whereOf(filters);
  const { rows: totalRows } = await db.query(
    `${REGISTER_SQL}
     SELECT count(*)::int AS cards,
            count(*) FILTER (WHERE r.pending_count > 0)::int AS with_pending,
            COALESCE(sum(r.pending_count), 0)::int AS pending_appointments
       FROM r WHERE ${where.sql}`,
    [...base, ...where.params],
  );
  const totals = totalRows[0];
  const pages = Math.max(1, Math.ceil(totals.cards / size));
  const { rows } = await db.query(
    `${REGISTER_SQL}
     SELECT * FROM r WHERE ${where.sql}
      ORDER BY ${SORT_SQL[filters.sort]}
      LIMIT ${size} OFFSET ${(Math.min(page, pages) - 1) * size}`,
    [...base, ...where.params],
  );
  return {
    filters,
    rows: rows.map(shapeRow),
    totals,
    page: Math.min(page, pages),
    page_size: size,
    pages,
    today,
  };
}
