import pool from "../../config/db.js";
import { isLabOnlyDoctor } from "../../../shared/labOnly.js";
import { billingVisitType } from "../../../shared/billingVisitType.js";
import { CONSULTATION_VISIT_TYPES, ITEM_KINDS } from "./importColumns.js";
import { looksLikeSameTest, normalizeTestName } from "./testNames.js";
import { checkItemPrices } from "./paymentRules.js";
import { writeAudit } from "./audit.js";
import { refuseRemoved } from "./removedDoctors.js";
import { createGroup, createSubgroup } from "./serviceGroups.js";
import { orderedNamesNotPriced } from "./serviceItemAliases.js";
import { TEST_MATCHES_SQL } from "./testMatch.js";
import { itemRates } from "./priceLine.js";
import { FLAT } from "../giniflow/labCatalog.js";
import { windowDeadline } from "../../../shared/followUp.js";
import {
  CONSULTATION_DEFAULT_GROUP,
  CONSULTATION_DEFAULT_SUBGROUP,
  CONSULTATION_ITEM_VISIT_TYPES,
  FOLLOW_UP_WINDOW_MAX_DAYS,
  FOLLOW_UP_WITHIN_DAYS,
  RECENT_FOLLOW_UP,
} from "../../../shared/billingVocab.js";
import { httpError, inTransaction } from "./transaction.js";
import {
  assertCodeFree,
  auditFields,
  cleanActive,
  cleanCode,
  cleanFlag,
  cleanMoney,
  cleanName,
  deleteUnused,
  duplicateCodeError,
  hasField,
  INT_MAX,
  lockRow,
  readNumber,
} from "./common.js";

export const HEALTHRAY_REVIEW_SUBGROUP = "HR-REVIEW";

export const takesPatientPrice = (item) =>
  !item.no_charge && (item.price_per_patient || Number(item.base_price) === 0);

const COLUMNS = [
  "id",
  "code",
  "name",
  "subgroup_id",
  "base_price",
  "unit",
  "allow_quantity",
  "max_quantity",
  "tax_code_id",
  "price_includes_tax",
  "kind",
  "doctor_id",
  "visit_type",
  "follow_up_within_days",
  "test_catalog_id",
  "price_per_patient",
  "is_outsourced",
  "no_charge",
  "is_active",
  "created_at",
  "updated_at",
];

const SPEC = { table: "service_items", noun: "item", columns: COLUMNS.join(", ") };
const EDITABLE = COLUMNS.filter(
  (c) => !["id", "is_active", "created_at", "updated_at"].includes(c),
);

const shape = (row) => (row ? { ...row, base_price: Number(row.base_price) } : row);

function cleanId(value, label) {
  if (value === undefined || value === null || value === "") return null;
  const id = readNumber(value, `Choose a valid ${label}`);
  if (!Number.isInteger(id) || id <= 0 || id > INT_MAX) {
    throw httpError(400, `Choose a valid ${label}`);
  }
  return id;
}

function cleanUuid(value) {
  if (value === undefined || value === null || value === "") return null;
  const text = typeof value === "string" ? value.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) {
    throw httpError(400, "Choose a valid test from the test catalogue");
  }
  return text.toLowerCase();
}

function cleanUnit(value) {
  if (value === undefined || value === null) return "each";
  const unit = typeof value === "string" ? value.trim() : "";
  if (!unit) throw httpError(400, "Unit can't be blank");
  return unit;
}

function cleanMaxQuantity(value) {
  const max = readNumber(value, "Max quantity must be a whole number");
  if (max === undefined) return null;
  if (!Number.isInteger(max) || max < 1 || max > INT_MAX) {
    throw httpError(400, "Max quantity must be a whole number, 1 or more");
  }
  return max;
}

function cleanVisitType(value) {
  if (value === undefined || value === null || value === "") return null;
  if (value === RECENT_FOLLOW_UP) return "Follow Up";
  if (!CONSULTATION_ITEM_VISIT_TYPES.includes(value)) {
    throw httpError(400, `Visit type must be one of: ${CONSULTATION_ITEM_VISIT_TYPES.join(", ")}`);
  }
  return value;
}

function cleanWindowDays(value) {
  if (value === undefined || value === null || value === "") return null;
  const days = readNumber(value, "Enter the number of days as a whole number");
  if (!Number.isInteger(days) || days < 1 || days > FOLLOW_UP_WINDOW_MAX_DAYS) {
    throw httpError(400, `Enter a number of days from 1 to ${FOLLOW_UP_WINDOW_MAX_DAYS}`);
  }
  return days;
}

