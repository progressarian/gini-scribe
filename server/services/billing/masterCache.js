export const MASTER_ENTITIES = [
  "service_items",
  "service_subgroups",
  "service_groups",
  "service_item_aliases",
  "category_item_rates",
  "category_payment_rules",
  "category_rules",
  "discount_rules",
  "patient_schemes",
  "scheme_cap_overrides",
  "tax_codes",
  "billing_settings",
  "doctors",
];

const DEFAULT_KEEP_MS = 15000;
const MAX_REMEMBERED = 2000;

const remembered = new Map();
const changedBy = new WeakSet();
let version = 0;

const keepMs = () => Number(process.env.MASTER_CACHE_MS ?? DEFAULT_KEEP_MS);
const connectionOf = (db) => db?.source ?? db;

export function masterChanged() {
  version += 1;
  remembered.clear();
}

export function masterTouched(client, entity) {
  if (!MASTER_ENTITIES.includes(entity)) return;
  changedBy.add(client);
  masterChanged();
}

export function masterSettled(client) {
  if (!changedBy.has(client)) return;
  changedBy.delete(client);
  masterChanged();
}

export async function masterRows(db, text, params = []) {
  const keep = keepMs();
  if (!(keep > 0) || changedBy.has(connectionOf(db))) return (await db.query(text, params)).rows;
  const key = JSON.stringify([text, params]);
  const hit = remembered.get(key);
  if (hit && Date.now() - hit.at < keep) return structuredClone(hit.rows);
  const readAt = version;
  const { rows } = await db.query(text, params);
  if (readAt === version) {
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(key, { at: Date.now(), rows: structuredClone(rows) });
  }
  return rows;
}
