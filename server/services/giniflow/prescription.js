import pool from "../../config/db.js";
import { consultKey, consultKeyToWrite } from "./consultScope.js";
import { itemKey, keysHeldByOther } from "./consultMedicines.js";
import { inTransaction } from "../billing/transaction.js";
import { stripFormPrefix, canonicalMedKey } from "../medication/normalize.js";
import {
  SLOT_ORDER,
  whenToTakeFor,
  defaultTimeFor,
  cleanClockTimes,
} from "../../../shared/giniflowMedTiming.js";
import {
  applyStandardOrder,
  adoptChartOrder,
  CHART_ORDER_SQL,
  orderChartMedicines,
  rxOrderManual,
} from "../medication/rxOrder.js";

export const CHANGE_TYPES = ["continued", "changed", "new", "stopped", "paused"];
export { defaultTimeFor };

const ITEM_COLUMNS = `id, visit_id, source_medication_id, medicine_name, pharmacy_match,
  composition, dose, previous_dose, frequency, timing, timing_category, timing_categories,
  time_of_day::text AS time_of_day, times_of_day, route, form, duration, reason,
  patient_instruction, change_type, stop_reason, resume_on::text AS resume_on, hold_until, hold_reason,
  drug_class, sort_order,
  proposed_by, approval_status, decided_by, decided_at, decision_note,
  (SELECT COALESCE(d.short_name, d.name) FROM doctors d WHERE d.id = proposed_by) AS proposed_by_name`;

const withStock = async (items, db) => {
  if (!items.length) return items;
  const names = items.map((i) => i.pharmacy_match || i.medicine_name);
  const { rows } = await db.query(
    `SELECT medicine_name, stock_qty, reorder_level, price_per_unit, drug_class, alternatives
       FROM pharmacy_inventory
      WHERE UPPER(medicine_name) = ANY($1::text[])`,
    [names.map((n) => n.toUpperCase())],
  );
  const byName = new Map(rows.map((r) => [r.medicine_name.toUpperCase(), r]));
  return items.map((i) => {
    const stock = byName.get((i.pharmacy_match || i.medicine_name).toUpperCase()) || null;
    return {
      ...i,
      stock: stock
        ? {
            qty: stock.stock_qty,
            reorderLevel: stock.reorder_level,
            price: stock.price_per_unit,
            low: stock.stock_qty != null && stock.stock_qty <= (stock.reorder_level ?? 0),
            out: stock.stock_qty === 0,
          }
        : null,
    };
  });
};

export async function getChartMedicines(
  patientId,
  db = pool,
  { chart = "medications", stoppedBefore = null } = {},
) {
  const [{ rows: active }, { rows: external }, { rows: lastUpdatedRows }, { rows: stopped }] =
    await Promise.all([
      db.query(
        `SELECT m.id, m.name, m.pharmacy_match, m.composition, m.dose, m.frequency, m.timing,
                m.timing_category, m.time_of_day::text AS time_of_day, m.times_of_day, m.route,
                m.form, m.drug_class, m.clinical_note, m.med_group, m.when_to_take, m.sort_order,
                m.change_type, ${SEEDED_SLOTS} AS timing_categories, hold.hold_until, hold.resume_on::text AS resume_on,
                hold.hold_reason
           FROM ${chart} m
           ${LAST_HOLD_JOIN}
          WHERE m.patient_id = $1 AND m.is_active = true AND m.external_doctor IS NULL
          ORDER BY ${CHART_ORDER_SQL}`,
        [patientId],
      ),
      db.query(
        `SELECT id, name, composition, dose, frequency, timing, timing_category,
                time_of_day::text AS time_of_day, times_of_day, external_doctor, clinical_note,
                started_date::text AS since_date, notes, instructions
           FROM medications
          WHERE patient_id = $1 AND is_active = true AND external_doctor IS NOT NULL
          ORDER BY name`,
        [patientId],
      ),
      db.query(
        `SELECT max(COALESCE(updated_at, created_at))::date::text AS last_updated
           FROM medications WHERE patient_id = $1`,
        [patientId],
      ),
      db.query(
        `SELECT name AS medicine_name, stopped_date::text AS stopped_on, stop_reason, prescriber
           FROM medications
          WHERE patient_id = $1 AND is_active = false
            AND ($2::date IS NULL OR stopped_date < $2::date)
          ORDER BY stopped_date DESC NULLS LAST LIMIT 12`,
        [patientId, stoppedBefore],
      ),
    ]);
  const ordered = await orderChartMedicines(active.map((m) => ({ ...m, medicine_name: m.name })));
  return {
    activeMedications: await withStock(ordered, db),
    external,
    lastUpdated: lastUpdatedRows[0]?.last_updated || null,
    stopped,
  };
}