function cleanKind(value) {
  if (!ITEM_KINDS.includes(value)) {
    throw httpError(400, `Kind must be one of: ${ITEM_KINDS.join(", ")}`);
  }
  return value;
}

const CLEANERS = {
  code: cleanCode,
  name: cleanName,
  subgroup_id: (v) => cleanId(v, "subgroup"),
  base_price: (v) => cleanMoney(v, "Base price"),
  unit: cleanUnit,
  allow_quantity: (v) => cleanFlag(v, "Allow quantity"),
  max_quantity: cleanMaxQuantity,
  tax_code_id: (v) => cleanId(v, "tax code"),
  price_includes_tax: (v) => cleanFlag(v, "Price includes tax"),
  kind: cleanKind,
  doctor_id: (v) => cleanId(v, "doctor"),
  visit_type: cleanVisitType,
  follow_up_within_days: cleanWindowDays,
  test_catalog_id: cleanUuid,
  price_per_patient: (v) => cleanFlag(v, "Price decided per patient"),
  is_outsourced: (v) => cleanFlag(v, "Outsourced"),
  no_charge: (v) => cleanFlag(v, "No charge"),
};

const CREATE_DEFAULTS = {
  unit: "each",
  allow_quantity: false,
  max_quantity: null,
  tax_code_id: null,
  price_includes_tax: false,
  doctor_id: null,
  visit_type: null,
  follow_up_within_days: null,
  test_catalog_id: null,
  price_per_patient: false,
  is_outsourced: false,
  no_charge: false,
};

function cleanInput(input, { partial }) {
  const out = {};
  for (const key of EDITABLE) {
    if (hasField(input, key)) out[key] = CLEANERS[key](input[key]);
    else if (!partial && key in CREATE_DEFAULTS) out[key] = CREATE_DEFAULTS[key];
    else if (!partial) out[key] = CLEANERS[key](undefined);
  }
  if (input?.visit_type === RECENT_FOLLOW_UP && out.follow_up_within_days == null) {
    out.follow_up_within_days = FOLLOW_UP_WITHIN_DAYS;
  }
  return out;
}

function checkShape(item) {
  if (!item.subgroup_id) throw httpError(400, "Choose a subgroup");
  if (item.price_includes_tax && !item.tax_code_id) {
    throw httpError(400, "Price includes tax only applies when the item has a tax code");
  }
  if (!item.allow_quantity && item.max_quantity !== null) {
    throw httpError(400, "A maximum quantity only applies when quantity is allowed");
  }
  if (item.kind === "consultation") {
    if (!item.visit_type) {
      throw httpError(
        400,
        `A consultation item needs a visit type (${CONSULTATION_ITEM_VISIT_TYPES.join(" or ")})`,
      );
    }
  } else if (item.doctor_id !== null || item.visit_type !== null) {
    throw httpError(400, "Only consultation items have a doctor and a visit type");
  }
  if (
    item.follow_up_within_days != null &&
    !(item.kind === "consultation" && ["Follow Up", RECENT_FOLLOW_UP].includes(item.visit_type))
  ) {
    throw httpError(
      400,
      "Only a Follow Up consultation can have a follow-up window; clear the days or set the visit type to Follow Up",
    );
  }
  if (item.kind === "test" && !item.test_catalog_id) {
    throw httpError(400, "A test item must be linked to a test in the test catalogue");
  }
  if (item.kind !== "test" && item.test_catalog_id) {
    throw httpError(400, "Only test items are linked to the test catalogue");
  }
  if (item.is_outsourced && item.kind !== "test") {
    throw httpError(400, "Only tests can be marked as outsourced");
  }
  if (item.no_charge && Number(item.base_price) !== 0) {
    throw httpError(400, "A no-charge item must have a base price of ₹0");
  }
  if (item.no_charge && item.price_per_patient) {
    throw httpError(400, "A no-charge item can't also be priced per patient");
  }
  if (item.price_per_patient && ["test", "consultation"].includes(item.kind)) {
    throw httpError(
      400,
      "Tests and consultations have a fixed price; only other services can be priced per patient",
    );
  }
}

async function checkSubgroup(client, subgroupId) {
  const { rows } = await client.query(
    `SELECT id, name, is_active FROM service_subgroups WHERE id = $1 FOR SHARE`,
    [subgroupId],
  );
  if (!rows.length) throw httpError(404, "That subgroup no longer exists");
  if (!rows[0].is_active)
    throw httpError(409, `${rows[0].name} is deactivated; reactivate it first`);
  return rows[0];
}

