import pool from "../../config/db.js";

export async function recordHeartbeat(bridgeId, beat, db = pool) {
  const { rows } = await db.query(
    `UPDATE lab_bridges
        SET last_heartbeat_at = now(), version = $2, supported_drivers = $3, heartbeat = $4
      WHERE id = $1
      RETURNING config_version`,
    [
      bridgeId,
      beat.version,
      beat.drivers,
      {
        configVersion: beat.configVersion,
        outbox: beat.outbox ?? null,
        takesOrders: beat.takesOrders,
        contact: Object.fromEntries(
          beat.analyzers.map((a) => [a.id, { state: a.contact, heardAt: a.heardAt }]),
        ),
        discarded: Object.fromEntries(beat.analyzers.map((a) => [a.id, a.discarded])),
      },
    ],
  );
  if (beat.analyzers.length) {
    await db.query(
      `UPDATE lab_analyzers a
          SET link_state = x.link_state,
              last_seen_at = COALESCE(x.last_message_at, a.last_seen_at)
         FROM jsonb_to_recordset($2::jsonb) AS x(id int, link_state text, last_message_at timestamptz)
        WHERE a.id = x.id AND a.bridge_id = $1`,
      [
        bridgeId,
        JSON.stringify(
          beat.analyzers.map((a) => ({
            id: a.id,
            link_state: a.linkState,
            last_message_at: a.lastMessageAt ?? null,
          })),
        ),
      ],
    );
  }
  return { configVersion: rows[0].config_version };
}
