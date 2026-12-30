const heldVisits = new WeakMap();

export const visitIsHeld = (client, visitId) => heldVisits.get(client)?.has(visitId) === true;

export function holdVisit(client, visitId) {
  if (!heldVisits.has(client)) heldVisits.set(client, new Set());
  heldVisits.get(client).add(visitId);
}

export function releaseHeldVisits(client) {
  heldVisits.delete(client);
}

export async function lockVisit(client, visitId) {
  if (visitIsHeld(client, visitId)) return;
  await client.query(`SELECT id FROM giniflow_visits WHERE id = $1 FOR NO KEY UPDATE`, [visitId]);
}

export async function lockVisitOfBill(client, billId) {
  await client.query(
    `SELECT v.id FROM giniflow_visits v
      WHERE v.id = (SELECT b.visit_id FROM bills b WHERE b.id = $1)
        FOR NO KEY UPDATE OF v`,
    [billId],
  );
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
