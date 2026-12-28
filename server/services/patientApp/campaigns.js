import pool from "../../config/db.js";
import { CAMPAIGN_KIND } from "../../../shared/patientNotifications.js";
import { patientSearchCondition } from "../patientSearch.js";
import { audienceIds } from "./campaignAudience.js";
import { pushToPatient } from "./notifications.js";
import { categoryEnabled } from "./notificationRules.js";
import { signalPatients } from "./notificationSignal.js";

const BATCH = 100;
const PUSHES_AT_ONCE = 10;
// A message that could not go out near its time (worker down) is not sent late:
// "closed today" the next morning would be wrong.
const LATE_LIMIT_HOURS = 6;

const httpError = (status, message) => Object.assign(new Error(message), { status });

const CAMPAIGN = `
  SELECT c.id::text AS id, c.category, c.title, c.message, c.open_page, c.filters, c.status, c.status_note,
         c.scheduled_at, c.started_at, c.finished_at, c.recipient_count, c.created_at,
         d.name AS created_by_name,
         (SELECT COUNT(*)::int FROM app_notification_recipients r
           WHERE r.campaign_id = c.id AND r.result = 'sent') AS alert_count,
         (SELECT COUNT(*)::int FROM patient_notifications n
           WHERE n.campaign_id = c.id AND n.read_at IS NOT NULL) AS read_count
    FROM app_notification_campaigns c
    LEFT JOIN doctors d ON d.id = c.created_by`;

const campaignById = async (id, db) =>
  (await db.query(`${CAMPAIGN} WHERE c.id = $1`, [id])).rows[0] ?? null;

export async function createCampaign(input, actorId, db = pool) {
  const {
    request_key,
    category,
    title,
    message,
    open_page = null,
    filters = {},
    scheduled_at = null,
  } = input;
  if (scheduled_at && new Date(scheduled_at) <= new Date())
    throw httpError(400, "Choose a time in the future");
  if (!(await categoryEnabled(category, db)))
    throw httpError(409, "This category is switched off. Switch it on first.");
  if (!scheduled_at && !(await audienceIds(filters, db)).length)
    throw httpError(400, "No app patient matches these filters");
  await db.query(
    `INSERT INTO app_notification_campaigns
       (request_key, category, title, message, filters, scheduled_at, created_by, open_page)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, NOW()), $7, $8)
     ON CONFLICT (request_key) DO NOTHING`,
    [request_key, category, title, message, filters, scheduled_at, actorId ?? null, open_page],
  );
  const { rows } = await db.query(
    `SELECT id FROM app_notification_campaigns WHERE request_key = $1`,
    [request_key],
  );
  return campaignById(rows[0].id, db);
}

export async function cancelCampaign(id, actorName, db = pool) {
  const { rowCount } = await db.query(
    `UPDATE app_notification_campaigns
        SET status = 'cancelled', status_note = $2, finished_at = NOW()
      WHERE id = $1 AND status = 'scheduled'`,
    [id, actorName ? `Cancelled by ${actorName}` : "Cancelled"],
  );
  const campaign = await campaignById(id, db);
  if (!campaign) throw httpError(404, "Message not found");
  if (!rowCount) throw httpError(409, "This message can no longer be cancelled");
  return campaign;
}

export async function listCampaigns({ page, limit }, db = pool) {
  const [{ rows }, { rows: count }] = await Promise.all([
    db.query(`${CAMPAIGN} ORDER BY c.id DESC LIMIT $1 OFFSET $2`, [limit, (page - 1) * limit]),
    db.query(`SELECT COUNT(*)::int AS total FROM app_notification_campaigns`),
  ]);
  return { items: rows, total: count[0].total };
}

