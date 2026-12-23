// What the patient picks inside a "Request booking" service in the app: the
// exact X-ray or machine test, an MRI/CT type, a physio session or package,
// the kind of home care, the doctor to consult. Staff manage the list at
// /settings/app. For "doctor" the groups are departments and the options inside
// them are the doctors, so a request reads "Diabetes · Dr. Beant Kaur".
// In-house tests (X-ray, machine tests) link to a billing master item. Staff can
// give one its own app price; without it the app shows the master's rate for the
// patient's category, the same way the app's lab bill does. Everything else
// carries an optional price typed in by staff.
import pool from "../../config/db.js";
import { itemRates } from "../billing/priceLine.js";
import { patientCategory } from "./labPricing.js";

export const OPTION_SERVICES = ["xray", "mri", "ct", "machine", "physio", "homecare", "doctor"];
// In-house tests: every option must be a billing master item.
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
  // The doctor list needs 2027-03-26_app_consult_doctors.sql; before it runs the
  // table's check still refuses the "doctor" service.
  if (e.constraint === "app_service_options_service_id_check")
    throw fail(409, "Doctors are not switched on yet: the database update has not run.");
  if (e.constraint === "app_service_options_one_price")
    throw fail(
      409,
      "App prices for tests are not switched on yet: the database update has not run.",
    );
  throw e;
};

// New rows, and rows moved to another group, join the end of their list.
async function lastPlace(serviceId, parentId, db) {
  const { rows } = await db.query(
    `SELECT COALESCE(MAX(sort_order), 0)::int + 1 AS place FROM app_service_options
      WHERE service_id = $1 AND parent_id IS NOT DISTINCT FROM $2::int`,
    [serviceId, parentId ?? null],
  );
  return rows[0].place;
}

export async function createOption(input, actorId, db = pool) {
  const next = {
    parent_id: null,
    description: null,
    plan: "single",
    sessions: null,
    price: null,
    service_item_id: null,
    is_active: false,
    ...input,
  };
  await check(next, null, db);
  next.sort_order ??= await lastPlace(next.service_id, next.parent_id, db);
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
  if (input.sort_order == null && (next.parent_id ?? null) !== (current.parent_id ?? null))
    next.sort_order = await lastPlace(next.service_id, next.parent_id, db);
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

// Saves a dragged order. ids must be exactly the rows of that list, so an order
// made on a stale page never leaves a row someone else just added out of place.
export async function reorderOptions({ service_id, parent_id = null, ids }, db = pool) {
  const { rows } = await db.query(
    `SELECT id FROM app_service_options
      WHERE service_id = $1 AND parent_id IS NOT DISTINCT FROM $2::int`,
    [service_id, parent_id],
  );
  const wanted = new Set(ids);
  if (
    wanted.size !== ids.length ||
    rows.length !== ids.length ||
    rows.some((r) => !wanted.has(r.id))
  )
    throw fail(409, "This list has changed. Check the order and try again.");
  await db.query(
    `UPDATE app_service_options o
        SET sort_order = v.place::int, updated_at = NOW()
       FROM unnest($1::int[]) WITH ORDINALITY AS v(id, place)
      WHERE o.id = v.id AND o.sort_order IS DISTINCT FROM v.place::int`,
    [ids],
  );
}

// Requests keep the option's name and price, so deleting a used option is safe:
// the link goes to null (ON DELETE SET NULL) and history still reads right.
export async function deleteOption(id, db = pool) {
  const { rowCount } = await db.query(`DELETE FROM app_service_options WHERE id = $1`, [id]);
  if (!rowCount) throw fail(404, "Option not found");
}

// The price set for the app wins; an empty one falls back to the master's rate.
const shownPrice = (row, rates) => {
  if (row.price != null || !row.service_item_id) return row.price;
  const rate = rates.get(row.service_item_id)?.rate;
  return rate > 0 ? rate : null;
};

const leafOf = (row, price) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  plan: row.plan,
  sessions: row.sessions,
  price,
});

// The app's view: active options only, groups with their active children, and
// in-house tests without an app price priced for this patient's category. A test whose master item
// is switched off is hidden, since the counter could no longer bill it.
export async function catalogFor(patientId, db = pool) {
  if (!(await serviceOptionsReady(db))) return {};
  const { rows } = await db.query(
    `SELECT ${COLUMNS} ${FROM}
      WHERE o.is_active AND (o.service_item_id IS NULL OR i.is_active)
      ORDER BY o.sort_order, lower(o.name), o.id`,
  );
  const itemIds = rows
    .filter((r) => r.service_item_id && r.price == null)
    .map((r) => r.service_item_id);
  const rates = itemIds.length
    ? await itemRates(itemIds, await patientCategory(patientId, null, db), db)
    : new Map();
  const priceOf = (row) => shownPrice(row, rates);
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
// No option is allowed: app versions from before the options existed send only
// the service and a date, and staff then ask the patient on the call.
export async function optionForRequest(serviceId, optionId, patientId, db = pool) {
  if (!(await serviceOptionsReady(db))) return null;
  if (optionId == null) return null;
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
  const rates =
    row.service_item_id && row.price == null
      ? await itemRates([row.service_item_id], await patientCategory(patientId, null, db), db)
      : new Map();
  return {
    id: row.id,
    name: row.parent_name ? `${row.parent_name} · ${row.name}` : row.name,
    plan: row.plan,
    price: shownPrice(row, rates),
  };
}