export async function getDraft(visitId, db = pool) {
  const [{ rows: visit }, key] = await Promise.all([
    db.query(
      `SELECT patient_id, current_status, visit_date::text AS visit_date
         FROM giniflow_visits WHERE id = $1`,
      [visitId],
    ),
    consultKey(db, visitId),
  ]);
  if (!visit.length) throw Object.assign(new Error("Visit not found"), { status: 404 });

  const [orderManual, { rows: items }, chart] = await Promise.all([
    rxOrderManual(visitId, db),
    db.query(
      `SELECT ${ITEM_COLUMNS},
              EXISTS (SELECT 1 FROM pharmacy_medicine_requests r
                       WHERE r.visit_id = giniflow_rx_items.visit_id
                         AND UPPER(BTRIM(r.medicine_name)) = UPPER(BTRIM(giniflow_rx_items.medicine_name))
                     ) AS typed_by_doctor,
              (EXISTS (SELECT 1 FROM medicine_collections mc
                        WHERE mc.medication_id = giniflow_rx_items.source_medication_id)
                OR EXISTS (SELECT 1 FROM pharmacy_bill_med_outcomes o
                            WHERE o.medication_id = giniflow_rx_items.source_medication_id)
              ) AS pharmacy_history
         FROM giniflow_rx_items WHERE visit_id = $1${key.only()} ORDER BY sort_order, created_at`,
      [visitId],
    ),
    getChartMedicines(visit[0].patient_id, db, {
      chart: key.chart,
      stoppedBefore: key.id ? visit[0].visit_date : null,
    }),
  ]);

  return {
    patientId: visit[0].patient_id,
    items: await withStock(items, db),
    ...chart,
    started: items.length > 0,
    orderManual,
  };
}

export const LAST_HOLD_JOIN = `LEFT JOIN LATERAL (
  SELECT h.hold_until, h.resume_on, h.hold_reason
    FROM giniflow_rx_items h
    JOIN giniflow_visits hv ON hv.id = h.visit_id
   WHERE hv.patient_id = m.patient_id
     AND h.change_type = 'paused'
     AND UPPER(BTRIM(COALESCE(h.pharmacy_match, h.medicine_name)))
         = UPPER(BTRIM(COALESCE(m.pharmacy_match, m.name)))
   ORDER BY hv.visit_date DESC, h.updated_at DESC
   LIMIT 1
) hold ON m.change_type = 'paused'`;

export const SEEDED_SLOTS = `COALESCE(
  (SELECT ARRAY_AGG(k) FROM (
     SELECT CASE lower(btrim(w::text))
              WHEN 'fasting' THEN 'fasting'
              WHEN 'before breakfast' THEN 'before_breakfast'
              WHEN 'after breakfast' THEN 'after_breakfast'
              WHEN 'before lunch' THEN 'before_lunch'
              WHEN 'after lunch' THEN 'after_lunch'
              WHEN 'before dinner' THEN 'before_dinner'
              WHEN 'after dinner' THEN 'after_dinner'
              WHEN 'at bedtime' THEN 'bedtime'
              WHEN 'sos only' THEN 'sos'
              WHEN 'any time' THEN 'any_time'
            END AS k
       FROM unnest(COALESCE(m.when_to_take, '{}')) w) t
    WHERE k IS NOT NULL),
  CASE WHEN m.timing_category IS NOT NULL THEN ARRAY[m.timing_category] END
)`;

const SEEDED_FIELDS = {
  composition: "m.composition",
  dose: "m.dose",
  frequency: "m.frequency",
  timing: "m.timing",
  timing_category: "m.timing_category",
  timing_categories: SEEDED_SLOTS,
  time_of_day: "m.time_of_day",
  times_of_day: "m.times_of_day",
  route: "m.route",
  form: "m.form",
};

const insertFromChart = (client, visitId, key, { after = null } = {}) =>
  client.query(
    `INSERT INTO giniflow_rx_items
         (visit_id${key.column}, source_medication_id, medicine_name, pharmacy_match, composition, dose,
          frequency, timing, timing_category, timing_categories, time_of_day, times_of_day,
          route, form, drug_class, reason, change_type, sort_order)
       SELECT $1${key.value}, (SELECT live.id FROM medications live WHERE live.id = m.id),
              m.name, m.pharmacy_match, m.composition, m.dose, m.frequency, m.timing, m.timing_category, ${SEEDED_SLOTS},
              m.time_of_day, m.times_of_day, m.route, m.form,
              m.drug_class, m.clinical_note, 'continued',
              (SELECT COALESCE(MAX(i.sort_order), 0) FROM giniflow_rx_items i
                WHERE i.visit_id = $1${key.only("i")})
                + row_number() OVER (ORDER BY ${CHART_ORDER_SQL})
         FROM ${key.chart} m
         JOIN giniflow_visits v ON v.id = $1
        WHERE m.patient_id = v.patient_id AND m.is_active = true AND m.external_doctor IS NULL
          AND ($2::timestamptz IS NULL
               OR (m.created_at > $2 AND NOT EXISTS (
                     SELECT 1 FROM giniflow_rx_items i
                      WHERE i.visit_id = $1${key.only("i")} AND i.source_medication_id = m.id)))
       RETURNING id`,
    [visitId, after],
  );