export async function listAutomatic({ q, category, page, limit }, db = pool) {
  const params = [category ?? null];
  const search = await patientSearchCondition(q, 2);
  if (search) params.push(...search.params);
  const from = `
    FROM patient_notifications n JOIN patients p ON p.id = n.patient_id
   WHERE n.campaign_id IS NULL AND ($1::text IS NULL OR n.category = $1)
     ${search ? `AND ${search.sql}` : ""}`;
  const [{ rows }, { rows: count }] = await Promise.all([
    db.query(
      `SELECT n.id::text AS id, n.category, n.title, n.message, n.created_at, n.read_at,
              p.name AS patient_name, p.file_no
         ${from}
        ORDER BY n.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit],
    ),
    db.query(`SELECT COUNT(*)::int AS total ${from}`, params),
  ]);
  return { items: rows, total: count[0].total };
}

const finish = (id, status, note, db) =>
  db.query(
    `UPDATE app_notification_campaigns
        SET status = $2, status_note = $3, finished_at = NOW()
      WHERE id = $1 AND status IN ('scheduled', 'sending')`,
    [id, status, note],
  );

// The recipient list is fixed in the same statement that starts the campaign,
// so a restart resumes the same list and a cancel can no longer slip in.
async function start(campaign, db) {
  const ids = await audienceIds(campaign.filters, db);
  const { rowCount } = await db.query(
    `WITH started AS (
       UPDATE app_notification_campaigns
          SET status = 'sending', started_at = NOW(), recipient_count = $3
        WHERE id = $1 AND status = 'scheduled'
        RETURNING id
     ), listed AS (
       INSERT INTO app_notification_recipients (campaign_id, patient_id)
       SELECT started.id, p.id FROM started, unnest($2::int[]) AS p(id)
     )
     SELECT id FROM started`,
    [campaign.id, ids, ids.length],
  );
  return rowCount > 0;
}

const pageData = ({ open_page: page }) => (page ? { page } : {});

// One statement claims a batch and lists the message in each patient's app.
const claimBatch = (campaign, db) =>
  db
    .query(
      `WITH batch AS (
         UPDATE app_notification_recipients r SET result = 'sending'
          WHERE r.campaign_id = $1 AND r.patient_id IN (
            SELECT patient_id FROM app_notification_recipients
             WHERE campaign_id = $1 AND result = 'pending'
             ORDER BY patient_id LIMIT ${BATCH})
          RETURNING r.patient_id
       )
       INSERT INTO patient_notifications
         (patient_id, kind, category, title, message, campaign_id, data)
       SELECT patient_id, $2, $3, $4, $5, $1, $6::jsonb FROM batch
       RETURNING patient_id, id::text AS id`,
      [
        campaign.id,
        CAMPAIGN_KIND,
        campaign.category,
        campaign.title,
        campaign.message,
        pageData(campaign),
      ],
    )
    .then(({ rows }) => rows);

function resultOf({ sent, reason }) {
  if (sent > 0) return "sent";
  if (reason === "no-tokens") return "no_phone";
  return reason ? "not_allowed" : "failed";
}

async function alertPhone(campaign, { patient_id, id }, db) {
  const result = await pushToPatient(
    patient_id,
    campaign.category,
    {
      title: campaign.title,
      body: campaign.message,
      data: {
        ...pageData(campaign),
        type: CAMPAIGN_KIND,
        category: campaign.category,
        patientId: patient_id,
        notificationId: id,
      },
    },
    db,
  ).catch(() => ({ sent: 0 }));
  return resultOf(result);
}

async function sendBatch(campaign, batch, db) {
  void signalPatients(batch.map((r) => r.patient_id));
  const ids = [];
  const results = [];
  for (let i = 0; i < batch.length; i += PUSHES_AT_ONCE) {
    const group = batch.slice(i, i + PUSHES_AT_ONCE);
    results.push(...(await Promise.all(group.map((row) => alertPhone(campaign, row, db)))));
    ids.push(...group.map((row) => row.patient_id));
  }
  await db.query(
    `UPDATE app_notification_recipients r SET result = done.result
       FROM unnest($2::int[], $3::text[]) AS done(patient_id, result)
      WHERE r.campaign_id = $1 AND r.patient_id = done.patient_id`,
    [campaign.id, ids, results],
  );
}

async function run(campaign, db) {
  const off = async () => !(await categoryEnabled(campaign.category, db));
  if (await off()) return finish(campaign.id, "cancelled", "The category was switched off", db);
  if (campaign.status === "scheduled") {
    if (campaign.late)
      return finish(campaign.id, "failed", "Not sent: the server was not running in time", db);
    if (!(await start(campaign, db))) return null;
  } else {
    // Left behind by a stop mid-batch. The message is already in their app; the
    // phone alert may have gone, so it is not repeated.
    await db.query(
      `UPDATE app_notification_recipients SET result = 'failed'
        WHERE campaign_id = $1 AND result = 'sending'`,
      [campaign.id],
    );
  }
  for (;;) {
    const batch = await claimBatch(campaign, db);
    if (!batch.length) break;
    await sendBatch(campaign, batch, db);
    if (await off())
      return finish(campaign.id, "cancelled", "Stopped: the category was switched off", db);
  }
  return finish(campaign.id, "sent", null, db);
}

export async function runDueCampaigns(db = pool) {
  const { rows } = await db.query(
    `SELECT id::text AS id, category, title, message, open_page, filters, status,
            scheduled_at < NOW() - INTERVAL '${LATE_LIMIT_HOURS} hours' AS late
       FROM app_notification_campaigns
      WHERE status = 'sending' OR (status = 'scheduled' AND scheduled_at <= NOW())
      ORDER BY scheduled_at, app_notification_campaigns.id
      LIMIT 5`,
  );
  for (const campaign of rows) {
    await run(campaign, db).catch((e) =>
      console.error(`[App messages] ${campaign.id} stopped, will resume:`, e.message),
    );
  }
  return rows.length;
}
