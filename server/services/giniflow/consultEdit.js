import pool from "../../config/db.js";
import { withFollowUpRoom } from "./followUpLoad.js";
import { IST_TODAY } from "./statusEngine.js";
import { skipOffDaysForVisit } from "../slots/profileRules.js";
import { LAST_HOLD_JOIN, SEEDED_SLOTS } from "./prescription.js";
import { checkVisit } from "./interactions.js";
import { pendingProposalCount, writeMedicines } from "./finalize.js";
import { markMedicationVisitStatus } from "../medication/visitStatus.js";
import { savePrescriptionForVisit, buildVisitPayloadFromDb } from "../prescriptionAutoSave.js";
import { referralsForVisit, generateLetter } from "./referralsStation.js";
import { adoptChartOrder, CHART_ORDER_SQL } from "../medication/rxOrder.js";
import { TESTS_OPTIONAL_SQL, testsOptional } from "./testsHold.js";
import { BACK_FOR_TESTS } from "../../../shared/giniflowStatus.js";

const FINALIZED = [
  "doctor_done",
  "rx_pending",
  "with_rx",
  "pharmacy_pending",
  "dispensed",
  "exited",
];
const REOPENABLE_WHEN_TESTS_OPTIONAL = ["abandoned", BACK_FOR_TESTS];
const REMOVED_REASON = "Removed when the visit was edited";
const NEWER_PRESCRIPTION =
  "A newer prescription exists for this patient — make the change in the latest visit";
const fail = (status, message) => Object.assign(new Error(message), { status });
const keyOf = (name, match) => String(match || name || "").toUpperCase();

async function lockVisit(client, visitId) {
  const { rows } = await client.query(
    `SELECT v.id, v.patient_id, v.visit_date::text AS visit_date, v.current_status,
            v.appointment_id, v.assigned_doctor_id, v.assigned_sd_id,
            (to_jsonb(v)->>'rx_mo_id')::int AS rx_mo_id,
            v.editing_by, v.visit_date = ${IST_TODAY} AS is_today,
            ${TESTS_OPTIONAL_SQL("v")} AS tests_optional,
            (SELECT e.actor_id FROM giniflow_visit_events e
              WHERE e.visit_id = v.id AND e.meta->>'source' = 'consult_finalize'
              ORDER BY e.occurred_at DESC LIMIT 1) AS finalized_by,
            (SELECT (e.meta->>'consultation_id')::int FROM giniflow_visit_events e
              WHERE e.visit_id = v.id AND e.meta ? 'consultation_id'
              ORDER BY e.occurred_at DESC LIMIT 1) AS consultation_id
       FROM giniflow_visits v WHERE v.id = $1 FOR UPDATE OF v`,
    [visitId],
  );
  if (!rows.length) throw fail(404, "Visit not found");
  return rows[0];
}

export function mayEdit(visit, actorId, isAdmin) {
  if (isAdmin) return true;
  if (!actorId) return false;
  return [visit.assigned_doctor_id, visit.assigned_sd_id, visit.finalized_by, visit.rx_mo_id].some(
    (id) => id != null && Number(id) === Number(actorId),
  );
}

export const isFinalizedFor = (status, optional) =>
  FINALIZED.includes(status) || (!!optional && REOPENABLE_WHEN_TESTS_OPTIONAL.includes(status));

const NEWER_PRESCRIPTION_SQL = `
  SELECT EXISTS (SELECT 1 FROM consultations c
                  WHERE c.patient_id = $1 AND c.id > $2 AND c.visit_date >= $3::date)
      OR EXISTS (SELECT 1 FROM medications m
                  WHERE m.patient_id = $1 AND m.consultation_id IS DISTINCT FROM $2
                    AND m.external_doctor IS NULL
                    AND GREATEST(m.started_date, m.last_prescribed_date, m.stopped_date)
                        > $3::date)
      OR EXISTS (SELECT 1 FROM giniflow_visits lv
                  WHERE lv.patient_id = $1 AND lv.visit_date > $3::date
                    AND (lv.current_status IN ('with_sd', 'with_doctor')
                         OR EXISTS (SELECT 1 FROM giniflow_rx_items li WHERE li.visit_id = lv.id)))
      AS newer`;

