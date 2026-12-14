import pool from "../../config/db.js";
import { consultKey, consultKeyToWrite } from "../giniflow/consultScope.js";
import { inTransaction, httpError } from "../billing/transaction.js";
import { DEFAULT_CATEGORY } from "../../config/medicationCategories.js";
import { getRxOrderRules, isGenericCategory } from "./rxOrderRules.js";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const matcherFor = (keywords) =>
  keywords.length
    ? new RegExp(`(^|[^a-z0-9])(${keywords.map(escapeRegex).join("|")})(?=$|[^a-z0-9])`, "i")
    : null;

const compiled = new WeakMap();

function compile(rules) {
  const hit = compiled.get(rules);
  if (hit) return hit;
  const categoryRank = new Map(rules.categories.map((c, i) => [c.id, i]));
  const classes = rules.classes.map((c) => ({ ...c, match: matcherFor(c.keywords) }));
  const classesOf = new Map(rules.categories.map((c) => [c.id, []]));
  for (const c of classes) classesOf.get(c.category)?.push(c);
  const detectOrder = [
    ...rules.categories.filter((c) => !isGenericCategory(c.id)),
    ...rules.categories.filter((c) => isGenericCategory(c.id)),
  ].map((c) => ({ id: c.id, match: matcherFor(c.keywords), classes: classesOf.get(c.id) }));
  const pins = new Map(rules.pins.map((p) => [p.medicine.toUpperCase(), p]));
  const result = { categoryRank, classesOf, detectOrder, pins };
  compiled.set(rules, result);
  return result;
}

const haystackOf = (item) =>
  [item.medicine_name, item.pharmacy_match, item.composition, item.drug_class]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

function categoryOf(item, haystack, c) {
  const stored = item.med_group && c.categoryRank.has(item.med_group) ? item.med_group : null;
  if (stored && !isGenericCategory(stored)) return stored;
  const detected = c.detectOrder.find(
    (cat) => cat.match?.test(haystack) || cat.classes.some((k) => k.match?.test(haystack)),
  );
  return detected?.id || stored || DEFAULT_CATEGORY;
}

export function rankOf(item, rules) {
  const c = compile(rules);
  const name = String(item.medicine_name || "").toUpperCase();
  const pin =
    c.pins.get(name) || (item.pharmacy_match && c.pins.get(item.pharmacy_match.toUpperCase()));
  const haystack = haystackOf(item);
  const category = pin?.category || categoryOf(item, haystack, c);
  const classes = c.classesOf.get(category) || [];
  const classIndex = classes.findIndex((k) => k.match?.test(haystack));
  return [
    item.change_type === "stopped" ? 1 : 0,
    c.categoryRank.get(category) ?? c.categoryRank.size,
    pin ? 0 : 1,
    pin ? pin.position : classIndex === -1 ? classes.length : classIndex,
    name,
  ];
}

const compareRanks = (a, b) => {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
};

export const sortByStandardOrder = (items, rules) =>
  items
    .map((item) => ({ item, rank: rankOf(item, rules) }))
    .sort((a, b) => compareRanks(a.rank, b.rank))
    .map((r) => r.item);

const renumber = (db, ids) =>
  db.query(
    `UPDATE giniflow_rx_items i
        SET sort_order = o.pos
       FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, pos)
      WHERE i.id = o.id AND i.sort_order IS DISTINCT FROM o.pos`,
    [ids],
  );

const orderOwner = (key, visitId) =>
  key.id
    ? { table: "giniflow_visit_consults", id: key.id }
    : { table: "giniflow_visits", id: visitId };

const setOrderManual = (db, owner, manual) =>
  db.query(`UPDATE ${owner.table} SET rx_order_manual = $2 WHERE id = $1`, [owner.id, manual]);

const itemsForOrdering = (db, visitId, key) =>
  db.query(
    `SELECT i.id, i.medicine_name, i.pharmacy_match, i.composition, i.drug_class,
            i.change_type, m.med_group
       FROM giniflow_rx_items i
       LEFT JOIN medications m ON m.id = i.source_medication_id
      WHERE i.visit_id = $1${key.only("i")}
      ORDER BY i.sort_order, i.created_at`,
    [visitId],
  );

