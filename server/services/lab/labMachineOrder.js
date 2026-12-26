import pool from "../../config/db.js";
import { httpError } from "../billing/transaction.js";
import { machineRouter } from "../labBridge/machines.js";

const KEY = "lab_machine_order";
const DEFAULT_CODES = ["biorad-d10", "sysmex-xn330", "cobas-c311", "cobas-e411"];

const placeIn = (list, value) => {
  const at = list.indexOf(value);
  return at < 0 ? list.length : at;
};

export async function getMachineOrder(db = pool) {
  const [{ rows: models }, { rows: saved }] = await Promise.all([
    db.query(`SELECT id, code, vendor, name FROM lab_analyzer_models WHERE is_active`),
    db.query(`SELECT value FROM app_kv WHERE key = $1`, [KEY]),
  ]);
  const chosen = Array.isArray(saved[0]?.value) ? saved[0].value : [];
  const machines = models
    .sort(
      (a, b) =>
        placeIn(chosen, a.id) - placeIn(chosen, b.id) ||
        placeIn(DEFAULT_CODES, a.code) - placeIn(DEFAULT_CODES, b.code) ||
        a.name.localeCompare(b.name),
    )
    .map(({ id, vendor, name }) => ({ modelId: id, vendor, name }));
  return { machines };
}

export async function saveMachineOrder(modelIds, actorId = null, db = pool) {
  const before = (await getMachineOrder(db)).machines.map((machine) => machine.modelId);
  const wanted = [...new Set(modelIds)];
  if (wanted.length !== before.length || wanted.some((id) => !before.includes(id))) {
    throw httpError(409, "The list of machines changed. Reload the page and set the order again");
  }
  await db.query(
    `WITH saved AS (
       INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
     )
     INSERT INTO audit_log (doctor_id, action, entity_type, details)
     VALUES ($3, 'update_lab_machine_order', 'settings', $4::jsonb)`,
    [KEY, JSON.stringify(wanted), actorId, JSON.stringify({ before, after: wanted })],
  );
  return getMachineOrder(db);
}

export async function sortByMachine(items, nameOf, db = pool) {
  if (items.length < 2) return items;
  const [{ machines }, router] = await Promise.all([
    getMachineOrder(db),
    machineRouter({ testNames: items.map(nameOf).filter(Boolean) }, db),
  ]);
  const order = machines.map((machine) => machine.modelId);
  const placeOf = (name) =>
    Math.min(
      order.length,
      ...(name ? router.route(name).modelIds : []).map((id) => placeIn(order, id)),
    );
  return items
    .map((item) => ({ item, name: nameOf(item) || "", place: placeOf(nameOf(item)) }))
    .sort((a, b) => a.place - b.place || !a.name - !b.name || a.name.localeCompare(b.name))
    .map(({ item }) => item);
}
