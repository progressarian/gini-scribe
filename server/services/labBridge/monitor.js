import pool from "../../config/db.js";
import { raiseNotification, resolveNotificationsLike } from "../notifications.js";
import { CAPABILITIES as CAP } from "../../../shared/permissions.js";

const KEY_PREFIX = "lab-bridge:";
const OFFLINE_AFTER = "5 minutes";
const REVIEW_WAIT = "30 minutes";
const SETUP_LINK = "/settings/lab-analyzers";
const REVIEW_LINK = "/giniflow/station/lab?view=analyzer";

export async function monitorBridges(db = pool) {
  const { rows: bridges } = await db.query(
    `SELECT b.id, b.name, b.last_heartbeat_at,
            b.last_heartbeat_at IS NULL OR b.last_heartbeat_at < now() - $1::interval AS offline,
            COALESCE((b.heartbeat->'outbox'->>'dead')::int, 0) AS dead,
            string_agg(a.name, ', ' ORDER BY a.name) AS analyzers
       FROM lab_bridges b
       JOIN lab_analyzers a ON a.bridge_id = b.id AND a.is_active AND a.mode <> 'off'
      WHERE b.is_active
      GROUP BY b.id`,
    [OFFLINE_AFTER],
  );
  const keep = [];
  for (const bridge of bridges) {
    if (bridge.offline) {
      const key = `${KEY_PREFIX}offline:${bridge.id}`;
      keep.push(key);
      await raiseNotification(db, {
        kind: "lab_bridge_offline",
        severity: "critical",
        capability: CAP.LAB_ANALYZER_CONFIG,
        title: `${bridge.name} is not talking to Scribe`,
        body: bridge.last_heartbeat_at
          ? `No contact for over 5 minutes. Results from ${bridge.analyzers} are not arriving. Check the lab PC is on and online.`
          : `It has never connected. Results from ${bridge.analyzers} will not arrive until the bridge is set up with its key.`,
        link: SETUP_LINK,
        entityType: "lab_bridge",
        entityId: bridge.id,
        dedupeKey: key,
      });
    }
    if (bridge.dead > 0) {
      const key = `${KEY_PREFIX}unsent:${bridge.id}`;
      keep.push(key);
      await raiseNotification(db, {
        kind: "lab_bridge_unsent",
        severity: "warning",
        capability: CAP.LAB_ANALYZER_CONFIG,
        title: `${bridge.name} holds ${bridge.dead} result${bridge.dead === 1 ? "" : "s"} it could not send`,
        body: "Scribe refused them. They are kept on the lab PC; check the bridge log for the reason.",
        link: SETUP_LINK,
        entityType: "lab_bridge",
        entityId: bridge.id,
        dedupeKey: key,
      });
    }
  }
  const { rows: waiting } = await db.query(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE is_critical)::int AS critical
       FROM lab_analyzer_results
      WHERE status IN ('pending', 'unmatched') AND created_at < now() - $1::interval`,
    [REVIEW_WAIT],
  );
  if (waiting[0].n) {
    const key = `${KEY_PREFIX}waiting`;
    keep.push(key);
    await raiseNotification(db, {
      kind: "lab_analyzer_waiting",
      severity: waiting[0].critical ? "critical" : "warning",
      capability: CAP.LAB_ANALYZER_REVIEW,
      title: `${waiting[0].n} analyzer result${waiting[0].n === 1 ? "" : "s"} waiting over 30 minutes`,
      body: waiting[0].critical
        ? `${waiting[0].critical} of them ${waiting[0].critical === 1 ? "is" : "are"} critical. Review them in the lab station.`
        : "Review them in the lab station so they reach the patient's record.",
      link: REVIEW_LINK,
      dedupeKey: key,
    });
  }
  const resolved = await resolveNotificationsLike(db, KEY_PREFIX, keep);
  return { bridges: bridges.length, raised: keep.length, resolved };
}
