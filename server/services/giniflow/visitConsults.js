import pool from "../../config/db.js";
import { keepStartingMedicines } from "./consultMedicines.js";
import { readiness } from "../slots/readiness.js";
import { sqlKey } from "../../../shared/directConsult.js";
import { LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { FINAL_CONSULT_LINES_SQL } from "./labOnlyVisits.js";
import { CHAIN, CHIEF_WORK_STATUSES, TERMINAL_STATUSES } from "../../../shared/giniflowStatus.js";

const CONSULTS_READY_SQL = `(
  to_regclass('public.giniflow_visit_consults') IS NOT NULL
  AND to_regclass('public.giniflow_care_plans_visit_id_key') IS NULL)`;

export const consultsReady = readiness(`SELECT ${CONSULTS_READY_SQL} AS ok`);

const OPEN_STATUSES = [...CHAIN.slice(0, CHAIN.indexOf("doctor_done")), "blocked_reports"];

const CONSULT_TABLES = [
  "giniflow_rx_items",
  "giniflow_care_plans",
  "giniflow_sd_notes",
  "giniflow_plan_suggestions",
  "giniflow_rx_proposals",
  "giniflow_interaction_acks",
  "giniflow_consult_rx_items",
];

const CHIEF = "COALESCE(cd.chief_step, FALSE)";
const CONSULTANT = `NOT ${CHIEF}`;

const PAID_LINES_SQL = FINAL_CONSULT_LINES_SQL(`'${LAB_ONLY_DOCTOR}'`);

const PAID_BOTH_SQL = (v) => `(
  SELECT count(DISTINCT COALESCE(d.chief_step, FALSE)) = 2
    FROM ${PAID_LINES_SQL}
   WHERE b.visit_id = ${v}.id
     AND NOT EXISTS (SELECT 1 FROM consultant_changes cc
                      WHERE cc.visit_id = ${v}.id AND cc.status = 'pending'))`;

const PAID_DOCTOR_SQL = (v, doctorId) => `(
  ${PAID_BOTH_SQL(v)}
  AND EXISTS (SELECT 1 FROM ${PAID_LINES_SQL}
               WHERE b.visit_id = ${v}.id AND d.id = ${doctorId}))`;

const bookedSql = (v, who) => `
  SELECT seen.* FROM (
    SELECT cd.id AS doctor_id, cd.name AS doctor_full_name,
           COALESCE(cd.short_name, cd.name) AS doctor_name, ca.id AS appointment_id,
           COALESCE(cd.direct_consult, FALSE) AS direct_consult
      FROM appointments ca
      JOIN doctors cd
        ON ${sqlKey("cd.name")} = ${sqlKey("ca.doctor_name")}
       AND cd.role = 'consultant'
       AND COALESCE(cd.is_active, TRUE)
       AND ${sqlKey("cd.name")} NOT IN ('', ${sqlKey(`'${LAB_ONLY_DOCTOR}'`)})
     WHERE ca.patient_id = ${v}.patient_id AND ca.appointment_date = ${v}.visit_date
       AND ca.status NOT IN ('cancelled', 'no_show')
       AND ${who}
    UNION ALL
    SELECT cd.id, cd.name, COALESCE(cd.short_name, cd.name), NULL::int,
           COALESCE(cd.direct_consult, FALSE)
      FROM ${PAID_LINES_SQL}
      JOIN doctors cd ON cd.id = d.id
     WHERE b.visit_id = ${v}.id
       AND ${who}
       AND ${PAID_BOTH_SQL(v)}
  ) seen
   ORDER BY seen.appointment_id IS NULL, seen.direct_consult, seen.appointment_id DESC
   LIMIT 1`;

const leftWithSql = (v, who, cancelled) =>
  `(EXISTS (${bookedSql(v, who)}) AND NOT EXISTS (${bookedSql(v, cancelled)}))`;

export const twoConsultSql = (v) => `(
  ${CONSULTS_READY_SQL}
  AND EXISTS (${bookedSql(v, CHIEF)})
  AND EXISTS (${bookedSql(v, CONSULTANT)})
  AND NOT EXISTS (SELECT 1 FROM flow_visit_types ot
                   WHERE ot.id = ${v}.visit_type_id AND ot.for_online))`;

export const echoDoctorConsultsSql = (v) => `(
  ${twoConsultSql(v)}
  AND NOT EXISTS (${bookedSql(v, `${CONSULTANT} AND NOT COALESCE(cd.direct_consult, FALSE)`)}))`;

export async function bookedConsultant(db, visitId) {
  const { rows } = await db.query(
    `SELECT sd.doctor_id AS id, sd.doctor_name AS name
       FROM giniflow_visits v CROSS JOIN LATERAL (${bookedSql("v", CONSULTANT)}) sd
      WHERE v.id = $1`,
    [visitId],
  );
  return rows[0] ?? null;
}

export async function consultPair(db, visitId) {
  const { rows } = await db.query(
    `SELECT chief.doctor_id AS chief_id, chief.doctor_name AS chief_name,
            chief.appointment_id AS chief_appointment_id,
            sd.doctor_id AS sd_id, sd.doctor_name AS sd_name,
            sd.doctor_full_name AS sd_full_name, sd.appointment_id AS sd_appointment_id
       FROM giniflow_visits v
       CROSS JOIN LATERAL (${bookedSql("v", CHIEF)}) chief
       CROSS JOIN LATERAL (${bookedSql("v", CONSULTANT)}) sd
      WHERE v.id = $1 AND ${twoConsultSql("v")}`,
    [visitId],
  );
  return rows[0] ?? null;
}

const scopeOf = ({ day, visitId }) =>
  visitId
    ? { where: "v.id = $2::uuid", value: visitId }
    : { where: "v.visit_date = $2::date", value: day };

const EDITED_BY_DOCTOR = {
  giniflow_rx_items: "(used.change_type <> 'continued' OR used.updated_at <> used.created_at)",
};

const noDrafts = (consult, counts = {}) =>
  CONSULT_TABLES.map(
    (table) =>
      `NOT EXISTS (SELECT 1 FROM ${table} used
                    WHERE used.visit_id = ${consult}.visit_id AND used.consult_id = ${consult}.id
                      AND ${counts[table] || "TRUE"})`,
  ).join(" AND ");

const ONE_PER_CONSULT = {
  giniflow_care_plans: "TRUE",
  giniflow_sd_notes: "TRUE",
  giniflow_plan_suggestions: "o.field = t.field",
  giniflow_interaction_acks: "o.rule_key = t.rule_key",
};

async function adoptDrafts(db, { where, value }) {
  for (const table of CONSULT_TABLES.filter((name) => name !== "giniflow_consult_rx_items")) {
    const taken = ONE_PER_CONSULT[table];
    await db.query(
      `UPDATE ${table} t SET consult_id = c.id
         FROM giniflow_visits v
         JOIN giniflow_visit_consults c ON c.visit_id = v.id
        WHERE t.visit_id = v.id AND t.consult_id IS NULL
          AND ${where.replace("$2", "$1")}
          AND EXISTS (SELECT 1 FROM giniflow_visit_consults o
                       WHERE o.visit_id = v.id AND o.side <> c.side)
          AND c.side = CASE WHEN EXISTS (SELECT 1 FROM giniflow_visit_events e
                                          WHERE e.visit_id = v.id AND e.status = 'with_doctor')
                            THEN 'sd' ELSE 'chief' END
          ${taken ? `AND NOT EXISTS (SELECT 1 FROM ${table} o WHERE o.visit_id = t.visit_id AND o.consult_id = c.id AND ${taken})` : ""}`,
      [value],
    );
  }
}

async function releaseMovedBookings(db, { where, value }) {
  await db.query(
    `UPDATE giniflow_visit_consults c SET appointment_id = NULL, updated_at = NOW()
       FROM giniflow_visits held, appointments a
      WHERE held.id = c.visit_id AND a.id = c.appointment_id
        AND (held.visit_date <> a.appointment_date OR held.merged_into_visit_id IS NOT NULL)
        AND EXISTS (SELECT 1 FROM giniflow_visits v
                     WHERE ${where.replace("$2", "$1")} AND v.id <> held.id
                       AND v.patient_id = a.patient_id AND v.visit_date = a.appointment_date)`,
    [value],
  );
}

export async function syncConsults({ day = null, visitId = null }, db = pool) {
  const { where, value } = scopeOf({ day, visitId });
  const removed = await db.query(
    `WITH removed AS (
     DELETE FROM giniflow_visit_consults c
      USING giniflow_visits v
      WHERE v.id = c.visit_id AND ${where}
        AND v.current_status = ANY($1::text[])
        AND NOT ${twoConsultSql("v")}
        AND NOT EXISTS (SELECT 1 FROM giniflow_visit_consults o
                         WHERE o.visit_id = v.id AND o.status <> 'waiting')
        AND ${noDrafts("c")}
      RETURNING c.visit_id, c.side),
     cancelled AS (
       UPDATE giniflow_visit_steps s SET status = 'skipped'
         FROM removed r JOIN giniflow_visits v ON v.id = r.visit_id
        WHERE s.visit_id = r.visit_id AND s.status IN ('pending', 'in_progress')
          AND ((r.side = 'chief' AND s.chain_status = ANY($3::text[])
                AND ${leftWithSql("v", CONSULTANT, CHIEF)})
            OR (r.side = 'sd' AND s.chain_status = ANY($4::text[])
                AND ${leftWithSql("v", CHIEF, CONSULTANT)})))
     SELECT visit_id FROM removed`,
    [OPEN_STATUSES, value, SIDE_STATUSES.chief, SIDE_STATUSES.sd],
  );
  await releaseMovedBookings(db, { where, value });
  const saved = await db.query(
    `INSERT INTO giniflow_visit_consults (visit_id, side, doctor_id, appointment_id)
     SELECT v.id, s.side, s.doctor_id, s.appointment_id
       FROM giniflow_visits v
       CROSS JOIN LATERAL (${bookedSql("v", CHIEF)}) chief
       CROSS JOIN LATERAL (${bookedSql("v", CONSULTANT)}) sd
       CROSS JOIN LATERAL (VALUES ('chief', chief.doctor_id, chief.appointment_id),
                                  ('sd', sd.doctor_id, sd.appointment_id))
             AS s(side, doctor_id, appointment_id)
      WHERE ${where}
        AND v.current_status = ANY($1::text[])
        AND v.merged_into_visit_id IS NULL
        AND ${twoConsultSql("v")}
     ON CONFLICT (visit_id, side) DO UPDATE
        SET doctor_id = EXCLUDED.doctor_id, appointment_id = EXCLUDED.appointment_id,
            updated_at = NOW()
      WHERE giniflow_visit_consults.status = 'waiting'
        AND (giniflow_visit_consults.doctor_id, giniflow_visit_consults.appointment_id)
            IS DISTINCT FROM (EXCLUDED.doctor_id, EXCLUDED.appointment_id)
        AND ${noDrafts("giniflow_visit_consults")}`,
    [OPEN_STATUSES, value],
  );
  if (saved.rowCount) await adoptDrafts(db, { where, value });
  return { saved: saved.rowCount, removed: removed.rowCount };
}

export async function syncConsultsSafely(scope, db = pool) {
  try {
    if (!(await consultsReady(db))) return { saved: 0, removed: 0 };
    return await syncConsults(scope, db);
  } catch (e) {
    console.error(`giniflow visit consults ${scope.visitId || scope.day}: ${e.message}`);
    if (!scope.day) return { saved: 0, removed: 0 };
    return syncEachVisit(db, scope.day);
  }
}

async function syncEachVisit(db, day) {
  const total = { saved: 0, removed: 0 };
  for (const visitId of await openPairVisits(db, day, { planned: false }).catch(() => [])) {
    const { saved, removed } = await syncConsultsSafely({ visitId }, db);
    total.saved += saved;
    total.removed += removed;
  }
  return total;
}

export async function paidForOtherSide(db, { visitId, doctorId, billId }) {
  if (!(await consultsReady(db))) return false;
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM ${PAID_LINES_SQL}
         JOIN doctors picked ON picked.id = $2
         JOIN giniflow_visits v ON v.id = b.visit_id
        WHERE b.visit_id = $1 AND b.id <> $3
          AND COALESCE(d.chief_step, FALSE) <> COALESCE(picked.chief_step, FALSE)
          AND NOT EXISTS (SELECT 1 FROM flow_visit_types ot
                           WHERE ot.id = v.visit_type_id AND ot.for_online)
          AND NOT EXISTS (SELECT 1 FROM consultant_changes cc
                           WHERE cc.visit_id = v.id AND cc.status = 'pending')) AS paid`,
    [visitId, doctorId, billId],
  );
  return rows[0].paid;
}

export async function beforeDoctorsFinish(db, visitId) {
  const { rows } = await db.query(
    `SELECT current_status = ANY($2::text[]) AND merged_into_visit_id IS NULL AS open
       FROM giniflow_visits WHERE id = $1`,
    [visitId, OPEN_STATUSES],
  );
  return Boolean(rows[0]?.open);
}

export async function openPairVisits(db, day, { planned = true } = {}) {
  const { rows } = await db.query(
    `SELECT v.id FROM giniflow_visits v
      WHERE v.visit_date = $1::date AND v.current_status = ANY($2::text[])
        AND v.merged_into_visit_id IS NULL
        AND (NOT $3::boolean
             OR EXISTS (SELECT 1 FROM giniflow_visit_steps s WHERE s.visit_id = v.id))
        AND ${twoConsultSql("v")}`,
    [day, OPEN_STATUSES, planned],
  );
  return rows.map((r) => r.id);
}

export const clearEchoReferrals = (db, day) =>
  db.query(
    `UPDATE giniflow_visits v SET echo_referral = FALSE, updated_at = NOW()
      WHERE v.visit_date = $1::date AND v.echo_referral AND v.echo_handed_over_at IS NULL
        AND v.current_status = ANY($2::text[])
        AND ${echoDoctorConsultsSql("v")}`,
    [day, OPEN_STATUSES],
  );

const ROOM_SIDE = { with_sd: "chief", with_doctor: "sd" };
const QUEUE_OF = { chief: "sd_pending", sd: "ready_for_doctor" };
const FINISHED_AS = { chief: "ready_for_doctor", sd: "doctor_done" };
const WAITING_STATUSES = ["vitals_done", "sd_pending", "ready_for_doctor"];
const DOCTOR_DONE = CHAIN.indexOf("doctor_done");

const pastDoctors = (status) => CHAIN.indexOf(status) >= DOCTOR_DONE;

const onlyStopLeftSql = (kept, dropped) => `(
  EXISTS (SELECT 1 FROM giniflow_visit_steps k
           WHERE k.visit_id = v.id AND k.chain_status = '${kept}' AND k.status = 'pending')
  AND EXISTS (SELECT 1 FROM giniflow_visit_steps x
               WHERE x.visit_id = v.id AND x.chain_status = '${dropped}')
  AND NOT EXISTS (SELECT 1 FROM giniflow_visit_steps x
                   WHERE x.visit_id = v.id AND x.chain_status = '${dropped}'
                     AND x.status <> 'skipped'))`;

const refuse = (message) => Object.assign(new Error(message), { status: 409 });

export const otherSide = (side) => (side === "chief" ? "sd" : "chief");

export const SIDE_STATUSES = {
  chief: ["sd_pending", "with_sd"],
  sd: ["ready_for_doctor", "with_doctor"],
};

export async function consultsForVisits(db, visitIds) {
  const pairs = new Map();
  if (!visitIds.length || !(await consultsReady(db))) return pairs;
  const { rows } = await db.query(
    `SELECT c.id, c.visit_id, c.side, c.doctor_id, c.appointment_id, c.status,
            c.consultation_id, c.finalized_by, c.finalized_source, c.editing_by, c.editing_since,
            c.amended_at,
            (SELECT COALESCE(e.short_name, e.name) FROM doctors e WHERE e.id = c.editing_by)
              AS editing_name,
            COALESCE(d.short_name, d.name) AS doctor_name, d.name AS doctor_full_name,
            COALESCE(d.direct_consult, FALSE) AS direct_consult
       FROM giniflow_visit_consults c
       JOIN doctors d ON d.id = c.doctor_id
      WHERE c.visit_id = ANY($1::uuid[])`,
    [visitIds],
  );
  for (const row of rows) {
    pairs.set(row.visit_id, { ...pairs.get(row.visit_id), [row.side]: row });
  }
  for (const [visitId, pair] of pairs) {
    if (!pair.chief || !pair.sd) pairs.delete(visitId);
  }
  return pairs;
}

export const consultsOf = async (db, visitId) =>
  (await consultsForVisits(db, [visitId])).get(visitId) ?? null;

export const unfinishedSides = (pair) =>
  ["chief", "sd"].filter((side) => pair && pair[side].status !== "done");

export const chiefMayWork = (visitStatus, pair) =>
  CHIEF_WORK_STATUSES.includes(visitStatus) && pair?.chief.status !== "done";

export function statusForSide(status, pair, side) {
  if (!pair || pastDoctors(status)) return status;
  if (pair[side].status === "done") return FINISHED_AS[side];
  return WAITING_STATUSES.includes(status) ? QUEUE_OF[side] : status;
}

export function otherDoctorNote(status, pair, side) {
  if (!pair || pastDoctors(status)) return null;
  const other = pair[otherSide(side)];
  if (other.status === "done") return null;
  if (ROOM_SIDE[status] === otherSide(side)) return `With ${other.doctor_name}`;
  return pair[side].status === "done" ? `Done — ${other.doctor_name} next` : null;
}

export function assertSideMayStart(status, pair, side) {
  if (!pair) return;
  const other = pair[otherSide(side)];
  if (pair[side].status === "done" && !pastDoctors(status))
    throw refuse(
      `${pair[side].doctor_name} has already finished with this patient — ${other.doctor_name} sees them next`,
    );
  if (ROOM_SIDE[status] === otherSide(side) && other.status !== "done")
    throw refuse(`This patient is with ${other.doctor_name} now — wait until they finish`);
}

export async function assertConsultsAllow(client, visitId, fromStatus, toStatus) {
  const room = ROOM_SIDE[toStatus];
  const leaving =
    pastDoctors(toStatus) && !TERMINAL_STATUSES.includes(toStatus) && !pastDoctors(fromStatus);
  if (!room && !leaving) return;
  const pair = await consultsOf(client, visitId);
  const waiting = unfinishedSides(pair);
  if (!waiting.length) return;
  if (room && !waiting.includes(room)) assertSideMayStart(fromStatus, pair, room);
  if (leaving) {
    const names = waiting.map((side) => pair[side].doctor_name).join(" and ");
    throw refuse(`${names} still has to finish with this patient before they go for prescription`);
  }
}

export async function trackConsultRoom(client, visitId, status) {
  if (!(await consultsReady(client))) return;
  const room = ROOM_SIDE[status] ?? null;
  await client.query(
    `UPDATE giniflow_visit_consults SET status = 'waiting', updated_at = NOW()
      WHERE visit_id = $1 AND status = 'in_room' AND side IS DISTINCT FROM $2`,
    [visitId, room],
  );
  if (!room) return;
  await keepStartingMedicines(client, visitId);
  await client.query(
    `UPDATE giniflow_visit_consults
        SET status = 'in_room', started_at = COALESCE(started_at, NOW()), updated_at = NOW()
      WHERE visit_id = $1 AND side = $2 AND status = 'waiting'`,
    [visitId, room],
  );
}

export async function unfinishedStatuses(client, visitId) {
  return unfinishedSides(await consultsOf(client, visitId)).flatMap((side) => SIDE_STATUSES[side]);
}

export async function markConsultDone(client, consult, { actorId, source, consultationId }) {
  await keepStartingMedicines(client, consult.visit_id);
  await client.query(
    `UPDATE giniflow_visit_consults
        SET status = 'done', finalized_at = NOW(), finalized_by = $2, finalized_source = $3,
            consultation_id = COALESCE($4, consultation_id),
            started_at = COALESCE(started_at, NOW()), updated_at = NOW()
      WHERE id = $1`,
    [consult.id, actorId, source, consultationId],
  );
  await client.query(
    `UPDATE giniflow_visit_steps
        SET status = 'done', started_at = COALESCE(started_at, NOW()),
            completed_at = COALESCE(completed_at, NOW())
      WHERE visit_id = $1 AND chain_status = ANY($2::text[])
        AND status IN ('pending', 'in_progress')`,
    [consult.visit_id, SIDE_STATUSES[consult.side]],
  );
}

export async function adoptAllDrafts(client, consult) {
  for (const table of CONSULT_TABLES.filter((name) => name !== "giniflow_consult_rx_items")) {
    await client.query(
      `UPDATE ${table} SET consult_id = $2 WHERE visit_id = $1 AND consult_id IS NULL`,
      [consult.visit_id, consult.id],
    );
  }
}

export async function openConsults(client, visitId, pair) {
  await client.query(
    `INSERT INTO giniflow_visit_consults (visit_id, side, doctor_id, appointment_id)
     VALUES ($1, 'chief', $2, $3), ($1, 'sd', $4, $5)
     ON CONFLICT (visit_id, side) DO NOTHING`,
    [visitId, pair.chief_id, pair.chief_appointment_id, pair.sd_id, pair.sd_appointment_id],
  );
}

export async function visitsLeftByADoctor(db, day) {
  if (!(await consultsReady(db))) return [];
  const { rows } = await db.query(
    `SELECT v.id, v.current_status FROM giniflow_visits v
      WHERE v.visit_date = $1::date AND v.merged_into_visit_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM giniflow_visit_consults c WHERE c.visit_id = v.id)
        AND ((v.current_status IN ('vitals_done', 'sd_pending')
              AND ${onlyStopLeftSql("with_doctor", "with_sd")}
              AND ${leftWithSql("v", CONSULTANT, CHIEF)})
          OR (v.current_status = 'ready_for_doctor'
              AND ${onlyStopLeftSql("with_sd", "with_doctor")}
              AND ${leftWithSql("v", CHIEF, CONSULTANT)}))`,
    [day],
  );
  return rows;
}

export async function droppedConsults(db, day) {
  if (!(await consultsReady(db))) return [];
  const { rows } = await db.query(
    `SELECT c.id, c.visit_id, c.side, c.doctor_id
       FROM giniflow_visit_consults c
       JOIN giniflow_visits v ON v.id = c.visit_id
       LEFT JOIN appointments a ON a.id = c.appointment_id
      WHERE v.visit_date = $1::date AND v.current_status = ANY($2::text[])
        AND c.status = 'waiting'
        AND (a.id IS NULL OR a.status IN ('cancelled', 'no_show'))
        AND NOT ${PAID_DOCTOR_SQL("v", "c.doctor_id")}
        AND EXISTS (SELECT 1 FROM giniflow_visit_consults o
                     WHERE o.visit_id = c.visit_id AND o.status = 'done')
        AND ${noDrafts("c", EDITED_BY_DOCTOR)}`,
    [day, OPEN_STATUSES],
  );
  return rows;
}

export async function dropConsult(client, consult) {
  await client.query(
    `UPDATE giniflow_visit_steps SET status = 'skipped'
      WHERE visit_id = $1 AND chain_status = ANY($2::text[])
        AND status IN ('pending', 'in_progress')`,
    [consult.visit_id, SIDE_STATUSES[consult.side]],
  );
  await client.query(`DELETE FROM giniflow_rx_items WHERE consult_id = $1`, [consult.id]);
  await client.query(`DELETE FROM giniflow_visit_consults WHERE id = $1`, [consult.id]);
}
