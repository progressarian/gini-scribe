import pool from "../../config/db.js";
import { IST_TODAY } from "./statusEngine.js";
import { writeVisitDates, onlineConsultView } from "./visitDates.js";
import { LAST_HOLD_JOIN, SEEDED_SLOTS, approvePendingItems } from "./prescription.js";
import { acknowledgeBlocking } from "./interactions.js";
import { INTENDED_BY_PRESCRIBER } from "../../../shared/giniflowInteractions.js";
import { pendingProposalCount, writeMedicines } from "./finalize.js";
import { markMedicationVisitStatus } from "../medication/visitStatus.js";
import { savePrescriptionForVisit, buildVisitPayloadFromDb } from "../prescriptionAutoSave.js";
import { referralsForVisit, generateLetter } from "./referralsStation.js";
import { adoptChartOrder, CHART_ORDER_SQL } from "../medication/rxOrder.js";
import { TESTS_OPTIONAL_SQL, testsOptional } from "./testsHold.js";
import { consultsOf } from "./visitConsults.js";
import { announceFollowUp, followLatestPlanSafely } from "./ghmFollowUp.js";
import { assistedDoctorOf } from "../assistedDoctor.js";
import { consultKey, currentSide } from "./consultScope.js";
import { consultMedicines, keysHeldByOther, saveConsultMedicines } from "./consultMedicines.js";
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
const CONSULT_ITEM_COLUMNS = `source_medication_id, medicine_name, pharmacy_match, composition, dose,
  previous_dose, frequency, timing, timing_category, timing_categories, time_of_day, times_of_day,
  route, form, duration, reason, patient_instruction, change_type, stop_reason, hold_until,
  hold_reason, resume_on, drug_class, sort_order`;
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
  return forConsult(client, rows[0]);
}

const moOfDoctor = async (db, moId, doctorId) =>
  (await assistedDoctorOf(moId, db))?.id === doctorId ? moId : null;

async function forConsult(client, visit) {
  const key = await consultKey(client, visit.id);
  if (key.shared) {
    throw fail(
      409,
      "Two doctors saw this patient — edit the prescription at that doctor's station",
    );
  }
  const consult = (await consultsOf(client, visit.id))?.[key.side];
  if (!consult) return { ...visit, key, consult: null };
  return {
    ...visit,
    key,
    consult,
    appointment_id: consult.appointment_id ?? visit.appointment_id,
    assigned_doctor_id: consult.doctor_id,
    assigned_sd_id: null,
    finalized_by: consult.finalized_by,
    rx_mo_id: await moOfDoctor(client, visit.rx_mo_id, consult.doctor_id),
    consultation_id: consult.finalized_source === "scribe" ? consult.consultation_id : null,
    editing_by: consult.editing_by,
  };
}

const setEditing = (client, visit, actorId) =>
  client.query(
    `UPDATE ${visit.consult ? "giniflow_visit_consults" : "giniflow_visits"}
        SET editing_by = $2, editing_since = CASE WHEN $2::int IS NULL THEN NULL ELSE NOW() END
      WHERE id = $1`,
    [visit.consult?.id ?? visit.id, actorId],
  );

export function mayEdit(visit, actorId, isAdmin) {
  if (isAdmin) return true;
  if (!actorId) return false;
  return [visit.assigned_doctor_id, visit.assigned_sd_id, visit.finalized_by, visit.rx_mo_id].some(
    (id) => id != null && Number(id) === Number(actorId),
  );
}

export const isFinalizedFor = (status, optional) =>
  FINALIZED.includes(status) || (!!optional && REOPENABLE_WHEN_TESTS_OPTIONAL.includes(status));

function assertEditable(visit, actorId, isAdmin) {
  const finalized = visit.consult
    ? visit.consult.status === "done"
    : isFinalizedFor(visit.current_status, visit.tests_optional);
  if (!finalized) {
    throw fail(409, "This consultation is not finalized yet — finish it the normal way");
  }
  if (!visit.consultation_id) {
    throw fail(409, "This visit has no finalized prescription to edit");
  }
  if (!mayEdit(visit, actorId, isAdmin)) {
    throw fail(403, "Only the consultant or Chief who saw this patient can edit it");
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
    const visit = { ...(await lockVisit(client, visitId)), actorId };
    assertEditable(visit, actorId, isAdmin);
    if (visit.editing_by != null) {
      if (Number(visit.editing_by) !== Number(actorId) && !isAdmin) {
        throw fail(409, "Someone else is already editing this consultation");
      }
      const { rows: draft } = await client.query(
        `SELECT 1 FROM giniflow_rx_items WHERE visit_id = $1${visit.key.only()} LIMIT 1`,
        [visitId],
      );
      if (draft.length) return { editing: true };
    }
    const medicines = visit.consult
      ? await reopenConsultMedicines(client, visit)
      : await reopenChartMedicines(client, visit);
    return { editing: true, medicines };
  });
}

