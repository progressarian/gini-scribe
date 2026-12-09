import pool from "../../config/db.js";

const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

export const istDay = () => IST_DAY.format(new Date());

export const SWEPT_EVENT_SQL = (v) => `(
  SELECT COALESCE(
    (SELECT e.status FROM giniflow_visit_events e
      WHERE e.visit_id = ${v}.id
        AND NOT e.meta ? 'backfill'
        AND e.occurred_at >= (
          SELECT MAX(r.occurred_at) FROM giniflow_visit_events r
           WHERE r.visit_id = ${v}.id AND r.meta ? 'reopened_from'
        )
      ORDER BY e.occurred_at DESC LIMIT 1),
    swept.meta->>'from'
  )
    FROM giniflow_visit_events swept
   WHERE swept.visit_id = ${v}.id
     AND swept.meta ? 'backfill'
     AND swept.status = ${v}.current_status
   ORDER BY swept.occurred_at DESC LIMIT 1
)`;

const VISITS_AS_LEFT_SQL = `(
  SELECT left_at.*
    FROM giniflow_visits gv
    CROSS JOIN LATERAL jsonb_populate_record(
      gv,
      jsonb_build_object('current_status', COALESCE(${SWEPT_EVENT_SQL("gv")}, gv.current_status))
    ) left_at
   WHERE gv.visit_date = $1::date
)`;

export const visitsOn = (visitDate) =>
  visitDate && visitDate < istDay() ? VISITS_AS_LEFT_SQL : "giniflow_visits";

export async function reopenSweptVisit(visitId, { actorId = null, actorRole }, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT v.current_status, ${SWEPT_EVENT_SQL("v")} AS left_at
         FROM giniflow_visits v
        WHERE v.id = $1 AND v.visit_date < $2::date
        FOR UPDATE`,
      [visitId, istDay()],
    );
    const row = rows[0];
    if (!row?.left_at) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query(
      `UPDATE giniflow_visits SET current_status = $2, updated_at = NOW() WHERE id = $1`,
      [visitId, row.left_at],
    );
    await client.query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, actor_id, meta)
       VALUES ($1, $2, $3, $4, jsonb_build_object('reopened_from', $5::text, 'reason', 'past_day_update'))`,
      [visitId, row.left_at, actorRole, actorId, row.current_status],
    );
    await client.query("COMMIT");
    return { from: row.current_status, to: row.left_at };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