async function consultationSubgroup(client, ctx) {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('billing.consultation_subgroup'))`);
  const busiest = await client.query(
    `SELECT s.id FROM service_subgroups s
       JOIN service_items i ON i.subgroup_id = s.id AND i.kind = 'consultation' AND i.is_active
      WHERE s.is_active
      GROUP BY s.id
      ORDER BY count(*) DESC, s.id
      LIMIT 1`,
  );
  if (busiest.rows.length) return busiest.rows[0].id;
  const named = await client.query(
    `SELECT id, name, is_active FROM service_subgroups WHERE lower(code) = lower($1)`,
    [CONSULTATION_DEFAULT_SUBGROUP.code],
  );
  if (named.rows.length) {
    if (!named.rows[0].is_active) {
      throw httpError(409, `${named.rows[0].name} is deactivated; reactivate it first`);
    }
    return named.rows[0].id;
  }
  const group = await client.query(`SELECT id FROM service_groups WHERE lower(code) = lower($1)`, [
    CONSULTATION_DEFAULT_GROUP.code,
  ]);
  const groupId =
    group.rows[0]?.id ?? (await createGroup(CONSULTATION_DEFAULT_GROUP, ctx, client)).id;
  const subgroup = await createSubgroup(
    { ...CONSULTATION_DEFAULT_SUBGROUP, group_id: groupId },
    ctx,
    client,
  );
  return subgroup.id;
}

async function checkTaxCode(client, taxCodeId) {
  if (!taxCodeId) return;
  const { rows } = await client.query(
    `SELECT code, is_active FROM tax_codes WHERE id = $1 FOR SHARE`,
    [taxCodeId],
  );
  if (!rows.length) throw httpError(404, "That tax code no longer exists");
  if (!rows[0].is_active) throw httpError(409, `Tax code ${rows[0].code} is deactivated`);
}

async function checkDoctor(client, doctorId) {
  if (!doctorId) return;
  const { rows } = await client.query(
    `SELECT id, name, is_active FROM doctors WHERE id = $1 FOR SHARE`,
    [doctorId],
  );
  if (!rows.length) throw httpError(404, "That doctor no longer exists");
  if (rows[0].is_active === false) {
    throw refuseRemoved(rows[0], "no consultation item can be made or brought back for them");
  }
  if (isLabOnlyDoctor(rows[0].name)) {
    throw httpError(
      409,
      `${rows[0].name} is the lab-only provider; samples-only visits have no consultation fee`,
    );
  }
}

async function checkTest(client, testCatalogId, exceptId) {
  if (!testCatalogId) return;
  const test = await client.query(
    `SELECT test_name, is_active FROM giniflow_test_catalog WHERE id = $1`,
    [testCatalogId],
  );
  if (!test.rows.length) throw httpError(404, "That test is not in the test catalogue");
  if (!test.rows[0].is_active) {
    throw httpError(409, `${test.rows[0].test_name} is retired in the test catalogue`);
  }
  const taken = await client.query(
    `SELECT code, name FROM service_items WHERE test_catalog_id = $1 AND id IS DISTINCT FROM $2`,
    [testCatalogId, exceptId],
  );
  if (taken.rows.length) {
    throw httpError(
      409,
      `${test.rows[0].test_name} already has an item: ${taken.rows[0].name} (${taken.rows[0].code})`,
    );
  }
}

async function checkConsultationFree(client, item, exceptId) {
  if (item.kind !== "consultation" || !item.is_active) return;
  const days = item.follow_up_within_days ?? null;
  const { rows } = await client.query(
    `SELECT i.code, i.name FROM service_items i
      WHERE i.kind = 'consultation' AND i.is_active
        AND i.doctor_id IS NOT DISTINCT FROM $1
        AND i.follow_up_within_days IS NOT DISTINCT FROM $3::smallint
        AND ($3::smallint IS NOT NULL OR i.visit_type = $2)
        AND i.id IS DISTINCT FROM $4`,
    [item.doctor_id, item.visit_type, days, exceptId],
  );
  if (!rows.length) return;
  const whose = item.doctor_id ? "this doctor" : "the hospital default";
  const what = days ? `${days}-day follow-up fee` : `active ${item.visit_type} consultation item`;
  throw httpError(
    409,
    `There is already ${days ? "a" : "an"} ${what} for ${whose}: ${rows[0].name} (${rows[0].code})`,
  );
}

async function checkNameFree(client, name, subgroupId, exceptId) {
  const { rows } = await client.query(
    `SELECT i.name, s.name AS subgroup FROM service_items i
       JOIN service_subgroups s ON s.id = i.subgroup_id
      WHERE lower(i.name) = lower($1) AND i.subgroup_id = $2 AND i.id IS DISTINCT FROM $3`,
    [name, subgroupId, exceptId],
  );
  if (rows.length) {
    throw httpError(409, `An item called "${rows[0].name}" already exists in ${rows[0].subgroup}`);
  }
}

function uniqueViolation(error) {
  if (error?.code !== "23505") return error;
  if (error.constraint === "service_items_consultation_key") {
    return httpError(
      409,
      "There is already an active consultation item for that doctor, visit type and follow-up window",
    );
  }
  if (error.constraint === "service_items_test_catalog_key") {
    return httpError(409, "That test already has an item");
  }
  return duplicateCodeError(SPEC.noun, error);
}

async function validate(client, item, { id = null, before = null } = {}) {
  checkShape(item);
  const changed = (key) => !before || before[key] !== item[key];
  if (changed("subgroup_id")) await checkSubgroup(client, item.subgroup_id);
  if (changed("tax_code_id")) await checkTaxCode(client, item.tax_code_id);
  if (changed("doctor_id")) await checkDoctor(client, item.doctor_id);
  if (changed("test_catalog_id")) await checkTest(client, item.test_catalog_id, id);
  if (changed("code")) await assertCodeFree(client, SPEC, item.code, id);
  if (["kind", "doctor_id", "visit_type", "follow_up_within_days", "is_active"].some(changed)) {
    await checkConsultationFree(client, item, id);
  }
  if (changed("name") || changed("subgroup_id")) {
    await checkNameFree(client, item.name, item.subgroup_id, id);
  }
}

async function recordPrice(client, itemId, oldPrice, newPrice, reason, ctx) {
  await client.query(
    `INSERT INTO service_item_price_history (service_item_id, old_price, new_price, reason, changed_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [itemId, oldPrice, newPrice, reason, ctx?.actorId ?? null],
  );
}