async function hasNewerPrescription(db, visit) {
  const { rows } = await db.query(NEWER_PRESCRIPTION_SQL, [
    visit.patient_id,
    visit.consultation_id,
    visit.visit_date,
  ]);
  return !!rows[0]?.newer;
}

async function assertEditable(db, visit, actorId, isAdmin) {
  if (!isFinalizedFor(visit.current_status, visit.tests_optional)) {
    throw fail(409, "This consultation is not finalized yet — finish it the normal way");
  }
  if (!visit.is_today && !visit.tests_optional) {
    throw fail(409, "Only today's consultations can be edited — correct older ones on the chart");
  }
  if (!visit.consultation_id) {
    throw fail(409, "This visit has no finalized prescription to edit");
  }
  if (!mayEdit(visit, actorId, isAdmin)) {
    throw fail(403, "Only the consultant or Chief who saw this patient can edit it");
  }
  if (!visit.is_today && (await hasNewerPrescription(db, visit))) {
    throw fail(409, NEWER_PRESCRIPTION);
  }
}

async function inTransaction(db, work) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function openEdit(visitId, { actorId = null, isAdmin = false } = {}, db = pool) {
  return inTransaction(db, async (client) => {
    const visit = await lockVisit(client, visitId);
    await assertEditable(client, visit, actorId, isAdmin);
    if (visit.editing_by != null) {
      if (Number(visit.editing_by) !== Number(actorId) && !isAdmin) {
        throw fail(409, "Someone else is already editing this consultation");
      }
      const { rows: draft } = await client.query(
        `SELECT 1 FROM giniflow_rx_items WHERE visit_id = $1 LIMIT 1`,
        [visitId],
      );
      if (draft.length) return { editing: true };
    }
    const { rows } = await client.query(
      `INSERT INTO giniflow_rx_items
           (visit_id, source_medication_id, medicine_name, pharmacy_match, composition, dose,
            previous_dose, frequency, timing, timing_category, timing_categories, time_of_day,
            times_of_day, route, form, drug_class, reason, patient_instruction, change_type, stop_reason,
            hold_until, resume_on, sort_order)
         SELECT $1, m.id, m.name, m.pharmacy_match, m.composition, m.dose,
                m.previous_dose, m.frequency, m.timing, m.timing_category, ${SEEDED_SLOTS},
                m.time_of_day, m.times_of_day, m.route, m.form, m.drug_class, m.clinical_note,
                m.instructions,
                CASE WHEN NOT m.is_active OR m.change_type = 'stopped' THEN 'stopped'
                     WHEN m.change_type IN ('new', 'changed', 'continued', 'paused')
                       THEN m.change_type
                     ELSE 'continued' END,
                CASE WHEN NOT m.is_active OR m.change_type = 'stopped'
                     THEN COALESCE(m.stop_reason, 'Stopped at consultation') END,
                hold.hold_until, hold.resume_on,
                row_number() OVER (ORDER BY m.is_active DESC, ${CHART_ORDER_SQL})
           FROM medications m
           ${LAST_HOLD_JOIN}
          WHERE m.patient_id = $2 AND m.external_doctor IS NULL
            AND (m.is_active
                 OR (m.consultation_id = $3 AND m.change_type = 'stopped'
                     AND m.stop_reason IS DISTINCT FROM $4))
         RETURNING id`,
      [visitId, visit.patient_id, visit.consultation_id, REMOVED_REASON],
    );
    await client.query(
      `DELETE FROM giniflow_rx_items WHERE visit_id = $1 AND NOT (id = ANY($2::uuid[]))`,
      [visitId, rows.map((r) => r.id)],
    );
    await client.query(
      `UPDATE giniflow_visits SET editing_by = $2, editing_since = NOW(), rx_order_manual = FALSE
        WHERE id = $1`,
      [visitId, actorId],
    );
    await adoptChartOrder(client, visitId, { force: true });
    return { editing: true, medicines: rows.length };
  });
}

