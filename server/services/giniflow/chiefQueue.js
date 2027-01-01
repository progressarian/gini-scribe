import pool from "../../config/db.js";
import { istToday } from "../../schemas/opdSummary.js";
import { STATUS_LABEL } from "../../../shared/giniflowStatus.js";
import {
  IN_BUILDING_STATUSES,
  QUEUE_SIGNAL,
  QUEUE_STAGES,
  orderQueue,
  placeBefore,
} from "../../../shared/chiefQueue.js";
import { FIRST_CHECK_IN_SQL } from "./stepSql.js";
import {
  APPOINTMENT_ARRIVED_AT_SQL,
  LAB_ONLY_DOCTOR,
  awaitsAppointmentArrivalSql,
  labOnlyPredicate,
} from "./labOnlyVisits.js";
import { patientAgeSql } from "../patientAgeSql.js";
import { publish } from "./eventHub.js";
import { setToken } from "./token.js";

export class QueueScreenError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.name = "QueueScreenError";
    this.status = status;
  }
}

const CHIEF_SQL = `
  SELECT name FROM doctors WHERE is_chief AND COALESCE(is_active, TRUE) ORDER BY id LIMIT 1`;

const MANUAL_TOKEN_KEY = "chief_queue_current_token";

const QUEUE_SQL = `
  SELECT v.id, v.current_status, v.token_no, v.rx_mo_id, p.name, p.file_no, p.sex,
         ${patientAgeSql("p")} AS age,
         COALESCE(mo.name, mo.short_name) AS mo_name,
         COALESCE(${APPOINTMENT_ARRIVED_AT_SQL("v")}, ${FIRST_CHECK_IN_SQL("v")}) AS arrived_at,
         COALESCE(q.stage, 'waiting') AS stage,
         q.stage_at,
         fresh.ok AS placed,
         q.position,
         q.moved
    FROM giniflow_visits v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors mo ON mo.id = v.rx_mo_id
    LEFT JOIN giniflow_chief_queue q ON q.visit_id = v.id
    CROSS JOIN LATERAL (
      SELECT q.position IS NOT NULL
             AND (v.token_set_at IS NULL OR v.token_set_at <= q.positioned_at) AS ok
    ) fresh
   WHERE v.visit_date = $1::date
     AND v.current_status = ANY($2::text[])
     AND v.merged_into_visit_id IS NULL
     AND NOT COALESCE(p.is_blocked, FALSE)
     AND (EXISTS (SELECT 1 FROM doctors chief
                   WHERE chief.id = v.assigned_doctor_id AND chief.is_chief)
          OR EXISTS (SELECT 1 FROM giniflow_visit_consults c
                       JOIN doctors chief ON chief.id = c.doctor_id AND chief.is_chief
                      WHERE c.visit_id = v.id AND c.side = 'chief'))
     AND NOT EXISTS (SELECT 1 FROM flow_visit_types t
                      WHERE t.id = v.visit_type_id AND t.for_online)
     AND NOT ${labOnlyPredicate("v", "$3")}
     AND NOT ${awaitsAppointmentArrivalSql("v", "$3")}
   ORDER BY arrived_at NULLS LAST, v.id`;

const iso = (value) => (value ? new Date(value).toISOString() : null);

const toRow = (r) => ({
  visitId: r.id,
  token: r.token_no,
  name: r.name,
  fileNo: r.file_no,
  sex: r.sex,
  age: r.age,
  moId: r.rx_mo_id,
  moName: r.mo_name || null,
  arrivedAt: iso(r.arrived_at),
  floorStatus: STATUS_LABEL[r.current_status] || r.current_status,
  stage: QUEUE_STAGES.includes(r.stage) ? r.stage : "done",
  stageAt: iso(r.stage_at),
  position: r.placed ? r.position : null,
  moved: !!(r.placed && r.moved),
});

const loadRows = async (db, date) =>
  (await db.query(QUEUE_SQL, [date, IN_BUILDING_STATUSES, LAB_ONLY_DOCTOR])).rows.map(toRow);

const loadManualToken = async (db, date) => {
  const { rows } = await db.query(`SELECT value FROM app_kv WHERE key = $1`, [MANUAL_TOKEN_KEY]);
  const saved = rows[0]?.value;
  return saved?.date === date ? saved.token : null;
};

const clearManualToken = (db) => db.query(`DELETE FROM app_kv WHERE key = $1`, [MANUAL_TOKEN_KEY]);

const byStageTime = (a, b) => new Date(a.stageAt) - new Date(b.stageAt);

const inStage = (rows, stage) => rows.filter((r) => r.stage === stage);

const waitingInOrder = (rows) => orderQueue(inStage(rows, "waiting"));

const forScreen = ({ visitId, token, name, fileNo, sex, moName }) => ({
  visitId,
  token,
  name,
  fileNo,
  sex,
  moName,
});

const forManager = ({ position, ...row }) => row;

async function loadQueue(db, shape) {
  const date = istToday();
  const [chief, rows, manualToken] = await Promise.all([
    db.query(CHIEF_SQL),
    loadRows(db, date),
    loadManualToken(db, date),
  ]);
  return {
    date,
    doctorName: chief.rows[0]?.name ?? null,
    manualToken,
    waiting: waitingInOrder(rows).map(shape),
    withDoctor: inStage(rows, "with_doctor").sort(byStageTime).map(shape),
    done: inStage(rows, "done").sort(byStageTime).reverse().map(shape),
  };
}