async function reopenConsultMedicines(client, visit) {
  await client.query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1${visit.key.only()}`, [
    visit.id,
  ]);
  const { rowCount } = await client.query(
    `INSERT INTO giniflow_rx_items (visit_id, consult_id, ${CONSULT_ITEM_COLUMNS})
     SELECT visit_id, consult_id, ${CONSULT_ITEM_COLUMNS}
       FROM giniflow_consult_rx_items WHERE consult_id = $1`,
    [visit.consult.id],
  );
  await setEditing(client, visit, visit.actorId);
  return rowCount;
}

const CHART_ITEM_COLUMNS = CONSULT_ITEM_COLUMNS.replace(" duration,", "");

const CHART_ITEMS_SQL = `
  SELECT m.id AS source_medication_id, m.name AS medicine_name, m.pharmacy_match, m.composition,
         m.dose, m.previous_dose, m.frequency, m.timing, m.timing_category,
         ${SEEDED_SLOTS} AS timing_categories, m.time_of_day, m.times_of_day, m.route, m.form,
         m.drug_class, m.clinical_note AS reason, m.instructions AS patient_instruction,
         CASE WHEN NOT m.is_active OR m.change_type = 'stopped' THEN 'stopped'
              WHEN m.change_type IN ('new', 'changed', 'continued', 'paused') THEN m.change_type
              ELSE 'continued' END AS change_type,
         CASE WHEN NOT m.is_active OR m.change_type = 'stopped'
              THEN COALESCE(m.stop_reason, 'Stopped at consultation') END AS stop_reason,
         hold.hold_until, hold.resume_on, hold.hold_reason,
         row_number() OVER (ORDER BY m.is_active DESC, ${CHART_ORDER_SQL}) AS sort_order
    FROM medications m
    ${LAST_HOLD_JOIN}
   WHERE m.patient_id = $1 AND m.external_doctor IS NULL
     AND (m.is_active
          OR (m.consultation_id = $2 AND m.change_type = 'stopped'
              AND m.stop_reason IS DISTINCT FROM $3))`;

export async function signedChartItems(client, patientId, consultationId) {
  const { rows } = await client.query(CHART_ITEMS_SQL, [patientId, consultationId, REMOVED_REASON]);
  return rows;
}

async function reopenChartMedicines(client, visit) {
  const visitId = visit.id;
  const { rows } = await client.query(
    `INSERT INTO giniflow_rx_items (visit_id${visit.key.column}, ${CHART_ITEM_COLUMNS})
     SELECT $4${visit.key.value}, ${CHART_ITEM_COLUMNS} FROM (${CHART_ITEMS_SQL}) chart
     RETURNING id`,
    [visit.patient_id, visit.consultation_id, REMOVED_REASON, visitId],
  );
  await client.query(
    `DELETE FROM giniflow_rx_items
        WHERE visit_id = $1${visit.key.only()} AND NOT (id = ANY($2::uuid[]))`,
    [visitId, rows.map((r) => r.id)],
  );
  await setEditing(client, visit, visit.actorId);
  await client.query(`UPDATE giniflow_visits SET rx_order_manual = FALSE WHERE id = $1`, [visitId]);
  await adoptChartOrder(client, visitId, { force: true });
  return rows.length;
}

export async function cancelEdit(visitId, { actorId = null, isAdmin = false } = {}, db = pool) {
  return inTransaction(db, async (client) => {
    const visit = await lockVisit(client, visitId);
    if (visit.editing_by == null) return { editing: false };
    if (!isAdmin && !mayEdit(visit, actorId, isAdmin)) {
      throw fail(403, "Only the consultant or Chief who saw this patient can cancel this edit");
    }
    await client.query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1${visit.key.only()}`, [
      visitId,
    ]);
    await setEditing(client, visit, null);
    return { editing: false };
  });
}

const describe = (m) => [m.dose, m.frequency, m.timing].filter(Boolean).join(" · ");

async function activeChartIds(client, patientId, keys) {
  if (!keys.length) return [];
  const { rows } = await client.query(
    `SELECT id FROM medications
      WHERE patient_id = $1 AND is_active
        AND UPPER(COALESCE(NULLIF(pharmacy_match, ''), name)) = ANY($2::text[])`,
    [patientId, keys],
  );
  return rows.map((r) => r.id);
}

