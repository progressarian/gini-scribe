// Approximate lab prices for the patient app, read from the same billing
// master the counter bill uses (service_items + category_item_rates via
// itemRates), so the app's "approx. bill" matches what the desk will charge
// for the patient's category. Tests the master can't match fall back to the
// Gini Flow catalogue price, and are flagged so the app can say "price at desk".
import pool from "../../config/db.js";
import { itemRates } from "../billing/priceLine.js";
import { resolveCategoryFor } from "../billing/categoryResolver.js";
import { catalogTestsFor } from "../billing/testMatch.js";

const SEARCH_LIMIT = 25;

export async function patientCategory(patientId, appointmentId = null, db = pool) {
  const { rows: patients } = await db.query(
    `SELECT id, dob::text AS dob, age, sex, scheme_code, scheme_ref FROM patients WHERE id = $1`,
    [patientId],
  );
  const { rows: appointments } = appointmentId
    ? await db.query(
        `SELECT id, patient_id, patient_category, visit_type FROM appointments
          WHERE id = $1 AND patient_id = $2`,
        [appointmentId, patientId],
      )
    : { rows: [] };
  const resolution = await resolveCategoryFor(
    { patient: patients[0] ?? null, appointment: appointments[0] ?? null },
    db,
  );
  if (!resolution.category || resolution.needs_sub_category) return null;
  return resolution.category.code;
}

async function serviceItemsFor(names, db) {
  if (!names.length) return { catalogOf: new Map(), itemOf: new Map(), catalogPrice: new Map() };
  const catalogOf = await catalogTestsFor(db, names);
  const catalogIds = [...new Set([...catalogOf.values()].filter(Boolean))];
  if (!catalogIds.length) return { catalogOf, itemOf: new Map(), catalogPrice: new Map() };
  const { rows } = await db.query(
    `SELECT c.id AS catalog_id, c.price::float8 AS catalog_price,
            (SELECT i.id FROM service_items i
              WHERE i.test_catalog_id = c.id AND i.kind = 'test' AND i.is_active
              ORDER BY i.id LIMIT 1) AS item_id
       FROM giniflow_test_catalog c
      WHERE c.id = ANY($1::uuid[])`,
    [catalogIds],
  );
  return {
    catalogOf,
    itemOf: new Map(rows.map((r) => [r.catalog_id, r.item_id])),
    catalogPrice: new Map(rows.map((r) => [r.catalog_id, r.catalog_price])),
  };
}

// tests: names, or { test_name, service_item_id } picked from the catalogue →
// [{ test_name, service_item_id, price, price_known }]. A given item id is
// trusted only if it is an active test in the master; otherwise the name is
// matched. `fallback` maps a name to a price already on the doctor's order,
// used only when neither the billing master nor the catalogue has one.
export async function priceTests(tests, category, { fallback = new Map() } = {}, db = pool) {
  const seen = new Set();
  const wanted = [];
  for (const t of tests) {
    const name = String((typeof t === "string" ? t : t?.test_name) || "").trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const itemId = Number.parseInt(typeof t === "object" ? t?.service_item_id : null, 10);
    wanted.push({ name, itemId: Number.isInteger(itemId) ? itemId : null });
  }
  if (!wanted.length) return [];
  const askedIds = wanted.map((w) => w.itemId).filter(Boolean);
  const { rows: validItems } = askedIds.length
    ? await db.query(
        `SELECT id FROM service_items WHERE id = ANY($1::int[]) AND kind = 'test' AND is_active`,
        [askedIds],
      )
    : { rows: [] };
  const valid = new Set(validItems.map((r) => r.id));
  const byName = wanted.filter((w) => !valid.has(w.itemId)).map((w) => w.name);
  const { catalogOf, itemOf, catalogPrice } = await serviceItemsFor(byName, db);
  const resolved = wanted.map((w) => {
    if (valid.has(w.itemId)) return { ...w, catalogId: null };
    const catalogId = catalogOf.get(w.name) ?? null;
    return { ...w, itemId: itemOf.get(catalogId) ?? null, catalogId };
  });
  const rates = await itemRates(resolved.map((r) => r.itemId).filter(Boolean), category, db);
  return resolved.map((r) => {
    const price =
      rates.get(r.itemId)?.rate ?? catalogPrice.get(r.catalogId) ?? fallback.get(r.name) ?? null;
    return {
      test_name: r.name,
      service_item_id: r.itemId,
      price: price == null ? null : Number(price),
      price_known: price != null && Number(price) > 0,
    };
  });
}

export async function searchLabCatalog(q, category, db = pool) {
  const text = String(q || "").trim();
  const params = [
    SEARCH_LIMIT,
    text.toLowerCase(),
    `\\m${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
  ];
  let match = "";
  if (text) {
    const words = text.split(/\s+/).filter(Boolean).slice(0, 6);
    match = words
      .map((w) => {
        params.push(`%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
        return `AND (i.name ILIKE $${params.length} OR i.code ILIKE $${params.length})`;
      })
      .join(" ");
  }
  const { rows } = await db.query(
    `SELECT i.id, i.name
       FROM service_items i
       JOIN service_subgroups s ON s.id = i.subgroup_id AND s.is_active
       JOIN service_groups g ON g.id = s.group_id AND g.is_active
      WHERE i.kind = 'test' AND i.is_active AND NOT COALESCE(i.no_charge, FALSE) ${match}
      ORDER BY lower(i.name) = $2 DESC, i.name ~* $3 DESC, length(i.name), lower(i.name)
      LIMIT $1`,
    params,
  );
  const rates = await itemRates(
    rows.map((r) => r.id),
    category,
    db,
  );
  return rows.map((r) => ({
    test_name: r.name,
    service_item_id: r.id,
    price: rates.get(r.id)?.rate ?? null,
    price_known: (rates.get(r.id)?.rate ?? 0) > 0,
  }));
}