export async function getQueueScreen(db = pool) {
  const { done, ...screen } = await loadQueue(db, forScreen);
  return screen;
}

export const getQueueManager = (db = pool) => loadQueue(db, forManager);

const audit = (client, actorId, action, details) =>
  client.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, details)
     VALUES ($1, $2, 'giniflow_visit', $3)`,
    [actorId, action, JSON.stringify(details)],
  );

const requireInQueue = (rows, visitId) => {
  const row = rows.find((r) => r.visitId === visitId);
  if (!row)
    throw new QueueScreenError(
      "This patient is no longer in the doctor's queue. The list has been refreshed.",
    );
  return row;
};

export async function setQueueToken(visitId, token, actorId, db = pool) {
  const row = requireInQueue(await loadRows(db, istToday()), visitId);
  const result = await setToken(visitId, token, actorId, db, { inChiefQueue: true });
  if (row.stage === "with_doctor") {
    await clearManualToken(db);
    publish({ kind: QUEUE_SIGNAL, visitId });
  }
  return result;
}

async function changeQueue(db, visitId, work) {
  const date = istToday();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('giniflow_chief_queue'))`);
    const rows = await loadRows(client, date);
    const row = visitId ? requireInQueue(rows, visitId) : null;
    const result = await work(client, rows, row, date);
    await client.query("COMMIT");
    publish({ kind: QUEUE_SIGNAL, visitId, date });
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

const setStageRow = (client, visitId, stage, actorId) =>
  client.query(
    `INSERT INTO giniflow_chief_queue (visit_id, stage, updated_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (visit_id) DO UPDATE
        SET stage = EXCLUDED.stage, stage_at = NOW(), position = NULL, moved = FALSE,
            positioned_at = NULL, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [visitId, stage, actorId],
  );

export const setQueueStage = (visitId, stage, actorId, db = pool) =>
  changeQueue(db, visitId, async (client, _rows, row, date) => {
    if (row.stage !== stage) {
      await setStageRow(client, visitId, stage, actorId);
      if ([row.stage, stage].includes("with_doctor")) await clearManualToken(client);
      await audit(client, actorId, "chief_queue_stage", {
        visitId,
        visitDate: date,
        from: row.stage,
        to: stage,
      });
    }
    return { visitId, stage, previousStage: row.stage };
  });

export const placeInQueue = (visitId, beforeVisitId, actorId, db = pool) =>
  changeQueue(db, visitId, async (client, rows, row, date) => {
    const fromStage = row.stage;
    if (fromStage !== "waiting") {
      await setStageRow(client, visitId, "waiting", actorId);
      if (fromStage === "with_doctor") await clearManualToken(client);
      Object.assign(row, { stage: "waiting", position: null, moved: false });
    }
    const before = waitingInOrder(rows);
    const after = placeBefore(before, visitId, beforeVisitId);
    if (!after)
      throw new QueueScreenError(
        "The patient you dropped next to has already moved on. Try again on the refreshed list.",
      );
    await client.query(
      `INSERT INTO giniflow_chief_queue (visit_id, position, moved, positioned_at, updated_by)
       SELECT r.visit_id, r.position, r.moved, NOW(), $2
         FROM jsonb_to_recordset($1::jsonb) AS r(visit_id uuid, position int, moved boolean)
       ON CONFLICT (visit_id) DO UPDATE
          SET position = EXCLUDED.position, moved = EXCLUDED.moved,
              positioned_at = EXCLUDED.positioned_at, updated_by = EXCLUDED.updated_by,
              updated_at = NOW()`,
      [
        JSON.stringify(
          after.map((r, i) => ({ visit_id: r.visitId, position: i + 1, moved: r.moved })),
        ),
        actorId,
      ],
    );
    const place = (list) => list.findIndex((r) => r.visitId === visitId) + 1;
    await audit(client, actorId, "chief_queue_place", {
      visitId,
      visitDate: date,
      fromStage,
      from: fromStage === "waiting" ? place(before) : null,
      to: place(after),
    });
    return { visitId, place: place(after) };
  });

export const setCurrentToken = (token, actorId, db = pool) =>
  changeQueue(db, null, async (client, _rows, _row, date) => {
    const from = await loadManualToken(client, date);
    if (token == null) await clearManualToken(client);
    else
      await client.query(
        `INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [MANUAL_TOKEN_KEY, JSON.stringify({ date, token })],
      );
    await audit(client, actorId, "chief_queue_current_token", { date, from, to: token });
    return { manualToken: token };
  });

export const resetQueueOrder = (actorId, db = pool) =>
  changeQueue(db, null, async (client, _rows, _row, date) => {
    const { rowCount } = await client.query(
      `UPDATE giniflow_chief_queue q
          SET position = NULL, moved = FALSE, positioned_at = NULL, updated_by = $2,
              updated_at = NOW()
         FROM giniflow_visits v
        WHERE v.id = q.visit_id AND v.visit_date = $1::date AND q.position IS NOT NULL`,
      [date, actorId],
    );
    await audit(client, actorId, "chief_queue_reset", { visitDate: date, patients: rowCount });
    return { reset: rowCount };
  });