async function medicinesOf(
  client,
  { patient_id: patientId, consultation_id: consultationId, consult },
) {
  if (consult) {
    return (await consultMedicines(client, consult.id)).map((i) => ({
      ...i,
      name: i.medicine_name,
      is_active: i.change_type !== "stopped",
    }));
  }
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
  {
    actorId = null,
    isAdmin = false,
    reason = "",
    requireNextVisit = false,
    doctorDecides = false,
  } = {},
  db = pool,
) {
  const note = String(reason || "").trim();
  let visit;
  let summary;
  let followed;
  await inTransaction(db, async (client) => {
    visit = await lockVisit(client, visitId);
    if (visit.editing_by == null) {
      throw fail(409, "This consultation is not open for editing — press Edit medicines first");
    }
    assertEditable(visit, actorId, isAdmin);
    const { rows: clock } = await client.query(`SELECT ${IST_TODAY}::text AS today`);
    const editDate = clock[0].today;

    if (!visit.is_today && !doctorDecides) {
      const { rows: plan } = await client.query(
        `SELECT 1 FROM giniflow_care_plans
          WHERE visit_id = $1${visit.key.only()} AND next_visit_date >= $2::date`,
        [visitId, editDate],
      );
      if (!plan.length) {
        throw fail(409, "Set a next visit date of today or later before saving the changes");
      }
    }

    if (requireNextVisit) {
      const { rows: plan } = await client.query(
        `SELECT next_visit_date FROM giniflow_care_plans
          WHERE visit_id = $1${visit.key.only()}`,
        [visitId],
      );
      if (!plan[0]?.next_visit_date) {
        throw fail(409, "Set the next visit in the Care plan before saving the changes");
      }
    }

    const pending = doctorDecides ? 0 : await pendingProposalCount(visitId, client);
    if (doctorDecides) await approvePendingItems(client, visitId, actorId);
    if (pending) {
      throw Object.assign(
        fail(
          409,
          `${pending} proposal${pending === 1 ? "" : "s"} still to review — decide each one first`,
        ),
        { pendingProposals: pending },
      );
    }
    await acknowledgeBlocking(visitId, INTENDED_BY_PRESCRIBER, actorId, client);

    const before = await medicinesOf(client, visit);
    const { rows: items } = await client.query(
      `SELECT * FROM giniflow_rx_items
        WHERE visit_id = $1${visit.key.only()} ORDER BY sort_order, created_at`,
      [visitId],
    );
    const heldByOther = await keysHeldByOther(client, visitId, visit.key.id);
    if (visit.key.id) {
      await saveConsultMedicines(client, { visitId, consultId: visit.key.id, items });
    }
    await writeMedicines(client, {
      patientId: visit.patient_id,
      consultationId: visit.consultation_id,
      visitDate: editDate,
      items,
      replace: true,
      heldByOther,
    });

    const kept = items
      .filter((i) => i.change_type !== "stopped")
      .map((i) => keyOf(i.medicine_name, i.pharmacy_match));
    const droppedKeys = before
      .filter((m) => m.is_active)
      .map((m) => keyOf(m.name, m.pharmacy_match))
      .filter((k) => !kept.includes(k) && !heldByOther.has(k));
    const dropped = await activeChartIds(client, visit.patient_id, droppedKeys);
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

    const after = await medicinesOf(client, visit);
    summary = summarise(before, after);
    const entry = { at: new Date().toISOString(), by: actorId, reason: note || null, ...summary };
    await client.query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1${visit.key.only()}`, [
      visitId,
    ]);
    await setEditing(client, visit, null);
    if (visit.consult) {
      await client.query(
        `UPDATE giniflow_visit_consults SET amended_at = NOW(), amended_by = $2 WHERE id = $1`,
        [visit.consult.id, actorId],
      );
    }
    await client.query(
      `UPDATE giniflow_visits
          SET amended_at = NOW(), amended_by = $2,
              amendments = amendments || $3::jsonb
        WHERE id = $1`,
      [visitId, actorId, JSON.stringify([entry])],
    );
    followed = await followLatestPlanSafely(client, visitId, visit.key.side);
  });
  await announceFollowUp(followed);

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
  buildVisitPayloadFromDb(visit.patient_id, { appointmentId: visit.appointment_id, visitId })
    .then((payload) =>
      payload
        ? savePrescriptionForVisit(visit.patient_id, payload, {
            appointmentId: visit.appointment_id,
            visitId,
            consultationId: visit.consultation_id,
            source: "visit",
            editedVisitDate: visit.visit_date,
          })
        : null,
    )
    .catch((e) => console.warn("[giniflow consult edit] Rx re-issue failed:", e?.message));

  return { saved: true, consultationId: visit.consultation_id, ...summary };
}

export async function saveEditNextVisit(
  visitId,
  { nextVisitDate = null, ...rest } = {},
  { actorId = null, isAdmin = false } = {},
  db = pool,
) {
  let followed;
  const result = await inTransaction(db, async (client) => {
    const visit = await lockVisit(client, visitId);
    if (visit.editing_by == null || (!isAdmin && Number(visit.editing_by) !== Number(actorId))) {
      throw fail(
        403,
        "Press Edit medicines first — the next visit can be changed only while you edit",
      );
    }
    const saved = await writeVisitDates(client, visitId, { ...rest, nextVisitDate }, actorId);
    followed = await followLatestPlanSafely(client, visitId, visit.key.side);
    return { nextVisitDate: saved.next_visit_date || null };
  });
  await announceFollowUp(followed);
  return result;
}

export async function editingVisitOf(visitId, db = pool) {
  const consult = (await consultsOf(db, visitId))?.[currentSide()];
  if (consult) return consult.editing_by ?? null;
  const { rows } = await db.query(
    `SELECT (to_jsonb(v)->>'editing_by')::int AS editing_by FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  return rows[0]?.editing_by ?? null;
}

export async function editingRowOf(itemId, db = pool) {
  const { rows } = await db.query(`SELECT visit_id FROM giniflow_rx_items WHERE id = $1`, [itemId]);
  return rows.length ? editingVisitOf(rows[0].visit_id, db) : undefined;
}

export async function editState(visitId, { actorId = null, isAdmin = false } = {}, db = pool) {
  const key = await consultKey(db, visitId);
  const { rows } = await db.query(
    `SELECT v.current_status, v.assigned_doctor_id, v.assigned_sd_id,
            (to_jsonb(v)->>'rx_mo_id')::int AS rx_mo_id,
            v.visit_date = ${IST_TODAY} AS is_today,
            (to_jsonb(v)->>'editing_by')::int AS editing_by,
            to_jsonb(v)->>'editing_since' AS editing_since,
            to_jsonb(v)->>'amended_at' AS amended_at,
            (SELECT p.next_visit_date::text FROM giniflow_care_plans p
              WHERE p.visit_id = v.id${key.only("p")} LIMIT 1) AS next_visit_date,
            (SELECT p.next_visit_interval FROM giniflow_care_plans p
              WHERE p.visit_id = v.id${key.only("p")} LIMIT 1) AS next_visit_interval,
            (SELECT p.lab_at_gini FROM giniflow_care_plans p
              WHERE p.visit_id = v.id${key.only("p")} LIMIT 1) AS lab_at_gini,
            (SELECT p.lab_test_date::text FROM giniflow_care_plans p
              WHERE p.visit_id = v.id${key.only("p")} LIMIT 1) AS lab_test_date,
            (SELECT p.online_consult_date::text FROM giniflow_care_plans p
              WHERE p.visit_id = v.id${key.only("p")} LIMIT 1) AS online_consult_date,
            (SELECT p.online_consult_note FROM giniflow_care_plans p
              WHERE p.visit_id = v.id${key.only("p")} LIMIT 1) AS online_consult_note,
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
  const consult = (await consultsOf(db, visitId))?.[key.side];
  if (consult) {
    Object.assign(v, {
      assigned_doctor_id: consult.doctor_id,
      assigned_sd_id: null,
      rx_mo_id: await moOfDoctor(db, v.rx_mo_id, consult.doctor_id),
      editing_by: consult.editing_by,
      editing_name: consult.editing_name,
      editing_since: consult.editing_since,
      amended_at: consult.amended_at,
      finalized_by: consult.finalized_by,
      scribe_rx: consult.finalized_source === "scribe",
    });
  }
  const editing = v.editing_by
    ? { by: v.editing_by, name: v.editing_name, since: v.editing_since }
    : null;
  const finalized = consult
    ? consult.status === "done"
    : isFinalizedFor(v.current_status, await testsOptional(db, visitId));
  return {
    finalized,
    scribeRx: !!v.scribe_rx,
    isToday: !!v.is_today,
    editing,
    editingMine: !!editing && (isAdmin || Number(editing.by) === Number(actorId)),
    canEdit: finalized && !!v.scribe_rx && !editing && mayEdit(v, actorId, isAdmin),
    amendedAt: v.amended_at || null,
    nextVisit: {
      date: v.next_visit_date || "",
      interval: v.next_visit_interval || "",
      labAtGini: v.lab_at_gini ?? null,
      labTestDate: v.lab_test_date || "",
      onlineConsult: onlineConsultView(v),
    },
  };
}