export async function cancelEdit(visitId, { actorId = null, isAdmin = false } = {}, db = pool) {
  return inTransaction(db, async (client) => {
    const visit = await lockVisit(client, visitId);
    if (visit.editing_by == null) return { editing: false };
    if (!isAdmin && !mayEdit(visit, actorId, isAdmin)) {
      throw fail(403, "Only the consultant or Chief who saw this patient can cancel this edit");
    }
    await client.query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1`, [visitId]);
    await client.query(
      `UPDATE giniflow_visits SET editing_by = NULL, editing_since = NULL WHERE id = $1`,
      [visitId],
    );
    return { editing: false };
  });
}

const describe = (m) => [m.dose, m.frequency, m.timing].filter(Boolean).join(" · ");

async function medicinesOf(client, patientId, consultationId) {
  const { rows } = await client.query(
    `SELECT id, name, pharmacy_match, dose, frequency, timing, is_active, change_type
       FROM medications WHERE patient_id = $1 AND consultation_id = $2`,
    [patientId, consultationId],
  );
  return rows;
}

function summarise(before, after) {
  const onList = (rows) =>
    new Map(
      rows
        .filter((m) => m.is_active && m.change_type !== "paused")
        .map((m) => [keyOf(m.name, m.pharmacy_match), m]),
    );
  const was = onList(before);
  const now = onList(after);
  const added = [...now.keys()].filter((k) => !was.has(k)).map((k) => now.get(k).name);
  const removed = [...was.keys()].filter((k) => !now.has(k)).map((k) => was.get(k).name);
  const changed = [...now.keys()]
    .filter((k) => was.has(k) && describe(was.get(k)) !== describe(now.get(k)))
    .map((k) => now.get(k).name);
  return { added, removed, changed };
}

export async function saveEdit(
  visitId,
  { actorId = null, isAdmin = false, reason = "", requireNextVisit = false } = {},
  db = pool,
) {
  const note = String(reason || "").trim();
  let visit;
  let summary;
  await inTransaction(db, async (client) => {
    visit = await lockVisit(client, visitId);
    if (visit.editing_by == null) {
      throw fail(409, "This consultation is not open for editing — press Edit medicines first");
    }
    await assertEditable(client, visit, actorId, isAdmin);
    const { rows: clock } = await client.query(`SELECT ${IST_TODAY}::text AS today`);
    const editDate = clock[0].today;

    if (!visit.is_today) {
      const { rows: plan } = await client.query(
        `SELECT 1 FROM giniflow_care_plans
          WHERE visit_id = $1 AND next_visit_date >= $2::date`,
        [visitId, editDate],
      );
      if (!plan.length) {
        throw fail(409, "Set a next visit date of today or later before saving the changes");
      }
    }

    if (requireNextVisit) {
      const { rows: plan } = await client.query(
        `SELECT next_visit_date FROM giniflow_care_plans WHERE visit_id = $1`,
        [visitId],
      );
      if (!plan[0]?.next_visit_date) {
        throw fail(409, "Set the next visit in the Care plan before saving the changes");
      }
    }

    const pending = await pendingProposalCount(visitId, client);
    if (pending) {
      throw Object.assign(
        fail(
          409,
          `${pending} proposal${pending === 1 ? "" : "s"} still to review — decide each one first`,
        ),
        { pendingProposals: pending },
      );
    }
    const interactions = await checkVisit(visitId, client);
    if (interactions.blocking.length) {
      const first = interactions.blocking[0];
      throw Object.assign(
        fail(
          409,
          `${first.medicines.join(" + ")} — ${first.note} Say why this is intended, or change the prescription.`,
        ),
        { blockingInteractions: interactions.blocking },
      );
    }

    const before = await medicinesOf(client, visit.patient_id, visit.consultation_id);
    const { rows: items } = await client.query(
      `SELECT * FROM giniflow_rx_items WHERE visit_id = $1 ORDER BY sort_order, created_at`,
      [visitId],
    );
    await writeMedicines(client, {
      patientId: visit.patient_id,
      consultationId: visit.consultation_id,
      visitDate: editDate,
      items,
      replace: true,
    });

    const kept = items
      .filter((i) => i.change_type !== "stopped")
      .map((i) => keyOf(i.medicine_name, i.pharmacy_match));
    const dropped = before
      .filter((m) => m.is_active && !kept.includes(keyOf(m.name, m.pharmacy_match)))
      .map((m) => m.id);
    if (dropped.length) {
      await client.query(
        `DELETE FROM medications old
          USING medications cur
          WHERE cur.id = ANY($2::int[]) AND old.patient_id = $1 AND old.is_active = false
            AND UPPER(COALESCE(old.pharmacy_match, old.name))
                = UPPER(COALESCE(cur.pharmacy_match, cur.name))`,
        [visit.patient_id, dropped],
      );
      await client.query(
        `UPDATE medications
            SET is_active = false, stopped_date = $2::date, stop_reason = $3,
                change_type = 'stopped', updated_at = NOW()
          WHERE id = ANY($1::int[]) AND is_active = true`,
        [dropped, editDate, REMOVED_REASON],
      );
    }

    const after = await medicinesOf(client, visit.patient_id, visit.consultation_id);
    summary = summarise(before, after);
    const entry = { at: new Date().toISOString(), by: actorId, reason: note || null, ...summary };
    await client.query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1`, [visitId]);
    await client.query(
      `UPDATE giniflow_visits
          SET editing_by = NULL, editing_since = NULL,
              amended_at = NOW(), amended_by = $2,
              amendments = amendments || $3::jsonb
        WHERE id = $1`,
      [visitId, actorId, JSON.stringify([entry])],
    );
  });

  markMedicationVisitStatus(visit.patient_id).catch(() => {});
  referralsForVisit(visitId)
    .then((referrals) =>
      Promise.all(
        referrals
          .filter((r) => !r.letterUrl)
          .map((r) =>
            generateLetter(r.id).catch((e) =>
              console.warn("[giniflow consult edit] referral letter failed:", r.id, e?.message),
            ),
          ),
      ),
    )
    .catch((e) => console.warn("[giniflow consult edit] referral letters failed:", e?.message));
  buildVisitPayloadFromDb(visit.patient_id, { appointmentId: visit.appointment_id })
    .then((payload) =>
      payload
        ? savePrescriptionForVisit(visit.patient_id, payload, {
            appointmentId: visit.appointment_id,
            consultationId: visit.consultation_id,
            source: "visit",
            overwrite: true,
          })
        : null,
    )
    .catch((e) => console.warn("[giniflow consult edit] Rx re-issue failed:", e?.message));

  return { saved: true, consultationId: visit.consultation_id, ...summary };
}