function cleanReason(value) {
  const reason = typeof value === "string" ? value.trim() : "";
  if (!reason) throw httpError(400, "Give a reason for the price change");
  return reason;
}

export const DESK_SEARCH_LIMIT = 30;
const DESK_SEARCH_TERMS = 8;

export async function followUpAnchor({ patientId, visitDate }, doctorId, db = pool) {
  if (!patientId || !visitDate || !doctorId) return null;
  const { rows } = await db.query(
    `SELECT max(a.appointment_date)::text AS anchor
       FROM appointments a
      WHERE a.patient_id = $1
        AND a.status = 'completed'
        AND a.appointment_date < $2::date
        AND (a.doctor_id = $3
             OR lower(btrim(a.doctor_name)) =
                (SELECT lower(btrim(d.name)) FROM doctors d WHERE d.id = $3))
        AND NOT EXISTS (
          SELECT 1 FROM bills b
            JOIN bill_lines l ON l.bill_id = b.id AND l.is_live
            JOIN service_items i ON i.id = l.service_item_id
           WHERE b.appointment_id = a.id AND b.bill_type = 'invoice'
             AND b.status <> 'cancelled' AND i.follow_up_within_days IS NOT NULL)`,
    [patientId, visitDate, doctorId],
  );
  return rows[0].anchor;
}

async function holidaysFrom(anchor, db) {
  const { rows } = await db.query(
    `SELECT holiday_date::text AS day FROM clinic_holidays
      WHERE holiday_date BETWEEN $1::date AND $1::date + $2::int`,
    [anchor, FOLLOW_UP_WINDOW_MAX_DAYS + 30],
  );
  return new Set(rows.map((r) => r.day));
}

export async function windowCovers(item, { patientId, visitDate, doctorId }, db = pool) {
  if (item?.follow_up_within_days == null) return false;
  const anchor = await followUpAnchor({ patientId, visitDate }, doctorId, db);
  if (!anchor) return false;
  const holidays = await holidaysFrom(anchor, db);
  return windowDeadline(anchor, item.follow_up_within_days, holidays) >= String(visitDate);
}

