import pool from "../../config/db.js";
import { daysUntil, financialYearEnd } from "../../../shared/financialYear.js";
import { ITEM_KINDS, PRICE_LIST_SAVE_MAX } from "../../../shared/billingVocab.js";
import { listSchemes } from "../patientSchemes.js";
import { indiaToday } from "./categoryResolver.js";
import { cleanId, saveRate } from "./categoryRates.js";
import { writeAuditMany } from "./audit.js";
import { checkItemPrices } from "./paymentRules.js";
import { httpError, inTransaction } from "./transaction.js";
import { auditFields, cleanDate, hasField, likePattern, readNumber } from "./common.js";

export const PRICE_LIST_PAGE_MAX = 200;
const RENEW_BATCH = 100;
const RENEW_BATCHES_MAX = 500;

const toNumber = (value) => (value === null || value === undefined ? null : Number(value));

function cleanKind(value) {
  if (value === undefined || value === null || value === "") return null;
  if (!ITEM_KINDS.includes(value)) {
    throw httpError(400, `Kind must be one of: ${ITEM_KINDS.join(", ")}`);
  }
  return value;
}

function cleanPage(options) {
  const limit =
    hasField(options, "limit") && options.limit !== "" ? cleanId(options.limit, "limit") : 50;
  const offset = readNumber(options.offset, "Offset must be a whole number") ?? 0;
  if (!Number.isInteger(offset) || offset < 0) {
    throw httpError(400, "Offset must be a whole number");
  }
  return { limit: Math.min(limit, PRICE_LIST_PAGE_MAX), offset };
}

function effectiveRate(category, rates, basePrice) {
  const own = rates.get(category.code);
  if (own?.rate !== null && own?.rate !== undefined) {
    return { rate: own.rate, source: "own" };
  }
  const parent = category.parent_code ? rates.get(category.parent_code) : null;
  if (parent?.rate !== null && parent?.rate !== undefined) {
    return { rate: parent.rate, source: "parent" };
  }
  return { rate: basePrice, source: "base" };
}

const ENDING_FROM = `
       FROM category_item_rates r
       JOIN service_items i ON i.id = r.service_item_id AND i.is_active
       JOIN patient_schemes s ON s.code = r.scheme_code AND s.is_active
      WHERE r.valid_to = $1::date
        AND NOT EXISTS (
          SELECT 1 FROM category_item_rates n
           WHERE n.scheme_code = r.scheme_code AND n.service_item_id = r.service_item_id
             AND n.valid_from > $1::date AND n.valid_from <= $2::date)`;

