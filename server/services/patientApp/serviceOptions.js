// What the patient picks inside a "Request booking" service in the app: the
// exact X-ray or machine test, an MRI/CT type, a physio session or package,
// the kind of home care. Staff manage the list at /settings/app-offers.
// In-house tests (X-ray, machine tests) link to a billing master item and are
// priced from it for the patient's category, the same way the app's lab bill
// is; everything else carries an optional price typed in by staff.
import pool from "../../config/db.js";
import { itemRates } from "../billing/priceLine.js";
import { patientCategory } from "./labPricing.js";

export const OPTION_SERVICES = ["xray", "mri", "ct", "machine", "physio", "homecare"];
// In-house tests: every option must be a billing master item, never a typed price.
export const MASTER_SERVICES = ["xray", "machine"];

const fail = (status, message) => Object.assign(new Error(message), { status });

const COLUMNS = `o.id, o.service_id, o.parent_id, o.name, o.description, o.plan, o.sessions,
  o.price::float8 AS price, o.service_item_id, o.sort_order, o.is_active, o.created_at,
  o.updated_at, i.name AS item_name, i.code AS item_code, i.base_price::float8 AS item_price,
  i.is_active AS item_active`;

const FROM = `FROM app_service_options o LEFT JOIN service_items i ON i.id = o.service_item_id`;

const FIELDS = [
  "service_id",
  "parent_id",
  "name",
  "description",
  "plan",
  "sessions",
  "price",
  "service_item_id",
  "sort_order",
  "is_active",
];

let ready = { at: 0, ok: false };
const READY_TTL_MS = 5 * 60 * 1000;

// The app asks for the catalogue on every booking sheet, so before the
// migration runs it gets an empty list instead of an error.
export async function serviceOptionsReady(db = pool) {
  if (Date.now() - ready.at < READY_TTL_MS) return ready.ok;
  const { rows } = await db.query(
    `SELECT to_regclass('public.app_service_options') IS NOT NULL AS ok`,
  );
  ready = { at: Date.now(), ok: rows[0].ok };
  return ready.ok;
}

