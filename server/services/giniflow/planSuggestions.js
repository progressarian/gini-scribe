import pool from "../../config/db.js";
import { consultKey, consultKeyToWrite, keyForConsult } from "./consultScope.js";
import { chiefDeskOwner } from "../assistedDoctor.js";
import { chiefMayWork, consultsOf } from "./visitConsults.js";
import { withFollowUpRoom } from "./followUpLoad.js";
import { skipOffDaysForVisit } from "../slots/profileRules.js";
import { assertOnlineConsultRoom, onlineConsultOf } from "./visitDates.js";

export const SUGGESTION_FIELDS = ["advice", "treatment", "lifestyle", "goals", "next_visit"];
const TEXT_FIELDS = ["advice", "treatment", "lifestyle"];
const DECISIONS = ["accepted", "edited", "dismissed"];
const TEXT_MAX = 4000;
const NOTE_MAX = 300;

const fail = (status, message) => Object.assign(new Error(message), { status });

const lineKey = (line) =>
  String(line || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const goalKey = (goal) => lineKey(`${goal?.test ?? ""} ${goal?.target ?? ""} ${goal?.unit ?? ""}`);

function cleanValue(field, value) {
  if (!SUGGESTION_FIELDS.includes(field)) throw fail(400, "Unknown suggestion");
  if (TEXT_FIELDS.includes(field)) {
    const text = typeof value === "string" ? value.trim() : "";
    if (text.length > TEXT_MAX) throw fail(400, `Keep it under ${TEXT_MAX} characters`);
    return text || null;
  }
  if (field === "goals") {
    const goals = (Array.isArray(value) ? value : [])
      .map((g) => ({
        test: String(g?.test ?? "").trim(),
        target: String(g?.target ?? "").trim(),
        unit: String(g?.unit ?? "").trim(),
      }))
      .filter((g) => g.test);
    return goals.length ? goals : null;
  }
  const date = typeof value?.date === "string" ? value.date.trim() : "";
  const interval = typeof value?.interval === "string" ? value.interval.trim() : "";
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail(400, "Choose a valid next-visit date");
  const smbg = value?.smbg === true;
  const monitoringNote =
    typeof value?.monitoringNote === "string" ? value.monitoringNote.trim().slice(0, 300) : "";
  const needsAdmission = value?.needsAdmission === true;
  const labAtGini = typeof value?.labAtGini === "boolean" ? value.labAtGini : null;
  const labTestDate =
    labAtGini && typeof value?.labTestDate === "string" ? value.labTestDate.trim() : "";
  if (labTestDate && !/^\d{4}-\d{2}-\d{2}$/.test(labTestDate))
    throw fail(400, "Choose a valid lab test date");
  const onlineConsultDate =
    typeof value?.onlineConsultDate === "string" ? value.onlineConsultDate.trim() : "";
  if (onlineConsultDate && !/^\d{4}-\d{2}-\d{2}$/.test(onlineConsultDate))
    throw fail(400, "Choose a valid online consultation date");
  const onlineConsultNote =
    onlineConsultDate && typeof value?.onlineConsultNote === "string"
      ? value.onlineConsultNote.trim().slice(0, NOTE_MAX)
      : "";
  return date ||
    interval ||
    smbg ||
    monitoringNote ||
    needsAdmission ||
    labAtGini !== null ||
    onlineConsultDate
    ? {
        date: date || null,
        interval: interval || null,
        smbg,
        monitoringNote: monitoringNote || null,
        needsAdmission,
        labAtGini,
        labTestDate: labTestDate || null,
        onlineConsultDate: onlineConsultDate || null,
        onlineConsultNote: onlineConsultNote || null,
      }
    : null;
}

const shape = (row) => ({
  id: row.id,
  field: row.field,
  value: row.value,
  editedValue: row.decided_value ?? null,
  status: row.status,
  proposedBy: row.proposed_by_name ?? null,
  proposedAt: row.created_at,
  decidedBy: row.decided_by_name ?? null,
  decidedAt: row.decided_at,
  note: row.decision_note ?? null,
});

const listSql = ({ only }) => `
  SELECT DISTINCT ON (s.field) s.*, COALESCE(pd.short_name, pd.name) AS proposed_by_name,
         COALESCE(dd.short_name, dd.name) AS decided_by_name
    FROM giniflow_plan_suggestions s
    LEFT JOIN doctors pd ON pd.id = s.proposed_by
    LEFT JOIN doctors dd ON dd.id = s.decided_by
   WHERE s.visit_id = $1${only("s")} AND s.status <> 'withdrawn'
   ORDER BY s.field, s.updated_at DESC`;

export async function listSuggestions(visitId, db = pool) {
  const { rows } = await db.query(listSql(await consultKey(db, visitId)), [visitId]);
  return rows
    .map(shape)
    .sort((a, b) => SUGGESTION_FIELDS.indexOf(a.field) - SUGGESTION_FIELDS.indexOf(b.field));
}

export async function pendingSuggestionCount(visitId, db = pool) {
  const key = await consultKey(db, visitId);
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM giniflow_plan_suggestions
      WHERE visit_id = $1${key.only()} AND status = 'proposed'`,
    [visitId],
  );
  return rows[0].n;
}

async function inTransaction(db, work) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function saveSuggestion(
  visitId,
  field,
  value,
  actorId = null,
  db = pool,
  { anyChief = false } = {},
) {
  const clean = cleanValue(field, value);
  return inTransaction(db, async (client) => {
    const { rows: visits } = await client.query(
      `SELECT current_status, assigned_sd_id FROM giniflow_visits WHERE id = $1 FOR UPDATE`,
      [visitId],
    );
    if (!visits.length) throw fail(404, "Visit not found");
    if (!chiefMayWork(visits[0].current_status, await consultsOf(client, visitId))) {
      throw fail(409, "The patient is no longer with the Chief Endocrinologist");
    }
    if (
      !anyChief &&
      visits[0].assigned_sd_id &&
      visits[0].assigned_sd_id !== (await chiefDeskOwner(actorId, client))
    ) {
      throw fail(403, "Another Chief Endocrinologist has this patient");
    }
    const key = await consultKeyToWrite(client, visitId);
    const { rows: decided } = await client.query(
      `SELECT status FROM giniflow_plan_suggestions
        WHERE visit_id = $1${key.only()} AND field = $2 AND status IN ('accepted', 'edited', 'dismissed')
        LIMIT 1`,
      [visitId, field],
    );
    if (decided.length) throw fail(409, "The doctor has already decided this suggestion");
    if (clean === null) {
      await client.query(
        `UPDATE giniflow_plan_suggestions SET status = 'withdrawn', updated_at = NOW()
          WHERE visit_id = $1${key.only()} AND field = $2 AND status = 'proposed'`,
        [visitId, field],
      );
      return null;
    }
    const { rows: updated } = await client.query(
      `UPDATE giniflow_plan_suggestions
          SET value = $3::jsonb, proposed_by = COALESCE($4, proposed_by), updated_at = NOW()
        WHERE visit_id = $1${key.only()} AND field = $2 AND status = 'proposed'
        RETURNING *`,
      [visitId, field, JSON.stringify(clean), actorId],
    );
    if (updated.length) return shape(updated[0]);
    const { rows } = await client.query(
      `INSERT INTO giniflow_plan_suggestions (visit_id${key.column}, field, value, proposed_by)
       VALUES ($1${key.value}, $2, $3::jsonb, $4) RETURNING *`,
      [visitId, field, JSON.stringify(clean), actorId],
    );
    return shape(rows[0]);
  });
}

const appendLines = (existing, added) => {
  const have = String(existing || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const seen = new Set(have.map(lineKey));
  const fresh = String(added || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line && !seen.has(lineKey(line)));
  return [...have, ...fresh].join("\n") || null;
};

async function applyToCarePlan(client, visitId, key, field, value, actorId) {
  await client.query(
    `INSERT INTO giniflow_care_plans (visit_id${key.column}, authored_by) VALUES ($1${key.value}, $2)
     ON CONFLICT (visit_id${key.column}) DO NOTHING`,
    [visitId, actorId],
  );
  const { rows } = await client.query(
    `SELECT advice, treatment, lifestyle, goals FROM giniflow_care_plans
      WHERE visit_id = $1${key.only()} FOR UPDATE`,
    [visitId],
  );
  const plan = rows[0];
  if (TEXT_FIELDS.includes(field)) {
    await client.query(
      `UPDATE giniflow_care_plans SET ${field} = $2, updated_at = NOW()
        WHERE visit_id = $1${key.only()}`,
      [visitId, appendLines(plan[field], value)],
    );
  } else if (field === "goals") {
    const have = Array.isArray(plan.goals) ? plan.goals.filter((g) => g?.test) : [];
    const keys = new Set(have.map(goalKey));
    const merged = [...have, ...value.filter((g) => !keys.has(goalKey(g)))];
    await client.query(
      `UPDATE giniflow_care_plans SET goals = $2::jsonb, updated_at = NOW()
        WHERE visit_id = $1${key.only()}`,
      [visitId, JSON.stringify(merged)],
    );
  } else {
    const date = (await skipOffDaysForVisit(value.date, visitId, client)) || null;
    await withFollowUpRoom(client, { visitId, date }, () => null);
    const online = onlineConsultOf(value);
    if (online) await assertOnlineConsultRoom(client, visitId, online.date);
    await client.query(
      `UPDATE giniflow_care_plans
          SET next_visit_date = $2, next_visit_interval = $3, smbg = $4,
              monitoring_note = $5, needs_admission = $6,
              lab_at_gini = CASE WHEN $9::boolean THEN $7::boolean ELSE lab_at_gini END,
              lab_test_date = CASE WHEN $9::boolean THEN $8::date ELSE lab_test_date END,
              online_consult_date = CASE WHEN $12::boolean THEN $10::date
                                         ELSE online_consult_date END,
              online_consult_note = CASE WHEN $12::boolean THEN $11::text
                                         ELSE online_consult_note END,
              updated_at = NOW()
        WHERE visit_id = $1${key.only()}`,
      [
        visitId,
        date,
        value.interval,
        value.smbg === true,
        value.monitoringNote?.trim() || null,
        value.needsAdmission === true,
        typeof value.labAtGini === "boolean" ? value.labAtGini : null,
        value.labAtGini === true ? value.labTestDate || null : null,
        typeof value.labAtGini === "boolean",
        online?.date ?? null,
        online?.note ?? null,
        !!online,
      ],
    );
  }
}

export async function decideSuggestion(suggestionId, decision, actorId = null, db = pool) {
  const status = decision?.status;
  if (!DECISIONS.includes(status)) throw fail(400, "Accept, edit or dismiss the suggestion");
  const note = typeof decision?.note === "string" ? decision.note.trim() : "";
  if (note.length > NOTE_MAX) throw fail(400, `Keep the note under ${NOTE_MAX} characters`);
  return inTransaction(db, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM giniflow_plan_suggestions WHERE id = $1 FOR UPDATE`,
      [suggestionId],
    );
    if (!rows.length) throw fail(404, "That suggestion no longer exists");
    const row = rows[0];
    if (row.status !== "proposed") throw fail(409, "That suggestion was already decided");
    const value = status === "edited" ? cleanValue(row.field, decision.value) : row.value;
    if (status === "edited" && value === null) throw fail(400, "The edited suggestion is empty");
    if (status !== "dismissed") {
      const key = row.consult_id
        ? keyForConsult(row.consult_id)
        : await consultKeyToWrite(client, row.visit_id);
      await applyToCarePlan(client, row.visit_id, key, row.field, value, actorId);
    }
    const { rows: saved } = await client.query(
      `UPDATE giniflow_plan_suggestions
          SET status = $2, decided_value = $3::jsonb, decided_by = $4, decided_at = NOW(),
              decision_note = $5, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [row.id, status, status === "edited" ? JSON.stringify(value) : null, actorId, note || null],
    );
    return shape(saved[0]);
  });
}

export async function applyChiefSuggestions(client, visitId, actorId = null) {
  const key = await consultKeyToWrite(client, visitId);
  const { rows } = await client.query(
    `UPDATE giniflow_plan_suggestions
        SET status = 'accepted', decided_by = $2, decided_at = NOW(), updated_at = NOW()
      WHERE visit_id = $1${key.only()} AND status = 'proposed'
      RETURNING field, value`,
    [visitId, actorId],
  );
  for (const { field, value } of rows) {
    if (value === null) continue;
    if (field === "next_visit" && !value?.date) continue;
    await applyToCarePlan(client, visitId, key, field, value, actorId);
  }
  const { rows: plan } = await client.query(
    `SELECT next_visit_date FROM giniflow_care_plans WHERE visit_id = $1${key.only()}`,
    [visitId],
  );
  if (!plan[0]?.next_visit_date) {
    throw fail(409, "Set the next visit before closing this patient");
  }
}
