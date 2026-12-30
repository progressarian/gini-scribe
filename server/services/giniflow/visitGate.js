const heldVisits = new WeakMap();
const lockedBills = new WeakMap();

export const visitIsHeld = (client, visitId) => heldVisits.get(client)?.has(visitId) === true;

export const heldVisitFacts = (client, visitId) => heldVisits.get(client)?.get(visitId) ?? null;

export function allowVisitHolds(client) {
  heldVisits.set(client, new Map());
  lockedBills.set(client, new Set());
}

export function holdVisit(client, visitId, facts = null) {
  if (!heldVisits.has(client)) return;
  heldVisits.get(client).set(visitId, facts ?? heldVisitFacts(client, visitId));
}

export function releaseHeldVisits(client) {
  heldVisits.delete(client);
  lockedBills.delete(client);
}

export function forgetVisitLocks(client) {
  if (heldVisits.has(client)) allowVisitHolds(client);
}

export const visitBillsAreLocked = (client, visitId) =>
  lockedBills.get(client)?.has(visitId) === true;

export function rememberVisitBillsLocked(client, visitId) {
  if (visitIsHeld(client, visitId)) lockedBills.get(client)?.add(visitId);
}

export async function lockVisit(client, visitId) {
  if (visitIsHeld(client, visitId)) return;
  const { rows } = await client.query(
    `SELECT id FROM giniflow_visits WHERE id = $1 FOR NO KEY UPDATE`,
    [visitId],
  );
  if (rows.length) holdVisit(client, rows[0].id);
}

export async function lockVisitOfBill(client, billId) {
  const { rows } = await client.query(
    `SELECT v.id FROM giniflow_visits v
      WHERE v.id = (SELECT b.visit_id FROM bills b WHERE b.id = $1)
        FOR NO KEY UPDATE OF v`,
    [billId],
  );
  if (rows.length) holdVisit(client, rows[0].id);
  return rows[0]?.id ?? null;
}

export async function lockVisitsOfBills(client, billIds) {
  await client.query(
    `SELECT v.id FROM giniflow_visits v
      WHERE v.id IN (SELECT b.visit_id FROM bills b WHERE b.id = ANY($1::uuid[]))
      ORDER BY v.id
        FOR NO KEY UPDATE OF v`,
    [billIds],
  );
}

export async function lockVisitOfOrder(client, orderId) {
  await client.query(
    `SELECT v.id FROM giniflow_visits v
      WHERE v.id = (SELECT o.visit_id FROM giniflow_lab_orders o WHERE o.id = $1)
        FOR NO KEY UPDATE OF v`,
    [orderId],
  );
}