export async function listOptions(serviceId = null, db = pool) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} ${FROM}
      WHERE ($1::text IS NULL OR o.service_id = $1)
      ORDER BY o.service_id, o.sort_order, lower(o.name), o.id`,
    [OPTION_SERVICES.includes(serviceId) ? serviceId : null],
  );
  return rows;
}

async function optionById(id, db) {
  const { rows } = await db.query(`SELECT ${COLUMNS} ${FROM} WHERE o.id = $1`, [id]);
  if (!rows.length) throw fail(404, "Option not found");
  return rows[0];
}

async function check(next, id, db) {
  if (!OPTION_SERVICES.includes(next.service_id)) throw fail(400, "Unknown service");
  if (MASTER_SERVICES.includes(next.service_id)) {
    if (!next.service_item_id) throw fail(400, "Pick the test from the billing master");
    if (next.plan === "group") throw fail(400, "A test cannot hold other options");
    next.price = null;
  } else {
    next.service_item_id = null;
  }
  if (next.plan === "group") {
    next.price = null;
    next.sessions = null;
  }
  if (next.parent_id != null) {
    if (next.parent_id === id) throw fail(400, "An option cannot sit under itself");
    const { rows } = await db.query(
      `SELECT service_id, plan, parent_id FROM app_service_options WHERE id = $1`,
      [next.parent_id],
    );
    const parent = rows[0];
    if (!parent || parent.service_id !== next.service_id || parent.plan !== "group")
      throw fail(400, "Choose a group from the same service");
    if (parent.parent_id != null) throw fail(400, "Groups go only one level deep");
    if (next.plan === "group") throw fail(400, "A group cannot sit under another group");
  }
  if (id && next.plan !== "group") {
    const { rows } = await db.query(
      `SELECT 1 FROM app_service_options WHERE parent_id = $1 LIMIT 1`,
      [id],
    );
    if (rows.length) throw fail(400, "This group still holds options. Move them first.");
  }
  if (next.service_item_id) {
    const { rows } = await db.query(`SELECT is_active FROM service_items WHERE id = $1`, [
      next.service_item_id,
    ]);
    if (!rows.length) throw fail(400, "That billing item no longer exists");
  }
}

const duplicate = (e) => {
  if (e.code === "23505") throw fail(409, "That test is already in the list");
  throw e;
};

export async function createOption(input, actorId, db = pool) {
  const next = {
    parent_id: null,
    description: null,
    plan: "single",
    sessions: null,
    price: null,
    service_item_id: null,
    sort_order: 0,
    is_active: false,
    ...input,
  };
  await check(next, null, db);
  try {
    const { rows } = await db.query(
      `INSERT INTO app_service_options (${FIELDS.join(", ")}, created_by)
       VALUES (${FIELDS.map((_, i) => `$${i + 1}`).join(", ")}, $${FIELDS.length + 1})
       RETURNING id`,
      [...FIELDS.map((f) => next[f] ?? null), actorId ?? null],
    );
    return optionById(rows[0].id, db);
  } catch (e) {
    return duplicate(e);
  }
}

export async function updateOption(id, input, db = pool) {
  const current = await optionById(id, db);
  const next = { ...current, ...input, service_id: current.service_id };
  await check(next, id, db);
  const editable = FIELDS.filter((f) => f !== "service_id");
  try {
    await db.query(
      `UPDATE app_service_options
          SET ${editable.map((f, i) => `${f} = $${i + 2}`).join(", ")}, updated_at = NOW()
        WHERE id = $1`,
      [id, ...editable.map((f) => next[f] ?? null)],
    );
  } catch (e) {
    duplicate(e);
  }
  return optionById(id, db);
}

// Requests keep the option's name and price, so deleting a used option is safe:
// the link goes to null (ON DELETE SET NULL) and history still reads right.
export async function deleteOption(id, db = pool) {
  const { rowCount } = await db.query(`DELETE FROM app_service_options WHERE id = $1`, [id]);
  if (!rowCount) throw fail(404, "Option not found");
}

const leafOf = (row, price) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  plan: row.plan,
  sessions: row.sessions,
  price,
});

// The app's view: active options only, groups with their active children, and
// in-house tests priced for this patient's category. A test whose master item
// is switched off is hidden, since the counter could no longer bill it.
export async function catalogFor(patientId, db = pool) {
  if (!(await serviceOptionsReady(db))) return {};
  const { rows } = await db.query(
    `SELECT ${COLUMNS} ${FROM}
      WHERE o.is_active AND (o.service_item_id IS NULL OR i.is_active)
      ORDER BY o.sort_order, lower(o.name), o.id`,
  );
  const itemIds = rows.filter((r) => r.service_item_id).map((r) => r.service_item_id);
  const rates = itemIds.length
    ? await itemRates(itemIds, await patientCategory(patientId, null, db), db)
    : new Map();
  const priceOf = (row) => {
    if (!row.service_item_id) return row.price;
    const rate = rates.get(row.service_item_id)?.rate;
    return rate > 0 ? rate : null;
  };
  const catalog = {};
  for (const row of rows.filter((r) => r.parent_id == null)) {
    const entry = leafOf(row, priceOf(row));
    if (row.plan === "group") {
      entry.children = rows
        .filter((r) => r.parent_id === row.id && r.plan !== "group")
        .map((r) => leafOf(r, priceOf(r)));
      if (!entry.children.length) continue;
    }
    (catalog[row.service_id] ??= []).push(entry);
  }
  return catalog;
}

// The option a request names, checked against the service, with the price the
// patient was shown. Groups cannot be requested, only what sits inside them.
export async function optionForRequest(serviceId, optionId, patientId, db = pool) {
  if (!(await serviceOptionsReady(db))) return null;
  if (optionId == null) {
    const { rows } = await db.query(
      `SELECT 1 FROM app_service_options WHERE service_id = $1 AND is_active LIMIT 1`,
      [serviceId],
    );
    if (rows.length) throw fail(400, "Choose an option for this service.");
    return null;
  }
  const { rows } = await db.query(
    `SELECT ${COLUMNS}, p.name AS parent_name, p.is_active AS parent_active ${FROM}
       LEFT JOIN app_service_options p ON p.id = o.parent_id
      WHERE o.id = $1`,
    [optionId],
  );
  const row = rows[0];
  if (
    !row ||
    row.service_id !== serviceId ||
    !row.is_active ||
    row.plan === "group" ||
    (row.parent_id != null && !row.parent_active) ||
    (row.service_item_id && !row.item_active)
  )
    throw fail(400, "That option is no longer offered. Pick another.");
  let price = row.price;
  if (row.service_item_id) {
    const rates = await itemRates(
      [row.service_item_id],
      await patientCategory(patientId, null, db),
      db,
    );
    const rate = rates.get(row.service_item_id)?.rate;
    price = rate > 0 ? rate : null;
  }
  return {
    id: row.id,
    name: row.parent_name ? `${row.parent_name} · ${row.name}` : row.name,
    plan: row.plan,
    price,
  };
}
