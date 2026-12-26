import pool from "../config/db.js";
import { patientAgeSql } from "./patientAgeSql.js";
import { DEFAULT_PATIENT_SORT, NO_SCHEME } from "../../shared/patientListFilters.js";
import { patientSearchCondition } from "./patientSearch.js";
import { consultationStaffSql, resolveStaffFilter } from "./staffFilter.js";

const AGE_SQL = `COALESCE(
  CASE WHEN p.dob IS NOT NULL THEN date_part('year', age(p.dob))::int END, p.age)`;
const REGISTERED_SQL = `(p.created_at AT TIME ZONE 'Asia/Kolkata')::date`;
const FILE_NUMBER_SQL = `substring(p.file_no from '[0-9]+')::numeric`;
const NAME_SQL = `regexp_replace(lower(btrim(p.name)),
  '^(mr|mrs|ms|miss|master|baby|dr|smt)(\\.\\s*|\\s+)', '')`;
const VISIT_COUNT_SQL = `(SELECT COUNT(*) FROM consultations c WHERE c.patient_id = p.id)`;

const SORT_SQL = {
  last_visit_desc: "last_visit DESC NULLS LAST, p.id DESC",
  last_visit_asc: "last_visit ASC NULLS LAST, p.id",
  name_asc: `${NAME_SQL}, p.id`,
  name_desc: `${NAME_SQL} DESC, p.id DESC`,
  age_asc: "current_age ASC NULLS LAST, p.id",
  age_desc: "current_age DESC NULLS LAST, p.id DESC",
  visits_desc: "visit_count DESC, p.id DESC",
  visits_asc: "visit_count ASC, p.id",
  registered_desc: `${REGISTERED_SQL} DESC NULLS LAST, ${FILE_NUMBER_SQL} DESC NULLS LAST, p.id DESC`,
  registered_asc: `${REGISTERED_SQL} ASC NULLS LAST, ${FILE_NUMBER_SQL} ASC NULLS LAST, p.id`,
};

const PERIOD_SQL = {
  today: "c.visit_date::date = CURRENT_DATE",
  week: "c.visit_date >= CURRENT_DATE - INTERVAL '7 days'",
  month: "c.visit_date >= CURRENT_DATE - INTERVAL '30 days'",
};

const VISIT_COUNT_FILTER_SQL = {
  none: "= 0",
  one: "= 1",
  few: "BETWEEN 2 AND 5",
  many: ">= 6",
};

const LIST_SQL = `SELECT p.*,
  ${patientAgeSql()} AS age,
  ${AGE_SQL} AS current_age,
  ${VISIT_COUNT_SQL} AS visit_count,
  (SELECT MAX(visit_date) FROM consultations c WHERE c.patient_id = p.id) AS last_visit,
  (SELECT string_agg(DISTINCT d.label, ', ' ORDER BY d.label) FROM diagnoses d
    WHERE d.patient_id = p.id AND d.is_active = true) AS diagnosis_labels,
  (SELECT con_name FROM consultations c WHERE c.patient_id = p.id
    ORDER BY visit_date DESC LIMIT 1) AS last_doctor
  FROM patients p`;

const doctorNameSql = (param) => `(c.con_name ILIKE ${param} OR c.mo_name ILIKE ${param}
  OR c.con_name IN (SELECT short_name FROM doctors WHERE name ILIKE ${param})
  OR c.mo_name IN (SELECT short_name FROM doctors WHERE name ILIKE ${param}))`;

function visitConditions(filters, staff, bind) {
  const conditions = [];
  if (staff) conditions.push(consultationStaffSql(staff, "c", bind(staff.id), bind(staff.names)));
  else if (filters.doctor) conditions.push(doctorNameSql(bind(`%${filters.doctor}%`)));
  if (PERIOD_SQL[filters.period]) conditions.push(PERIOD_SQL[filters.period]);
  if (filters.visited_from) {
    conditions.push(`c.visit_date::date >= ${bind(filters.visited_from)}::date`);
  }
  if (filters.visited_to) {
    conditions.push(`c.visit_date::date <= ${bind(filters.visited_to)}::date`);
  }
  return conditions;
}

function patientConditions(filters, bind) {
  const conditions = [];
  if (filters.sex) conditions.push(`p.sex = ${bind(filters.sex)}`);
  if (filters.age_min !== undefined) conditions.push(`${AGE_SQL} >= ${bind(filters.age_min)}::int`);
  if (filters.age_max !== undefined) conditions.push(`${AGE_SQL} <= ${bind(filters.age_max)}::int`);
  if (filters.scheme === NO_SCHEME) conditions.push("p.scheme_code IS NULL");
  else if (filters.scheme) conditions.push(`p.scheme_code = ${bind(filters.scheme)}`);
  if (filters.diagnosis) {
    conditions.push(`EXISTS (SELECT 1 FROM diagnoses d
      WHERE d.patient_id = p.id AND d.is_active = true
        AND strpos(lower(d.label), lower(${bind(filters.diagnosis)})) > 0)`);
  }
  if (filters.visits) {
    conditions.push(`${VISIT_COUNT_SQL} ${VISIT_COUNT_FILTER_SQL[filters.visits]}`);
  }
  if (filters.not_seen) {
    conditions.push(`(SELECT MAX(visit_date)::date FROM consultations c WHERE c.patient_id = p.id)
      < CURRENT_DATE - make_interval(months => ${bind(filters.not_seen)}::int)`);
  }
  if (filters.registered_from) {
    conditions.push(`${REGISTERED_SQL} >= ${bind(filters.registered_from)}::date`);
  }
  if (filters.registered_to) {
    conditions.push(`${REGISTERED_SQL} <= ${bind(filters.registered_to)}::date`);
  }
  if (filters.blocked) conditions.push(`p.is_blocked = ${bind(filters.blocked === "yes")}`);
  return conditions;
}

export async function listPatients(filters, { page, limit }, db = pool) {
  const [search, staff] = await Promise.all([
    patientSearchCondition(filters.q),
    resolveStaffFilter(filters.doctor_id, db),
  ]);
  const params = [...(search?.params ?? [])];
  const bind = (value) => `$${params.push(value)}`;

  const conditions = search ? [search.sql] : [];
  const visit = visitConditions(filters, staff, bind);
  if (visit.length) {
    conditions.push(
      `EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id = p.id AND ${visit.join(" AND ")})`,
    );
  }
  conditions.push(...patientConditions(filters, bind));

  const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
  const orderBy = SORT_SQL[filters.sort] ?? SORT_SQL[DEFAULT_PATIENT_SORT];
  const countParams = [...params];
  const [count, list] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS total FROM patients p${where}`, countParams),
    db.query(
      `${LIST_SQL}${where} ORDER BY ${orderBy}
       LIMIT ${bind(limit)} OFFSET ${bind((page - 1) * limit)}`,
      params,
    ),
  ]);
  const { total } = count.rows[0];
  return { data: list.rows, page, limit, total, totalPages: Math.ceil(total / limit) };
}