export async function applyStandardOrder(db, visitId, { force = false } = {}) {
  if (!force && (await rxOrderManual(visitId, db))) return { applied: false };
  const key = await consultKeyToWrite(db, visitId);
  const [rules, { rows }] = await Promise.all([
    getRxOrderRules(),
    itemsForOrdering(db, visitId, key),
  ]);
  await renumber(
    db,
    sortByStandardOrder(rows, rules).map((r) => r.id),
  );
  return { applied: true };
}

export async function moveRxItem(itemId, { direction, toItemId } = {}, db = pool) {
  if (!toItemId && !["up", "down"].includes(direction)) throw httpError(400, "Choose up or down");
  return inTransaction(async (client) => {
    const { rows: found } = await client.query(
      `SELECT id, visit_id FROM giniflow_rx_items WHERE id = $1`,
      [itemId],
    );
    if (!found.length) throw httpError(404, "Row not found");
    const visitId = found[0].visit_id;
    await client.query(`SELECT id FROM giniflow_visits WHERE id = $1 FOR UPDATE`, [visitId]);
    const key = await consultKeyToWrite(client, visitId);
    const { rows } = await client.query(
      `SELECT id FROM giniflow_rx_items WHERE visit_id = $1${key.only()} ORDER BY sort_order, created_at`,
      [visitId],
    );
    const ids = rows.map((r) => r.id);
    const from = ids.indexOf(found[0].id);
    const to = toItemId ? ids.indexOf(toItemId) : direction === "up" ? from - 1 : from + 1;
    if (toItemId && to < 0) throw httpError(400, "That medicine is not on this prescription");
    if (to < 0 || to >= ids.length || to === from) return { visitId, moved: false };
    ids.splice(to, 0, ...ids.splice(from, 1));
    await renumber(client, ids);
    await setOrderManual(client, orderOwner(key, visitId), true);
    return { visitId, moved: true };
  }, db);
}

export async function resetRxOrder(visitId, db = pool) {
  return inTransaction(async (client) => {
    const key = await consultKeyToWrite(client, visitId);
    await setOrderManual(client, orderOwner(key, visitId), false);
    return applyStandardOrder(client, visitId, { force: true });
  }, db);
}

export async function rxOrderManual(visitId, db = pool) {
  const owner = orderOwner(await consultKey(db, visitId), visitId);
  const { rows } = await db.query(`SELECT rx_order_manual FROM ${owner.table} WHERE id = $1`, [
    owner.id,
  ]);
  return !!rows[0]?.rx_order_manual;
}

export const CHART_ORDER_SQL = "NULLIF(m.sort_order, 0) NULLS LAST, m.med_group NULLS LAST, m.name";

const chartKey = (name, pharmacyMatch) =>
  String(pharmacyMatch || name || "")
    .trim()
    .toUpperCase();

export async function orderChartMedicines(meds) {
  if (!meds.length || meds.some((m) => m.sort_order > 0)) return meds;
  return sortByStandardOrder(meds, await getRxOrderRules());
}

export async function saveChartOrder(db, patientId, items) {
  const visitId = items[0]?.visit_id;
  if (!visitId) return;
  const manual = await rxOrderManual(visitId, db);
  const keys = manual
    ? [
        ...new Set(
          items
            .filter((i) => i.change_type !== "stopped")
            .map((i) => chartKey(i.medicine_name, i.pharmacy_match))
            .filter(Boolean),
        ),
      ]
    : [];
  await db.query(
    `WITH wanted AS (
       SELECT m.id, COALESCE(o.pos, 0)::int AS pos
         FROM medications m
         LEFT JOIN unnest($2::text[]) WITH ORDINALITY AS o(key, pos)
           ON o.key = UPPER(BTRIM(COALESCE(m.pharmacy_match, m.name)))
        WHERE m.patient_id = $1 AND m.is_active = true AND m.external_doctor IS NULL)
     UPDATE medications m SET sort_order = w.pos
       FROM wanted w
      WHERE m.id = w.id AND m.sort_order IS DISTINCT FROM w.pos`,
    [patientId, keys],
  );
}

export async function adoptChartOrder(db, visitId, { force = false } = {}) {
  const key = await consultKeyToWrite(db, visitId);
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM giniflow_rx_items i
         JOIN medications m ON m.id = i.source_medication_id
        WHERE i.visit_id = $1${key.only("i")} AND m.sort_order > 0) AS arranged`,
    [visitId],
  );
  if (!rows[0].arranged) return applyStandardOrder(db, visitId, { force });
  await setOrderManual(db, orderOwner(key, visitId), true);
  return { applied: false, arranged: true };
}