async function refreshUntouchedDraft(client, visitId, key) {
  if (key.chart !== "medications") return 0;
  const { rows } = await client.query(
    `SELECT MIN(created_at)::text AS seeded_at,
            BOOL_AND(change_type = 'continued' AND updated_at = created_at
                     AND source_medication_id IS NOT NULL) AS untouched
       FROM giniflow_rx_items WHERE visit_id = $1${key.only()}`,
    [visitId],
  );
  if (!rows[0].untouched) return 0;
  const fields = Object.entries(SEEDED_FIELDS);
  const dropped = await client.query(
    `DELETE FROM giniflow_rx_items i
      WHERE i.visit_id = $1${key.only("i")}
        AND NOT EXISTS (SELECT 1 FROM medications m
                         WHERE m.id = i.source_medication_id AND m.is_active)`,
    [visitId],
  );
  const changed = await client.query(
    `UPDATE giniflow_rx_items i SET ${fields.map(([field, value]) => `${field} = ${value}`).join(", ")}
       FROM medications m
      WHERE i.visit_id = $1${key.only("i")} AND m.id = i.source_medication_id
        AND (${fields.map(([field]) => `i.${field}`).join(", ")})
            IS DISTINCT FROM (${fields.map(([, value]) => value).join(", ")})`,
    [visitId],
  );
  const added = await insertFromChart(client, visitId, key, { after: rows[0].seeded_at });
  if (added.rowCount) await applyStandardOrder(client, visitId);
  return dropped.rowCount + changed.rowCount + added.rowCount;
}

export async function seedDraftOn(client, visitId) {
  const key = await consultKeyToWrite(client, visitId);
  const { rows: existing } = await client.query(
    `SELECT count(*)::int AS n FROM giniflow_rx_items WHERE visit_id = $1${key.only()}`,
    [visitId],
  );
  if (existing[0].n > 0) {
    const refreshed = await refreshUntouchedDraft(client, visitId, key);
    return { seeded: 0, refreshed, reason: "draft already started" };
  }

  const { rows } = await insertFromChart(client, visitId, key);
  if (rows.length) await adoptChartOrder(client, visitId);
  return { seeded: rows.length };
}

// The standalone entry, unchanged from outside: the route still calls this.
export async function seedDraftFromRegimen(visitId, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM giniflow_visits WHERE id = $1 FOR UPDATE`, [visitId]);
    const result = await seedDraftOn(client, visitId);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export const orderTimes = cleanClockTimes;

export const orderSlots = (slots) =>
  [...new Set((slots || []).filter((s) => SLOT_ORDER.has(s)))].sort(
    (a, b) => SLOT_ORDER.get(a) - SLOT_ORDER.get(b),
  );

const normaliseItem = (item) => {
  const { name: cleanName, form: detectedForm } = stripFormPrefix(item.medicineName || "");
  const name = cleanName || item.medicineName;
  const slots = orderSlots(
    item.timingCategories?.length ? item.timingCategories : [item.timingCategory],
  );
  const primary = slots[0] ?? item.timingCategory ?? null;
  const times = orderTimes(item.timesOfDay);
  return {
    name,
    pharmacyMatch: item.pharmacyMatch || canonicalMedKey(name) || null,
    form: item.form || detectedForm || null,
    timingCategory: primary,
    timingCategories: slots.length ? slots : null,
    timeOfDay: times[0] || item.timeOfDay || null,
    timesOfDay: times.length ? times : null,
  };
};

export async function decideItem(itemId, { status, note = null }, actorId = null, db = pool) {
  if (!["approved", "adjusted", "rejected"].includes(status)) {
    throw Object.assign(new Error(`Unknown decision: ${status}`), { status: 400 });
  }
  if (status === "rejected" && !note) {
    throw Object.assign(new Error("Rejecting a proposal needs a reason"), { status: 400 });
  }

  const { rows } = await db.query(
    `SELECT id, visit_id, source_medication_id, approval_status
       FROM giniflow_rx_items WHERE id = $1`,
    [itemId],
  );
  if (!rows.length) throw Object.assign(new Error("Row not found"), { status: 404 });
  if (!rows[0].approval_status) {
    throw Object.assign(new Error("This row is not a proposal"), { status: 409 });
  }

  // A rejected addition leaves nothing behind — the patient was not on it.
  if (status === "rejected" && !rows[0].source_medication_id) {
    await db.query(`DELETE FROM giniflow_rx_items WHERE id = $1`, [itemId]);
    return { decided: status, removed: true };
  }

  const { rows: updated } = await db.query(
    `UPDATE giniflow_rx_items
        SET approval_status = $2, decided_by = $3, decided_at = NOW(),
            decision_note = $4, updated_at = NOW()
      WHERE id = $1
      RETURNING ${ITEM_COLUMNS}`,
    [itemId, status, actorId, note],
  );
  return updated[0];
}

export async function approvePendingItems(client, visitId, actorId = null) {
  const key = await consultKeyToWrite(client, visitId);
  const { rowCount } = await client.query(
    `UPDATE giniflow_rx_items
        SET approval_status = 'approved', decided_by = $2, decided_at = NOW(), updated_at = NOW()
      WHERE visit_id = $1${key.only()} AND approval_status = 'pending'`,
    [visitId, actorId],
  );
  return rowCount;
}

async function lockVisit(client, visitId) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM giniflow_visits WHERE id = $1 FOR UPDATE`,
    [visitId],
  );
  if (!rowCount) throw Object.assign(new Error("Visit not found"), { status: 404 });
}

