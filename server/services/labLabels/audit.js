export const writeLabAudit = (client, { actorId, entity, entityId, action, before, after }) =>
  client.query(
    `INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after, actor_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [entity, String(entityId), action, before ?? null, after ?? null, actorId ?? null],
  );

export function assertFresh(row, expectedUpdatedAt) {
  if (!expectedUpdatedAt) return false;
  return new Date(row.updated_at).getTime() === new Date(expectedUpdatedAt).getTime();
}