const nextDay = (isoDate) => {
  const day = new Date(`${isoDate}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
};

const nextYear = (endDate) => {
  const from = nextDay(endDate);
  return { from, to: financialYearEnd(from) };
};

export async function endingRates(endDate, db = pool) {
  const { to } = nextYear(endDate);
  const { rows } = await db.query(
    `SELECT count(*)::int AS rates, count(DISTINCT r.scheme_code)::int AS categories ${ENDING_FROM}`,
    [endDate, to],
  );
  return rows[0];
}

export async function priceList(options = {}, db = pool) {
  const date = cleanDate(options.date, "Date") ?? indiaToday();
  const kind = cleanKind(options.kind);
  const { limit, offset } = cleanPage(options);
  const params = [];
  const where = ["i.is_active"];
  if (kind) {
    params.push(kind);
    where.push(`i.kind = $${params.length}`);
  }
  if (hasField(options, "groupId") && options.groupId) {
    params.push(cleanId(options.groupId, "a group"));
    where.push(`s.group_id = $${params.length}`);
  }
  const q = typeof options.q === "string" ? options.q.trim() : "";
  if (q) {
    params.push(likePattern(q));
    where.push(`(i.name ILIKE $${params.length} OR i.code ILIKE $${params.length})`);
  }
  params.push(limit, offset);
  const categories = await listSchemes({}, db);
  const { rows: items } = await db.query(
    `SELECT i.id AS service_item_id, i.code, i.name, i.kind, i.base_price,
            g.name AS group_name, s.name AS subgroup_name, count(*) OVER ()::int AS total
       FROM service_items i
       JOIN service_subgroups s ON s.id = i.subgroup_id
       JOIN service_groups g ON g.id = s.group_id
      WHERE ${where.join(" AND ")}
      ORDER BY g.sort_order, g.name, s.sort_order, s.name, i.name
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const { rows: rates } = items.length
    ? await db.query(
        `SELECT DISTINCT ON (r.scheme_code, r.service_item_id)
                r.scheme_code, r.service_item_id, r.rate, r.valid_from::text AS valid_from,
                r.valid_to::text AS valid_to
           FROM category_item_rates r
          WHERE r.service_item_id = ANY($1::int[])
            AND r.valid_from <= $2::date AND (r.valid_to IS NULL OR r.valid_to >= $2::date)
          ORDER BY r.scheme_code, r.service_item_id, r.valid_from DESC`,
        [items.map((i) => i.service_item_id), date],
      )
    : { rows: [] };
  const byItem = new Map();
  for (const row of rates) {
    if (!byItem.has(row.service_item_id)) byItem.set(row.service_item_id, new Map());
    byItem.get(row.service_item_id).set(row.scheme_code, { ...row, rate: toNumber(row.rate) });
  }
  const today = indiaToday();
  const yearEnd = financialYearEnd(today);
  return {
    date,
    today,
    financial_year_end: financialYearEnd(date),
    ending: {
      end_date: yearEnd,
      days_left: daysUntil(today, yearEnd),
      next: nextYear(yearEnd),
      ...(await endingRates(yearEnd, db)),
    },
    total: items[0]?.total ?? 0,
    categories: categories.map((c) => ({
      code: c.code,
      label: c.label,
      display_label: c.display_label,
      parent_code: c.parent_code,
    })),
    items: items.map((item) => {
      const own = byItem.get(item.service_item_id) ?? new Map();
      const basePrice = Number(item.base_price);
      return {
        service_item_id: item.service_item_id,
        code: item.code,
        name: item.name,
        kind: item.kind,
        group_name: item.group_name,
        subgroup_name: item.subgroup_name,
        base_price: basePrice,
        prices: Object.fromEntries(
          categories.map((category) => {
            const row = own.get(category.code);
            return [
              category.code,
              {
                ...effectiveRate(category, own, basePrice),
                own_rate: row?.rate ?? null,
                valid_to: row?.valid_to ?? null,
              },
            ];
          }),
        ),
      };
    }),
  };
}

async function currentLabels(client, change, from) {
  const { rows } = await client.query(
    `SELECT bill_name, bill_code FROM category_item_rates
      WHERE scheme_code = $1 AND service_item_id = $2
        AND valid_from <= $3::date AND (valid_to IS NULL OR valid_to >= $3::date)
      ORDER BY valid_from DESC LIMIT 1`,
    [change.scheme_code, change.service_item_id, from],
  );
  return rows[0] ?? { bill_name: null, bill_code: null };
}

function cleanChanges(changes) {
  if (!Array.isArray(changes) || !changes.length) {
    throw httpError(400, "Change at least one price before saving");
  }
  if (changes.length > PRICE_LIST_SAVE_MAX) {
    throw httpError(400, `Save at most ${PRICE_LIST_SAVE_MAX} prices at a time`);
  }
  const seen = new Set();
  return changes
    .map((change) => ({
      scheme_code: String(change?.scheme_code ?? "")
        .trim()
        .toLowerCase(),
      service_item_id: cleanId(change?.service_item_id, "an item"),
      rate: change?.rate,
    }))
    .filter((change) => {
      const key = `${change.scheme_code}:${change.service_item_id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort(
      (a, b) => a.scheme_code.localeCompare(b.scheme_code) || a.service_item_id - b.service_item_id,
    );
}

export async function savePriceList(input, ctx, db = pool) {
  const today = indiaToday();
  const from = cleanDate(input?.valid_from, "From date") ?? today;
  if (from < today) {
    throw httpError(
      400,
      "New prices can't start before today; bills already made keep their price",
    );
  }
  const to = cleanDate(input?.valid_to, "To date") ?? financialYearEnd(from);
  if (to < from) throw httpError(400, "To date can't be before the From date");
  const changes = cleanChanges(input?.changes);
  return inTransaction(async (client) => {
    const saved = [];
    const failed = [];
    for (const change of changes) {
      try {
        const labels = await currentLabels(client, change, from);
        const result = await saveRate(
          { ...change, ...labels, valid_from: from, valid_to: to },
          ctx,
          client,
        );
        saved.push({
          scheme_code: change.scheme_code,
          service_item_id: change.service_item_id,
          rate: result.rate.rate,
        });
      } catch (error) {
        if (!error.status) throw error;
        failed.push({
          scheme_code: change.scheme_code,
          service_item_id: change.service_item_id,
          error: error.message,
        });
      }
    }
    return { valid_from: from, valid_to: to, saved, failed };
  }, db);
}

async function renewBatch(client, endDate, next, ctx) {
  const { rows } = await client.query(
    `SELECT r.scheme_code, r.service_item_id, r.rate, r.bill_name, r.bill_code ${ENDING_FROM}
      ORDER BY r.scheme_code, r.service_item_id
      LIMIT ${RENEW_BATCH}
      FOR UPDATE OF r SKIP LOCKED`,
    [endDate, next.to],
  );
  if (!rows.length) return 0;
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('category_item_rates'), hashtext(x.scheme_code || ':' || x.service_item_id))
       FROM jsonb_to_recordset($1::jsonb) AS x(scheme_code text, service_item_id int)
      ORDER BY x.scheme_code, x.service_item_id`,
    [JSON.stringify(rows)],
  );
  const { rows: inserted } = await client.query(
    `INSERT INTO category_item_rates
       (scheme_code, service_item_id, valid_from, valid_to, rate, bill_name, bill_code,
        created_by, updated_by)
     SELECT x.scheme_code, x.service_item_id, $2::date, $3::date, x.rate, x.bill_name, x.bill_code,
            $4, $4
       FROM jsonb_to_recordset($1::jsonb)
         AS x(scheme_code text, service_item_id int, rate numeric, bill_name text, bill_code text)
     ON CONFLICT (scheme_code, service_item_id, valid_from) DO NOTHING
     RETURNING scheme_code, service_item_id, rate, bill_name, bill_code,
               valid_from::text AS valid_from, valid_to::text AS valid_to`,
    [JSON.stringify(rows), next.from, next.to, ctx?.actorId ?? null],
  );
  await writeAuditMany(
    client,
    inserted.map((row) => ({
      entity: "category_item_rates",
      entityId: `${row.scheme_code}:${row.service_item_id}:${row.valid_from}`,
      action: "create",
      after: { ...row, rate: toNumber(row.rate) },
    })),
    auditFields(ctx),
  );
  await checkItemPrices(client, [...new Set(inserted.map((row) => row.service_item_id))]);
  return inserted.length;
}

export async function renewEndingRates(input, ctx, db = pool) {
  const endDate = cleanDate(input?.end_date, "End date") ?? financialYearEnd(indiaToday());
  const next = nextYear(endDate);
  let renewed = 0;
  for (let batch = 0; batch < RENEW_BATCHES_MAX; batch += 1) {
    const done = await inTransaction((client) => renewBatch(client, endDate, next, ctx), db);
    if (!done) break;
    renewed += done;
  }
  return {
    end_date: endDate,
    valid_from: next.from,
    valid_to: next.to,
    renewed,
    ...(await endingRates(endDate, db)),
  };
}