const onOwnVisit = (itemId, work, db) =>
  inTransaction(async (client) => {
    const { rows } = await client.query(`SELECT visit_id FROM giniflow_rx_items WHERE id = $1`, [
      itemId,
    ]);
    if (!rows.length) throw Object.assign(new Error("Draft row not found"), { status: 404 });
    await lockVisit(client, rows[0].visit_id);
    return work(client);
  }, db);

async function assertNotActiveElsewhere(client, itemId) {
  const { rows } = await client.query(
    `SELECT other.id, other.medicine_name
       FROM giniflow_rx_items own
       JOIN giniflow_rx_items other
         ON other.visit_id = own.visit_id AND other.id <> own.id
        AND (to_jsonb(other)->>'consult_id') IS NOT DISTINCT FROM (to_jsonb(own)->>'consult_id')
        AND UPPER(COALESCE(other.pharmacy_match, other.medicine_name))
            = UPPER(COALESCE(own.pharmacy_match, own.medicine_name))
      WHERE own.id = $1 AND own.change_type = 'stopped' AND other.change_type <> 'stopped'
      LIMIT 1`,
    [itemId],
  );
  if (rows.length) {
    throw Object.assign(
      new Error(
        `${rows[0].medicine_name} is already active on another line of this prescription — edit that line, or remove it first`,
      ),
      { status: 409, existingItemId: rows[0].id },
    );
  }
}

const reactivate = (itemId, work, db) =>
  onOwnVisit(
    itemId,
    async (client) => {
      await assertNotActiveElsewhere(client, itemId);
      return work(client);
    },
    db,
  );

async function addItemOn(db, visitId, item) {
  const n = normaliseItem(item);
  const proposedBy = item.proposedBy ?? null;
  const approvalStatus = proposedBy ? "pending" : null;
  const key = await consultKeyToWrite(db, visitId);

  const { rows: clash } = await db.query(
    `SELECT id, medicine_name, change_type FROM giniflow_rx_items
      WHERE visit_id = $1${key.only()} AND change_type <> 'stopped'
        AND UPPER(COALESCE(pharmacy_match, medicine_name)) = UPPER($2)
      LIMIT 1`,
    [visitId, n.pharmacyMatch || n.name],
  );
  if (clash.length) {
    throw Object.assign(
      new Error(
        `${clash[0].medicine_name} is already in this prescription — edit that row instead`,
      ),
      { status: 409, existingItemId: clash[0].id },
    );
  }

  const { rows } = await db.query(
    `INSERT INTO giniflow_rx_items
       (visit_id${key.column}, source_medication_id, medicine_name, pharmacy_match, composition, dose,
        previous_dose, frequency, timing, timing_category, timing_categories, time_of_day,
        route, form, duration, reason, patient_instruction, change_type, drug_class,
        proposed_by, approval_status, times_of_day, sort_order)
     VALUES ($1${key.value},$2,$3,$4,$5,$6,$7,$8,$9,$10,$21::text[],$11::time,$12,$13,$14,$15,$16,$17,$18,$19,$20,
             $22::text[],
             COALESCE((SELECT MAX(sort_order) + 1 FROM giniflow_rx_items
                        WHERE visit_id = $1${key.only()}), 1))
     RETURNING ${ITEM_COLUMNS}`,
    [
      visitId,
      item.sourceMedicationId ?? null,
      n.name,
      n.pharmacyMatch,
      item.composition ?? null,
      item.dose ?? null,
      item.previousDose ?? null,
      item.frequency ?? null,
      item.timing ?? null,
      n.timingCategory,
      n.timeOfDay,
      item.route ?? "Oral",
      n.form,
      item.duration ?? null,
      item.reason ?? null,
      item.patientInstruction ?? null,
      item.changeType ?? "new",
      item.drugClass ?? null,
      proposedBy,
      approvalStatus,
      n.timingCategories,
      n.timesOfDay,
    ],
  );
  await applyStandardOrder(db, visitId);
  return rows[0];
}

