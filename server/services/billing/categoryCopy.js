import pool from "../../config/db.js";
import { createScheme } from "../patientSchemes.js";
import { writeAuditMany } from "./audit.js";
import { indiaToday } from "./categoryResolver.js";
import { auditFields } from "./common.js";
import { checkCategoryPrices, checkClaimPayers } from "./paymentRules.js";
import { httpError, inTransaction } from "./transaction.js";

const RATE_BATCH = 100;

const SETTINGS = [
  "color",
  "sort_order",
  "payer_name",
  "allow_pay_later",
  "requires_ref",
  "requires_referral",
  "requires_referral_doc",
  "print_category_on_bill",
];

const RULE_FIELDS = "name, min_age, max_age, gender, requires_card, mode, priority";
const PAYMENT_RULE_FIELDS = `name, group_id, subgroup_id, service_item_id, visit_types, patient_pays,
  patient_value, remainder, valid_from, valid_to, priority, is_active`;

async function loadSource(client, code) {
  const { rows } = await client.query(
    `SELECT code, label, parent_code, daily_cap, ${SETTINGS.join(", ")}
       FROM patient_schemes WHERE code = $1 FOR SHARE`,
    [code],
  );
  if (!rows.length) throw httpError(404, "That category doesn't exist");
  return rows[0];
}

async function loadChildren(client, source, requested) {
  if (!requested.length) return [];
  if (source.parent_code) {
    throw httpError(400, `${source.label} is a sub-category, so it has none of its own to copy`);
  }
  const codes = requested.map((sub) => sub.from_code);
  if (new Set(codes).size !== codes.length) {
    throw httpError(400, "The same sub-category is listed more than once");
  }
  const { rows } = await client.query(
    `SELECT code, label, parent_code, daily_cap, ${SETTINGS.join(", ")}
       FROM patient_schemes
      WHERE parent_code = $1 AND is_active AND code = ANY($2::text[])
        FOR SHARE`,
    [source.code, codes],
  );
  const found = new Map(rows.map((row) => [row.code, row]));
  return requested.map((sub) => {
    const child = found.get(sub.from_code);
    if (!child) {
      throw httpError(
        409,
        `${sub.from_code} is not an active sub-category of ${source.label}. Reload the page and try again.`,
      );
    }
    return { source: child, code: sub.code, label: sub.label ?? child.label };
  });
}

const settingsOf = (source, canSetCap) => ({
  ...Object.fromEntries(SETTINGS.map((key) => [key, source[key]])),
  ...(canSetCap ? { daily_cap: source.daily_cap } : {}),
});

const auditCreated = (client, entity, rows, entityId, ctx) =>
  writeAuditMany(
    client,
    rows.map((row) => ({ entity, entityId: entityId(row), action: "create", after: row })),
    auditFields(ctx),
  );

async function copyRules(client, from, to, ctx) {
  const { rows } = await client.query(
    `INSERT INTO category_rules (scheme_code, ${RULE_FIELDS}, is_active, created_by, updated_by)
     SELECT $2, ${RULE_FIELDS}, FALSE, $3, $3
       FROM category_rules WHERE scheme_code = $1 ORDER BY id
     RETURNING id, scheme_code, ${RULE_FIELDS}, is_active, created_at, updated_at`,
    [from, to, ctx?.actorId ?? null],
  );
  await auditCreated(client, "category_rules", rows, (row) => row.id, ctx);
  return rows.length;
}

async function copyPaymentRules(client, from, to, ctx) {
  const { rows } = await client.query(
    `INSERT INTO category_payment_rules (scheme_code, ${PAYMENT_RULE_FIELDS}, created_by, updated_by)
     SELECT $2, ${PAYMENT_RULE_FIELDS}, $3, $3
       FROM category_payment_rules WHERE scheme_code = $1 ORDER BY id
     RETURNING id, scheme_code, name, group_id, subgroup_id, service_item_id, visit_types,
               patient_pays, patient_value::float8 AS patient_value, remainder,
               valid_from::text AS valid_from, valid_to::text AS valid_to, priority, is_active,
               created_at, updated_at`,
    [from, to, ctx?.actorId ?? null],
  );
  await auditCreated(client, "category_payment_rules", rows, (row) => row.id, ctx);
  return rows.length;
}

async function copyRates(client, from, to, ctx) {
  let copied = 0;
  for (;;) {
    const { rows } = await client.query(
      `INSERT INTO category_item_rates
         (scheme_code, service_item_id, valid_from, valid_to, rate, bill_name, bill_code,
          created_by, updated_by)
       SELECT $2, r.service_item_id, r.valid_from, r.valid_to, r.rate, r.bill_name, r.bill_code,
              $3, $3
         FROM category_item_rates r
         JOIN service_items i ON i.id = r.service_item_id AND i.is_active
         LEFT JOIN doctors d ON d.id = i.doctor_id
        WHERE r.scheme_code = $1
          AND (r.valid_to IS NULL OR r.valid_to >= $4::date)
          AND d.is_active IS NOT FALSE
          AND NOT EXISTS (
            SELECT 1 FROM category_item_rates c
             WHERE c.scheme_code = $2 AND c.service_item_id = r.service_item_id
               AND c.valid_from = r.valid_from
          )
        ORDER BY r.service_item_id, r.valid_from
        LIMIT ${RATE_BATCH}
       RETURNING scheme_code, service_item_id, rate::float8 AS rate, bill_name, bill_code,
                 valid_from::text AS valid_from, valid_to::text AS valid_to`,
      [from, to, ctx?.actorId ?? null, indiaToday()],
    );
    await auditCreated(
      client,
      "category_item_rates",
      rows,
      (row) => `${row.scheme_code}:${row.service_item_id}:${row.valid_from}`,
      ctx,
    );
    copied += rows.length;
    if (rows.length < RATE_BATCH) return copied;
  }
}

async function copyContents(client, from, to, ctx) {
  return {
    rules: await copyRules(client, from, to, ctx),
    payment_rules: await copyPaymentRules(client, from, to, ctx),
    rates: await copyRates(client, from, to, ctx),
  };
}

export async function copyCategory(sourceCode, input, { canSetCap = false } = {}, ctx, db = pool) {
  return inTransaction(async (client) => {
    const source = await loadSource(client, sourceCode);
    if (!source.parent_code && input.parent_code) {
      throw httpError(400, `${source.label} is a main category, so its copy must be one too`);
    }
    const children = await loadChildren(client, source, input.sub_categories ?? []);
    const create = (from, fields) =>
      createScheme({ ...settingsOf(from, canSetCap), ...fields }, client, {
        ...ctx,
        copiedFrom: from.code,
      });

    const created = await create(source, {
      code: input.code,
      label: input.label,
      ...(source.parent_code ? { parent_code: input.parent_code || source.parent_code } : {}),
    });
    const pairs = [{ from: source.code, to: created.code }];
    for (const child of children) {
      const sub = await create(child.source, {
        code: child.code,
        label: child.label,
        parent_code: created.code,
      });
      pairs.push({ from: child.source.code, to: sub.code });
    }

    const copied = { sub_categories: children.length, rules: 0, payment_rules: 0, rates: 0 };
    for (const { from, to } of pairs) {
      const counts = await copyContents(client, from, to, ctx);
      for (const [key, count] of Object.entries(counts)) copied[key] += count;
    }
    await checkClaimPayers(client, created.code);
    for (const { to } of pairs) await checkCategoryPrices(client, to);
    return { ...created, copied };
  }, db);
}