export async function saveEditNextVisit(
  visitId,
  { nextVisitDate = null, nextVisitInterval = null } = {},
  { actorId = null, isAdmin = false } = {},
  db = pool,
) {
  return inTransaction(db, async (client) => {
    const visit = await lockVisit(client, visitId);
    if (visit.editing_by == null || (!isAdmin && Number(visit.editing_by) !== Number(actorId))) {
      throw fail(
        403,
        "Press Edit medicines first — the next visit can be changed only while you edit",
      );
    }
    const date = (await skipOffDaysForVisit(nextVisitDate, visitId, client)) || null;
    await withFollowUpRoom(client, { visitId, date }, () => null);
    await client.query(
      `INSERT INTO giniflow_care_plans (visit_id, next_visit_date, next_visit_interval, authored_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (visit_id) DO UPDATE
          SET next_visit_date = EXCLUDED.next_visit_date,
              next_visit_interval = EXCLUDED.next_visit_interval,
              updated_at = NOW()`,
      [visitId, date, date ? nextVisitInterval || null : null, actorId],
    );
    return { nextVisitDate: date };
  });
}

export async function editingVisitOf(visitId, db = pool) {
  const { rows } = await db.query(
    `SELECT (to_jsonb(v)->>'editing_by')::int AS editing_by FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  return rows[0]?.editing_by ?? null;
}

export async function editingRowOf(itemId, db = pool) {
  const { rows } = await db.query(
    `SELECT (to_jsonb(v)->>'editing_by')::int AS editing_by
       FROM giniflow_rx_items r JOIN giniflow_visits v ON v.id = r.visit_id
      WHERE r.id = $1`,
    [itemId],
  );
  return rows.length ? (rows[0].editing_by ?? null) : undefined;
}

export async function editDayState(visitId, db = pool) {
  const { rows } = await db.query(
    `SELECT v.patient_id, v.visit_date::text AS visit_date,
            v.visit_date = ${IST_TODAY} AS is_today,
            (SELECT (e.meta->>'consultation_id')::int FROM giniflow_visit_events e
              WHERE e.visit_id = v.id AND e.meta ? 'consultation_id'
              ORDER BY e.occurred_at DESC LIMIT 1) AS consultation_id
       FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  const visit = rows[0];
  if (!visit) return { allowed: false, newerPrescription: false };
  if (visit.is_today) return { allowed: true, newerPrescription: false };
  if (!visit.consultation_id || !(await testsOptional(db, visitId))) {
    return { allowed: false, newerPrescription: false };
  }
  const newer = await hasNewerPrescription(db, visit);
  return { allowed: !newer, newerPrescription: newer };
}

export async function editState(visitId, { actorId = null, isAdmin = false } = {}, db = pool) {
  const { rows } = await db.query(
    `SELECT v.current_status, v.assigned_doctor_id, v.assigned_sd_id,
            (to_jsonb(v)->>'rx_mo_id')::int AS rx_mo_id,
            v.visit_date = ${IST_TODAY} AS is_today,
            (to_jsonb(v)->>'editing_by')::int AS editing_by,
            to_jsonb(v)->>'editing_since' AS editing_since,
            to_jsonb(v)->>'amended_at' AS amended_at,
            (SELECT p.next_visit_date::text FROM giniflow_care_plans p
              WHERE p.visit_id = v.id) AS next_visit_date,
            (SELECT p.next_visit_interval FROM giniflow_care_plans p
              WHERE p.visit_id = v.id) AS next_visit_interval,
            (SELECT COALESCE(d.short_name, d.name) FROM doctors d
              WHERE d.id = (to_jsonb(v)->>'editing_by')::int) AS editing_name,
            (SELECT e.actor_id FROM giniflow_visit_events e
              WHERE e.visit_id = v.id AND e.meta->>'source' = 'consult_finalize'
              ORDER BY e.occurred_at DESC LIMIT 1) AS finalized_by,
            EXISTS (SELECT 1 FROM giniflow_visit_events e
                     WHERE e.visit_id = v.id AND e.meta->>'source' = 'consult_finalize'
                       AND e.meta ? 'consultation_id') AS scribe_rx
       FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  const v = rows[0];
  if (!v) return null;
  const editing = v.editing_by
    ? { by: v.editing_by, name: v.editing_name, since: v.editing_since }
    : null;
  const finalized = isFinalizedFor(v.current_status, await testsOptional(db, visitId));
  const day = await editDayState(visitId, db);
  return {
    finalized,
    scribeRx: !!v.scribe_rx,
    isToday: !!v.is_today,
    editing,
    editingMine: !!editing && (isAdmin || Number(editing.by) === Number(actorId)),
    newerPrescription: day.newerPrescription,
    canEdit: finalized && !!v.scribe_rx && day.allowed && !editing && mayEdit(v, actorId, isAdmin),
    amendedAt: v.amended_at || null,
    nextVisit: { date: v.next_visit_date || "", interval: v.next_visit_interval || "" },
  };
}