export const addItem = (visitId, item, db = pool) =>
  inTransaction(async (client) => {
    await lockVisit(client, visitId);
    return addItemOn(client, visitId, item);
  }, db);

export const updateItem = (itemId, patch, db = pool) =>
  patch.changeType && patch.changeType !== "stopped"
    ? reactivate(itemId, (client) => updateItemOn(client, itemId, patch), db)
    : updateItemOn(db, itemId, patch);

async function updateItemOn(db, itemId, patch) {
  const slots = orderSlots(
    patch.timingCategories?.length ? patch.timingCategories : [patch.timingCategory],
  );
  const timesGiven = Array.isArray(patch.timesOfDay);
  const times = orderTimes(patch.timesOfDay);
  const { rows } = await db.query(
    `UPDATE giniflow_rx_items
        SET dose = COALESCE($2, dose),
            previous_dose = CASE
              WHEN $2 IS NOT NULL AND $2 IS DISTINCT FROM dose AND change_type = 'continued'
                THEN dose ELSE previous_dose END,
            change_type = CASE
              WHEN $2 IS NOT NULL AND $2 IS DISTINCT FROM dose AND change_type = 'continued'
                THEN 'changed' ELSE COALESCE($9, change_type) END,
            frequency = COALESCE($3, frequency),
            timing = CASE
              WHEN ($12::text[] IS NOT NULL AND $12::text[] IS DISTINCT FROM timing_categories)
                OR ($14 AND $15::text[] IS DISTINCT FROM times_of_day)
                THEN NULL ELSE timing END,
            timing_category = COALESCE($4, timing_category),
            timing_categories = COALESCE($12::text[], timing_categories),
            time_of_day = CASE WHEN $14 THEN ($15::text[])[1]::time
                               ELSE COALESCE($5::time, time_of_day) END,
            times_of_day = CASE WHEN $14 THEN $15::text[] ELSE times_of_day END,
            duration = COALESCE($6, duration),
            reason = COALESCE($7, reason),
            patient_instruction = COALESCE($8, patient_instruction),
            route = COALESCE($10, route),
            form = COALESCE($13, form),
            -- Editing a pending proposal IS the "Adjust" decision (addendum
            -- v1.1 §3): the doctor changed it and kept it, which is not the same
            -- as approving it as proposed. A row that was never a proposal is
            -- untouched here.
            approval_status = CASE
              WHEN approval_status = 'pending' THEN 'adjusted' ELSE approval_status END,
            decided_by = CASE
              WHEN approval_status = 'pending' THEN $11 ELSE decided_by END,
            decided_at = CASE
              WHEN approval_status = 'pending' THEN NOW() ELSE decided_at END,
            updated_at = NOW()
      WHERE id = $1
      RETURNING ${ITEM_COLUMNS}`,
    [
      itemId,
      patch.dose ?? null,
      patch.frequency ?? null,
      slots[0] ?? patch.timingCategory ?? null,
      patch.timeOfDay ?? null,
      patch.duration ?? null,
      patch.reason ?? null,
      patch.patientInstruction ?? null,
      patch.changeType ?? null,
      patch.route ?? null,
      patch.actorId ?? null,
      slots.length ? slots : null,
      patch.form || null,
      timesGiven,
      times.length ? times : null,
    ],
  );
  if (!rows.length) throw Object.assign(new Error("Draft row not found"), { status: 404 });
  return rows[0];
}

export async function removeItem(itemId, db = pool) {
  const { rows } = await db.query(
    `DELETE FROM giniflow_rx_items WHERE id = $1 RETURNING id, source_medication_id`,
    [itemId],
  );
  if (!rows.length) throw Object.assign(new Error("Draft row not found"), { status: 404 });
  return { removed: rows[0].id };
}