export async function followUpWindowItem({ patientId, visitDate, doctorId }, db = pool) {
  if (!patientId || !visitDate || !doctorId) return null;
  const { rows: windows } = await db.query(
    `SELECT id, name, doctor_id, visit_type, follow_up_within_days FROM service_items
      WHERE kind = 'consultation' AND is_active AND follow_up_within_days IS NOT NULL
        AND (doctor_id = $1 OR doctor_id IS NULL)
      ORDER BY follow_up_within_days, doctor_id IS NULL, id`,
    [doctorId],
  );
  if (!windows.length) return null;
  const anchor = await followUpAnchor({ patientId, visitDate }, doctorId, db);
  if (!anchor) return null;
  const holidays = await holidaysFrom(anchor, db);
  return (
    windows.find(
      (w) => windowDeadline(anchor, w.follow_up_within_days, holidays) >= String(visitDate),
    ) ?? null
  );
}

export async function visitConsultationType(visitId, db = pool) {
  if (!visitId) return null;
  const { rows } = await db.query(
    `SELECT a.visit_type FROM giniflow_visits v
       JOIN appointments a ON a.id = v.appointment_id
      WHERE v.id = $1`,
    [visitId],
  );
  return rows.length ? billingVisitType(rows[0].visit_type) : null;
}

