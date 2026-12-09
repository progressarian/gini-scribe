// Test-wise pricing for the /lab-requests worklist. Requests placed from the
// app's pre-visit sheet already carry a server-made quote (items, subtotal,
// offer, est_total); older requests, and those from the app's plain "Book a
// lab test" form, only have test names. For those we price the names against
// the same billing master the counter uses, for the patient's category, so
// reception always sees what each test will roughly cost. Estimates are never
// written back on read — they reflect today's rates and are flagged as such.
import pool from "../../config/db.js";
import { patientCategory, priceTests } from "./labPricing.js";

const hasQuote = (row) => Array.isArray(row.items) && row.items.length > 0;

const totalOf = (items) =>
  items.reduce((sum, item) => sum + (item.price_known ? Number(item.price) : 0), 0);

// Price one request's names at creation time so the stored row has a snapshot
// the desk can trust later even if rates change.
export async function quoteForNames(patientId, testNames, db = pool) {
  const category = await patientCategory(patientId, null, db);
  const items = (await priceTests(testNames, category, {}, db)).map((item) => ({
    ...item,
    ordered_by_doctor: false,
  }));
  const subtotal = totalOf(items);
  return { items, subtotal, est_total: subtotal };
}

// Adds `items`/`subtotal`/`est_total` estimates to rows that lack a stored
// quote, and a `pricing` flag ('quoted' | 'estimate') to every row. Batched:
// one category lookup per patient and one price lookup per category, so the
// 200-row list stays a handful of queries rather than one per request.
export async function withPricing(rows, db = pool) {
  const missing = rows.filter((row) => !hasQuote(row) && row.test_names?.length);
  if (!missing.length) return rows.map((row) => ({ ...row, pricing: "quoted" }));

  const categoryOf = new Map();
  for (const pid of new Set(missing.map((row) => row.patient_id))) {
    categoryOf.set(pid, await patientCategory(pid, null, db).catch(() => null));
  }

  const namesByCategory = new Map();
  for (const row of missing) {
    const key = categoryOf.get(row.patient_id) ?? "";
    if (!namesByCategory.has(key)) namesByCategory.set(key, new Set());
    for (const name of row.test_names) namesByCategory.get(key).add(name);
  }

  const priceOf = new Map();
  for (const [key, names] of namesByCategory) {
    const priced = await priceTests([...names], key || null, {}, db);
    priceOf.set(key, new Map(priced.map((p) => [p.test_name.toLowerCase(), p])));
  }

  return rows.map((row) => {
    if (hasQuote(row)) return { ...row, pricing: "quoted" };
    if (!row.test_names?.length) return { ...row, pricing: "estimate" };
    const table = priceOf.get(categoryOf.get(row.patient_id) ?? "") ?? new Map();
    const items = row.test_names.map(
      (name) =>
        table.get(String(name).trim().toLowerCase()) ?? {
          test_name: name,
          service_item_id: null,
          price: null,
          price_known: false,
        },
    );
    const subtotal = totalOf(items);
    return {
      ...row,
      items,
      subtotal,
      discount_amount: 0,
      est_total: subtotal,
      pricing: "estimate",
    };
  });
}