export async function deleteItemPermanently(itemId, actorId = null, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT i.id, i.visit_id, i.medicine_name, i.pharmacy_match, m.id AS medication_id,
              v.patient_id, to_jsonb(i)->>'consult_id' AS consult_id
         FROM giniflow_rx_items i
         JOIN giniflow_visits v ON v.id = i.visit_id
         LEFT JOIN medications m
           ON m.id = i.source_medication_id AND m.patient_id = v.patient_id
        WHERE i.id = $1
        FOR UPDATE OF i`,
      [itemId],
    );
    if (!rows.length) throw Object.assign(new Error("Draft row not found"), { status: 404 });
    const { visit_id: visitId, patient_id: patientId, consult_id: consultId } = rows[0];
    const held = await keysHeldByOther(client, visitId, consultId);
    const medicationId = held.has(itemKey(rows[0])) ? null : rows[0].medication_id;

    await client.query(`DELETE FROM giniflow_rx_items WHERE id = $1`, [itemId]);
    if (medicationId) {
      await client.query(
        `INSERT INTO medication_deletions
           (medication_id, patient_id, medicine_name, visit_id, rx_item_id, deleted_by,
            medication, collections, outcomes)
         SELECT m.id, m.patient_id, m.name, $2, $3, $4, to_jsonb(m),
                COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.collected_date)
                            FROM medicine_collections c WHERE c.medication_id = m.id), '[]'),
                COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.decided_at)
                            FROM pharmacy_bill_med_outcomes o WHERE o.medication_id = m.id), '[]')
           FROM medications m
          WHERE m.id = $1 AND m.patient_id = $5`,
        [medicationId, visitId, itemId, actorId, patientId],
      );
      await client.query(`DELETE FROM medications WHERE id = $1`, [medicationId]);
    }
    await client.query("COMMIT");
    return { removed: itemId, chartRemoved: !!medicationId };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export const pauseItem = (itemId, hold = {}, db = pool) =>
  reactivate(itemId, (client) => pauseItemOn(client, itemId, hold), db);

async function pauseItemOn(db, itemId, { weeks = null, until = "date", reason = null }) {
  if (until === "date" && !(Number.isInteger(weeks) && weeks > 0)) {
    throw Object.assign(new Error("Choose how many weeks to hold the medicine for"), {
      status: 400,
    });
  }
  const { rows } = await db.query(
    `UPDATE giniflow_rx_items i
        SET change_type = 'paused',
            hold_until = $3,
            hold_reason = $4,
            resume_on = CASE
              WHEN $3 = 'date' THEN CURRENT_DATE + ($2::int * 7)
              WHEN $3 = 'next_visit' THEN (SELECT cp.next_visit_date FROM giniflow_care_plans cp
                                             WHERE cp.visit_id = i.visit_id
                                               AND (to_jsonb(cp)->>'consult_id')
                                                   IS NOT DISTINCT FROM (to_jsonb(i)->>'consult_id')
                                             LIMIT 1)
              END,
            updated_at = NOW()
      WHERE i.id = $1 RETURNING ${ITEM_COLUMNS}`,
    [itemId, until === "date" ? weeks : null, until, reason?.trim() || null],
  );
  if (!rows.length) throw Object.assign(new Error("Draft row not found"), { status: 404 });
  return rows[0];
}

export async function stopItem(itemId, reason, db = pool) {
  if (!reason || !reason.trim()) {
    throw Object.assign(new Error("Stopping a medicine needs a reason"), { status: 400 });
  }
  const { rows } = await db.query(
    `UPDATE giniflow_rx_items
        SET change_type = 'stopped', stop_reason = $2, updated_at = NOW()
      WHERE id = $1 RETURNING ${ITEM_COLUMNS}`,
    [itemId, reason.trim()],
  );
  if (!rows.length) throw Object.assign(new Error("Draft row not found"), { status: 404 });
  return rows[0];
}

export const resumeItem = (itemId, db = pool) =>
  reactivate(itemId, (client) => resumeItemOn(client, itemId), db);

async function resumeItemOn(db, itemId) {
  const { rows } = await db.query(
    `UPDATE giniflow_rx_items
        SET change_type = 'continued', resume_on = NULL, hold_until = NULL, hold_reason = NULL,
            stop_reason = NULL,
            updated_at = NOW()
      WHERE id = $1 RETURNING ${ITEM_COLUMNS}`,
    [itemId],
  );
  if (!rows.length) throw Object.assign(new Error("Draft row not found"), { status: 404 });
  return rows[0];
}

const DOSAGE_FORM =
  /^(tab|tabs|tablet|tablets|cap|caps|capsule|capsules|inj|injection|syp|syr|syrup|susp|suspension|drop|drops|oint|ointment|gel|cream|sachet)\.?$/i;

export async function searchMedicines(query, db = pool) {
  const q = (query || "").trim();
  const words = q.split(/\s+/).filter(Boolean);
  while (words.length && DOSAGE_FORM.test(words[0])) words.shift();
  const core = words.join(" ");
  if (core.length < 2) return [];
  const term = core.replace(/[%_\\]/g, "\\$&");

  const { rows } = await db.query(
    `WITH prescribed AS (
       -- Grouped on the canonical dispensing key, not the raw name.
       --
       -- medications is 181,703 rows in 34,105 spellings, and a search for
       -- "atc" returned twelve of them for one drug: Atchol, Atchol 20,
       -- Atchol 20mg, Atchol-F, ATCHOL 10 TAB, plus the typos Atcol, Atcholf
       -- and Atcohol. Every one is a real prescription, so none can be deleted,
       -- but they are one medicine and the picker should say so.
       --
       -- pharmacy_match already collapses them — 12 spellings behind ATCHOL,
       -- 11 behind ATCHOL F — because canonicalMedKey strips the TAB/CAP/INJ
       -- prefix and the case. It is null on roughly half the table, so the name
       -- is the fallback and those rows behave exactly as they did before.
       --
       -- The spelling shown is the one prescribed most often, and the count is
       -- the whole group: "Atchol · 3,373×" rather than twelve rows summing to
       -- the same thing.
       SELECT DISTINCT ON (grp) name, composition, drug_class, uses
         FROM (
           SELECT UPPER(COALESCE(NULLIF(BTRIM(m.pharmacy_match), ''), m.name)) AS grp,
                  m.name, m.composition, m.drug_class, m.updated_at,
                  count(*) OVER (
                    PARTITION BY UPPER(COALESCE(NULLIF(BTRIM(m.pharmacy_match), ''), m.name))
                  ) AS uses,
                  count(*) OVER (
                    PARTITION BY UPPER(COALESCE(NULLIF(BTRIM(m.pharmacy_match), ''), m.name)), m.name
                  ) AS spelling_uses
             FROM medications m
            -- Only the name is searched. pharmacy_match is derived FROM the
            -- name, so it can never match a term the name misses — checked
            -- across several terms, zero such rows — and the extra OR widened
            -- the scan for nothing.
            WHERE m.name ILIKE '%' || $1 || '%'
         ) g
        ORDER BY grp, spelling_uses DESC, updated_at DESC NULLS LAST
     ),
     master AS (
       SELECT unnest(COALESCE(brand_names, ARRAY[generic_name])) AS name,
              generic_name AS composition, drug_class, 0::bigint AS uses
         FROM drug_master
        WHERE generic_name ILIKE '%' || $1 || '%'
           OR EXISTS (SELECT 1 FROM unnest(COALESCE(brand_names, '{}')) b WHERE b ILIKE '%' || $1 || '%')
     ),
     formulary AS (
       SELECT brand AS name, molecule AS composition, drug_class, 0::bigint AS uses
         FROM mhg_drug_formulary
        WHERE brand ILIKE '%' || $1 || '%' OR molecule ILIKE '%' || $1 || '%'
     ),
     all_hits AS (
       SELECT * FROM prescribed UNION ALL SELECT * FROM master UNION ALL SELECT * FROM formulary
     ),
     deduped AS (
       SELECT DISTINCT ON (UPPER(name)) name, composition, drug_class, uses
         FROM all_hits
        WHERE name IS NOT NULL AND length(trim(name)) > 1
        ORDER BY UPPER(name), uses DESC
     )
     -- Rank BEFORE the limit. Ordering by name and then cutting at 40 dropped
     -- the obvious answer: a search for "metfor" lost "Metformin" itself behind
     -- forty alphabetically earlier combination brands.
     SELECT name, composition, drug_class, uses
       FROM deduped
      ORDER BY CASE
                 WHEN LOWER(name) = LOWER($2) THEN 0
                 WHEN LOWER(name) LIKE LOWER($2) || '%' THEN 1
                 ELSE 2
               END,
               uses DESC,
               length(name)
      LIMIT 24`,
    [term, q],
  );

  const ranked = rows.map((r) => ({ ...r, name: r.name.trim() })).slice(0, 12);

  const { rows: stockRows } = await db.query(
    `SELECT medicine_name, stock_qty, price_per_unit, drug_class
       FROM pharmacy_inventory WHERE UPPER(medicine_name) = ANY($1::text[])`,
    [ranked.map((r) => r.name.toUpperCase())],
  );
  const byName = new Map(stockRows.map((r) => [r.medicine_name.toUpperCase(), r]));

  return ranked.map((r) => {
    const stock = byName.get(r.name.toUpperCase()) || null;
    return {
      name: r.name,
      composition: r.composition || null,
      drugClass: r.drug_class || stock?.drug_class || null,
      timesPrescribed: Number(r.uses) || 0,
      stock: stock
        ? { qty: stock.stock_qty, price: stock.price_per_unit, out: stock.stock_qty === 0 }
        : null,
    };
  });
}

export async function alternativesFor(medicineName, db = pool) {
  const { rows } = await db.query(
    `SELECT drug_class, alternatives FROM pharmacy_inventory
      WHERE UPPER(medicine_name) = UPPER($1)`,
    [medicineName],
  );
  if (!rows.length) return { known: false, alternatives: [] };

  const { rows: alts } = await db.query(
    `SELECT medicine_name, stock_qty, price_per_unit
       FROM pharmacy_inventory
      WHERE (UPPER(medicine_name) = ANY($1::text[])
             OR ($2::text IS NOT NULL AND drug_class = $2))
        AND UPPER(medicine_name) <> UPPER($3)
        AND COALESCE(stock_qty, 0) > 0
      ORDER BY stock_qty DESC LIMIT 8`,
    [(rows[0].alternatives || []).map((a) => a.toUpperCase()), rows[0].drug_class, medicineName],
  );
  return {
    known: true,
    alternatives: alts.map((a) => ({
      name: a.medicine_name,
      qty: a.stock_qty,
      price: a.price_per_unit,
    })),
  };
}

export async function removeExternal(patientId, medicationId, db = pool) {
  const { rows } = await db.query(
    `UPDATE medications
        SET is_active = false, stopped_date = CURRENT_DATE,
            stop_reason = 'Removed from the medicines typed by doctor', updated_at = NOW()
      WHERE id = $1 AND patient_id = $2 AND is_active = true AND external_doctor IS NOT NULL
      RETURNING id, name`,
    [medicationId, patientId],
  );
  if (!rows[0]) {
    throw Object.assign(new Error("This medicine was already removed or is not a typed medicine"), {
      status: 404,
    });
  }
  return rows[0];
}

export async function addExternal(patientId, med, db = pool) {
  const { name: cleanName, form: detectedForm } = stripFormPrefix(med.medicineName || "");
  const name = cleanName || med.medicineName;
  const form = med.form || detectedForm;
  const slots = orderSlots(
    med.timingCategories?.length ? med.timingCategories : [med.timingCategory],
  );
  const whenToTake = whenToTakeFor(slots);
  const times = cleanClockTimes(med.timesOfDay);
  const { rows } = await db.query(
    `INSERT INTO medications
       (patient_id, name, pharmacy_match, composition, dose, frequency, timing,
        timing_category, when_to_take, time_of_day, form, external_doctor, med_group,
        interaction_flag, started_date, is_active, is_new, external_specialty,
        external_hospital, external_condition, instructions, times_of_day)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$17::when_to_take_pill[],$9::time,$10,$11,'external',
             $12,$13,true,false,$14,$15,$16,$18,$19::text[])
     ON CONFLICT (patient_id, UPPER(COALESCE(pharmacy_match, name))) WHERE is_active = true
     DO UPDATE SET dose = EXCLUDED.dose, frequency = EXCLUDED.frequency,
                   timing = EXCLUDED.timing, timing_category = EXCLUDED.timing_category,
                   when_to_take = COALESCE(EXCLUDED.when_to_take, medications.when_to_take),
                   time_of_day = EXCLUDED.time_of_day,
                   times_of_day = EXCLUDED.times_of_day,
                   form = COALESCE(EXCLUDED.form, medications.form),
                   external_doctor = EXCLUDED.external_doctor,
                   external_specialty = EXCLUDED.external_specialty,
                   external_hospital = EXCLUDED.external_hospital,
                   external_condition = EXCLUDED.external_condition,
                   instructions = COALESCE(EXCLUDED.instructions, medications.instructions),
                   interaction_flag = EXCLUDED.interaction_flag, updated_at = NOW()
     RETURNING id, name, dose, external_doctor`,
    [
      patientId,
      name,
      canonicalMedKey(name) || null,
      med.composition ?? null,
      med.dose ?? null,
      med.frequency ?? null,
      med.timing ?? null,
      slots[0] ?? med.timingCategory ?? null,
      times[0] || med.timeOfDay || null,
      form,
      med.prescriberName,

      med.interactionFlag ?? null,
      med.sinceDate || null,

      med.prescriberSpecialty ?? null,
      med.prescriberHospital ?? null,
      med.condition ?? null,
      whenToTake.length ? whenToTake : null,
      med.instructions || null,
      times.length ? times : null,
    ],
  );
  return rows[0];
}