async function visitWindowItemId(visitId, db) {
  if (!visitId) return null;
  const { rows } = await db.query(
    `SELECT v.patient_id, v.visit_date::text AS visit_date,
            COALESCE(a.doctor_id, v.assigned_doctor_id) AS doctor_id
       FROM giniflow_visits v LEFT JOIN appointments a ON a.id = v.appointment_id
      WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) return null;
  const window = await followUpWindowItem(
    { patientId: rows[0].patient_id, visitDate: rows[0].visit_date, doctorId: rows[0].doctor_id },
    db,
  );
  return window?.id ?? null;
}

export async function searchDeskItems(filters = {}, db = pool) {
  const q = typeof filters.q === "string" ? filters.q.trim() : "";
  const asked = cleanId(filters.limit, "limit") ?? DESK_SEARCH_LIMIT;
  const limit = Math.min(asked, DESK_SEARCH_LIMIT);
  const consultationType = await visitConsultationType(filters.visitId, db);
  const windowId = consultationType ? await visitWindowItemId(filters.visitId, db) : null;
  const params = [limit + 1, consultationType, windowId];
  const terms = q
    .split(",")
    .map((term) => term.split(/\s+/).filter(Boolean).slice(0, 6))
    .filter((words) => words.length)
    .slice(0, DESK_SEARCH_TERMS);
  const termSql = terms.map(
    (words) =>
      `(${words
        .map((word) => {
          params.push(`%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
          return `(i.name ILIKE $${params.length} OR i.code ILIKE $${params.length})`;
        })
        .join(" AND ")})`,
  );
  const wordStartSql = terms.map(
    (words) =>
      `(${words
        .map((word) => {
          params.push(`\\m${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
          return `(i.name ~* $${params.length} OR i.code ~* $${params.length})`;
        })
        .join(" AND ")})`,
  );
  const match = termSql.length ? `AND (${termSql.join(" OR ")})` : "";
  const wordStart = wordStartSql.length ? wordStartSql.join(" OR ") : "TRUE";
  const termRank =
    termSql.length > 1
      ? `CASE ${termSql.map((sql, index) => `WHEN ${sql} THEN ${index}`).join(" ")} END`
      : "0";
  const { rows } = await db.query(
    `WITH found AS (
       SELECT i.id, i.code, i.name, i.kind, i.unit, i.allow_quantity, i.max_quantity,
              i.doctor_id, i.visit_type, i.follow_up_within_days, i.price_per_patient, i.is_outsourced, i.no_charge,
              s.name AS subgroup_name, g.name AS group_name,
              ($2::text IS NULL OR i.kind <> 'consultation'
               OR (i.follow_up_within_days IS NULL AND i.visit_type = $2::text)
               OR i.id = $3::int) AS shown,
              ${termRank} AS term_rank,
              (${wordStart}) AS word_start
         FROM service_items i
         JOIN service_subgroups s ON s.id = i.subgroup_id
         JOIN service_groups g ON g.id = s.group_id
        WHERE i.is_active AND s.is_active AND g.is_active ${match}),
     used AS (
       SELECT l.service_item_id, COUNT(*)::int AS uses
         FROM bill_lines l
         JOIN bills b ON b.id = l.bill_id
        WHERE l.service_item_id IN (SELECT id FROM found)
          AND l.created_at > NOW() - INTERVAL '90 days'
          AND b.status <> 'cancelled'
        GROUP BY l.service_item_id)
     SELECT found.*, COALESCE(used.uses, 0) AS uses
       FROM found LEFT JOIN used ON used.service_item_id = found.id
      ORDER BY NOT shown, NOT word_start, term_rank, COALESCE(used.uses, 0) DESC, lower(name), id
      LIMIT $1`,
    params,
  );
  const shown = rows.filter((row) => row.shown).slice(0, limit);
  const rates = await itemRates(
    shown.map((row) => row.id),
    filters.category,
    db,
  );
  return {
    items: shown.map(({ shown: kept, term_rank: rank, ...row }) => ({
      ...row,
      max_quantity: row.max_quantity === null ? null : Number(row.max_quantity),
      rate: rates.get(row.id)?.rate ?? null,
      rate_source: rates.get(row.id)?.rate_source ?? null,
    })),
    more: rows.filter((row) => row.shown).length > limit,
    consultation_type: consultationType,
    consultations_hidden: rows.some((row) => !row.shown),
  };
}

export async function listItems(filters = {}, db = pool) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  };
  const q = typeof filters.q === "string" ? filters.q.trim() : "";
  if (q) add("(i.name ILIKE ? OR i.code ILIKE ?)", `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  if (filters.groupId) add("s.group_id = ?", cleanId(filters.groupId, "group"));
  if (filters.subgroupId) add("i.subgroup_id = ?", cleanId(filters.subgroupId, "subgroup"));
  if (filters.kind) add("i.kind = ?", cleanKind(filters.kind));
  if (filters.doctorId) add("i.doctor_id = ?", cleanId(filters.doctorId, "doctor"));
  if (filters.active !== undefined) add("i.is_active = ?", cleanActive(filters.active));
  if (filters.outsourced !== undefined) {
    add("i.kind = 'test' AND i.is_outsourced = ?", cleanFlag(filters.outsourced, "Outsourced"));
  }
  const limit = Math.min(cleanId(filters.limit, "limit") ?? 200, 1000);
  const offset = readNumber(filters.offset, "Offset must be a whole number") ?? 0;
  if (!Number.isInteger(offset) || offset < 0)
    throw httpError(400, "Offset must be a whole number");
  params.push(limit, offset);
  const { rows } = await db.query(
    `SELECT ${COLUMNS.map((c) => `i.${c}`).join(", ")},
            s.name AS subgroup_name, s.group_id, g.name AS group_name,
            t.code AS tax_code, d.name AS doctor_name, c.test_name,
            COALESCE((SELECT json_agg(json_build_object('id', a.id, 'name', a.name)
                                      ORDER BY lower(a.name), a.id)
                        FROM service_item_aliases a WHERE a.service_item_id = i.id), '[]')
              AS aliases,
            count(*) OVER ()::int AS total
       FROM service_items i
       JOIN service_subgroups s ON s.id = i.subgroup_id
       JOIN service_groups g ON g.id = s.group_id
       LEFT JOIN tax_codes t ON t.id = i.tax_code_id
       LEFT JOIN doctors d ON d.id = i.doctor_id
       LEFT JOIN giniflow_test_catalog c ON c.id = i.test_catalog_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY g.sort_order, g.name, s.sort_order, s.name, i.name
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { total: rows[0]?.total ?? 0, items: rows.map(({ total, ...row }) => shape(row)) };
}

export async function createItem(input, ctx, db = pool) {
  const values = cleanInput(input, { partial: false });
  if (hasField(input, "is_active")) values.is_active = cleanActive(input.is_active);
  return inTransaction(async (client) => {
    if (values.kind === "consultation" && !values.subgroup_id) {
      values.subgroup_id = await consultationSubgroup(client, ctx);
    }
    await validate(client, { ...values, is_active: values.is_active ?? true });
    const keys = Object.keys(values);
    const { rows } = await client
      .query(
        `INSERT INTO service_items (${keys.join(", ")}, created_by, updated_by)
         VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}, $${keys.length + 1}, $${keys.length + 1})
         RETURNING ${SPEC.columns}`,
        [...keys.map((k) => values[k]), ctx?.actorId ?? null],
      )
      .catch((error) => {
        throw uniqueViolation(error);
      });
    await recordPrice(client, rows[0].id, null, values.base_price, "Created", ctx);
    await checkItemPrices(client, [rows[0].id]);
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: rows[0].id,
      action: "create",
      after: rows[0],
      ...auditFields(ctx),
    });
    return shape(rows[0]);
  }, db);
}

export async function updateItem(id, input, ctx, db = pool) {
  const values = cleanInput(input, { partial: true });
  const keys = Object.keys(values);
  if (!keys.length) throw httpError(400, "Nothing to change");
  return inTransaction(async (client) => {
    const before = await lockRow(client, SPEC, id);
    const merged = {
      ...before,
      ...values,
      base_price: values.base_price ?? Number(before.base_price),
    };
    const priceChanged =
      values.base_price !== undefined && values.base_price !== Number(before.base_price);
    const reason = priceChanged ? cleanReason(input?.reason) : null;
    await validate(client, merged, {
      id,
      before: { ...before, base_price: Number(before.base_price) },
    });
    const { rows } = await client
      .query(
        `UPDATE service_items
            SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")},
                updated_at = NOW(), updated_by = $${keys.length + 2}
          WHERE id = $1
          RETURNING ${SPEC.columns}`,
        [id, ...keys.map((k) => values[k]), ctx?.actorId ?? null],
      )
      .catch((error) => {
        throw uniqueViolation(error);
      });
    if (priceChanged) {
      await recordPrice(client, id, Number(before.base_price), values.base_price, reason, ctx);
    }
    if (priceChanged || "subgroup_id" in values) await checkItemPrices(client, [id]);
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: id,
      action: "update",
      before,
      after: rows[0],
      ...auditFields(ctx),
    });
    return shape(rows[0]);
  }, db);
}

export async function setItemActive(id, value, ctx, db = pool) {
  const active = cleanActive(value);
  return inTransaction(async (client) => {
    const before = await lockRow(client, SPEC, id);
    if (before.is_active === active) return shape(before);
    if (active) await validate(client, { ...before, is_active: true }, { id });
    const { rows } = await client
      .query(
        `UPDATE service_items SET is_active = $2, updated_at = NOW(), updated_by = $3
          WHERE id = $1 RETURNING ${SPEC.columns}`,
        [id, active, ctx?.actorId ?? null],
      )
      .catch((error) => {
        throw uniqueViolation(error);
      });
    if (active) await checkItemPrices(client, [id]);
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: id,
      action: active ? "activate" : "deactivate",
      before,
      after: rows[0],
      ...auditFields(ctx),
    });
    return shape(rows[0]);
  }, db);
}

export async function priceHistory(id, db = pool) {
  const { rows } = await db.query(
    `SELECT h.old_price, h.new_price, h.reason, h.changed_at, h.changed_by, d.name AS changed_by_name
       FROM service_item_price_history h
       LEFT JOIN doctors d ON d.id = h.changed_by
      WHERE h.service_item_id = $1
      ORDER BY h.changed_at DESC, h.id DESC`,
    [id],
  );
  return rows.map((r) => ({
    ...r,
    old_price: r.old_price === null ? null : Number(r.old_price),
    new_price: Number(r.new_price),
  }));
}

export async function deleteItem(id, ctx, db = pool) {
  return inTransaction(async (client) => {
    const before = await lockRow(client, SPEC, id);
    return deleteUnused(client, {
      table: SPEC.table,
      kind: "item",
      id,
      label: before.name,
      before,
      ctx,
    });
  }, db);
}

export async function notPricedList(db = pool) {
  const { rows: tests } = await db.query(
    `SELECT c.id AS test_catalog_id, c.test_name, c.category, c.price AS catalogue_price,
            i.id AS item_id, i.code AS item_code, i.is_active AS item_active
       FROM giniflow_test_catalog c
       LEFT JOIN service_items i ON i.test_catalog_id = c.id
      WHERE c.is_active AND (i.id IS NULL OR NOT i.is_active)
      ORDER BY c.category, c.test_name`,
  );

  const { rows: catalogue } = await db.query(
    `SELECT test_name, is_active FROM giniflow_test_catalog`,
  );
  const inCatalogue = new Map(catalogue.map((c) => [normalizeTestName(c.test_name), c]));
  const { rows: reports } = await db.query(
    `SELECT name, COALESCE(aliases, '{}') AS aliases FROM lab_report_catalog
      WHERE is_active ORDER BY name`,
  );
  const { rows: resolved } = await db.query(
    `SELECT m.test_name
       FROM (${TEST_MATCHES_SQL("$1::text[]")}) m
       JOIN giniflow_test_catalog c ON c.id = m.catalog_id AND c.is_active`,
    [reports.flatMap((report) => [report.name, ...report.aliases])],
  );
  const matchedByBilling = new Set(resolved.map((row) => row.test_name));
  const reportsNotInCatalogue = reports
    .map((report) => {
      const names = [report.name, ...report.aliases];
      if (names.some((name) => matchedByBilling.has(name))) return null;
      const matches = names.map((name) => inCatalogue.get(normalizeTestName(name))).filter(Boolean);
      if (matches.some((m) => m.is_active)) return null;
      return {
        name: report.name,
        status: matches.length ? "retired_in_catalogue" : "not_in_catalogue",
        possibly_same_as: catalogue
          .filter((c) => c.is_active && names.some((n) => looksLikeSameTest(n, c.test_name)))
          .map((c) => c.test_name)
          .sort(),
      };
    })
    .filter(Boolean);

  const { rows: consultants } = await db.query(
    `SELECT d.id AS doctor_id, d.name, d.short_name, v.visit_type,
            own.id AS item_id, own.code AS item_code, own.is_active AS item_active,
            EXISTS (SELECT 1 FROM service_items f
                     WHERE f.kind = 'consultation' AND f.is_active
                       AND f.doctor_id IS NULL AND f.visit_type = v.visit_type
                       AND f.follow_up_within_days IS NULL) AS default_covers
       FROM doctors d
      CROSS JOIN unnest($1::text[]) AS v(visit_type)
       LEFT JOIN LATERAL (
         SELECT i.id, i.code, i.is_active FROM service_items i
          WHERE i.kind = 'consultation' AND i.doctor_id = d.id AND i.visit_type = v.visit_type
            AND i.follow_up_within_days IS NULL
          ORDER BY i.is_active DESC, i.id DESC LIMIT 1
       ) own ON TRUE
      WHERE d.role = 'consultant' AND COALESCE(d.is_active, TRUE)
        AND (own.id IS NULL OR NOT own.is_active)
      ORDER BY d.name, d.id, array_position($1::text[], v.visit_type)`,
    [CONSULTATION_VISIT_TYPES],
  );

  const { rows: fromHealthray } = await db.query(
    `SELECT i.id AS item_id, i.code AS item_code, i.name, i.kind, i.created_at::date::text AS added_on,
            (SELECT COUNT(*)::int FROM bill_lines l WHERE l.service_item_id = i.id) AS times_billed,
            hr.amounts, hr.last_seen
       FROM service_items i
       JOIN service_subgroups s ON s.id = i.subgroup_id AND s.code = $1
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('amount', a.amount, 'times', a.n) ORDER BY a.n DESC)
                  AS amounts,
                max(a.last)::text AS last_seen
           FROM (SELECT (x->>'amount')::numeric AS amount, COUNT(*)::int AS n, max(b.bill_date) AS last
                   FROM giniflow_patient_bills b
                   CROSS JOIN LATERAL jsonb_array_elements(b.items) x
                  WHERE b.bill_date >= CURRENT_DATE - 60
                    AND ${FLAT("x->>'desc'")} = ${FLAT("i.name")}
                  GROUP BY 1) a
       ) hr ON TRUE
      WHERE i.is_active
      ORDER BY times_billed DESC, i.name`,
    [HEALTHRAY_REVIEW_SUBGROUP],
  );

  const status = (row) => (row.item_id ? "item_deactivated" : "no_item");
  return {
    fromHealthray: fromHealthray.map((row) => ({
      ...row,
      amounts: (row.amounts ?? []).map((a) => ({ amount: Number(a.amount), times: a.times })),
    })),
    orderedNames: await orderedNamesNotPriced(db),
    tests: tests.map(({ item_active, ...row }) => ({
      ...row,
      catalogue_price: row.catalogue_price === null ? null : Number(row.catalogue_price),
      status: status(row),
    })),
    reportsNotInCatalogue,
    consultants: consultants
      .filter((row) => !isLabOnlyDoctor(row.name))
      .map(({ item_active, ...row }) => ({ ...row, status: status(row) })),
  };
}

export async function itemChoices(db = pool) {
  const { rows: tests } = await db.query(
    `SELECT c.id, c.test_name, c.category, i.id AS item_id, i.code AS item_code
       FROM giniflow_test_catalog c
       LEFT JOIN service_items i ON i.test_catalog_id = c.id
      WHERE c.is_active
      ORDER BY c.test_name`,
  );
  const { rows: consultants } = await db.query(
    `SELECT id, name, short_name FROM doctors
      WHERE role = 'consultant' AND COALESCE(is_active, TRUE)
      ORDER BY name, id`,
  );
  return {
    kinds: ITEM_KINDS,
    visitTypes: CONSULTATION_ITEM_VISIT_TYPES,
    tests,
    consultants: consultants.filter((d) => !isLabOnlyDoctor(d.name)),
  };
}
