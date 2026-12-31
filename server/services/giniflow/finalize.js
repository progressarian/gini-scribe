import pool from "../../config/db.js";
import { firstDateWithRoom } from "./followUpLoad.js";
import { skipOffDaysForVisit } from "../slots/profileRules.js";
import { advanceStatus } from "./statusEngine.js";
import { finishConsultIn } from "./consultFinish.js";
import { announceFollowUp, followLatestPlanSafely } from "./ghmFollowUp.js";
import { assertSideMayStart, consultsOf } from "./visitConsults.js";
import { atSide, consultKey, consultKeyToWrite, currentSide } from "./consultScope.js";
import {
  assertNoRepeatedMedicine,
  itemKey,
  keepStartingMedicines,
  keysHeldByOther,
  saveConsultMedicines,
} from "./consultMedicines.js";
import { markMedicationVisitStatus } from "../medication/visitStatus.js";
import { savePrescriptionForVisit, buildVisitPayloadFromDb } from "../prescriptionAutoSave.js";
import { referralsForVisit, generateLetter } from "./referralsStation.js";
import { saveCarePlan } from "./doctorStation.js";
import { orderTests } from "./moStation.js";
import { checkVisit, acknowledgeBlocking } from "./interactions.js";
import { INTENDED_BY_PRESCRIBER } from "../../../shared/giniflowInteractions.js";
import { whenToTakeFor } from "../../../shared/giniflowMedTiming.js";
import { DISPENSABLE } from "./draftRxMeds.js";
import { saveChartOrder } from "../medication/rxOrder.js";
import { getTestsHold, testsOptional } from "./testsHold.js";
import { UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";
import { CHAIN, CHIEF_WORK_STATUSES } from "../../../shared/giniflowStatus.js";
import { approvePendingItems } from "./prescription.js";
import { LAB_PLAN_MESSAGES, labPlanProblem } from "../../../shared/followUp.js";

const DOCTOR_FINALIZE_FROM = [
  ...CHAIN.slice(CHAIN.indexOf("checked_in"), CHAIN.indexOf("doctor_done")),
  "blocked_reports",
];

export async function pendingProposalCount(visitId, db = pool) {
  const key = await consultKey(db, visitId);
  const { rows } = await db.query(
    `SELECT (SELECT count(*) FROM giniflow_rx_proposals
              WHERE visit_id = $1${key.only()} AND status = 'proposed')
          + (SELECT count(*) FROM giniflow_rx_items
              WHERE visit_id = $1${key.only()} AND approval_status = 'pending')
          + (SELECT count(*) FROM giniflow_plan_suggestions
              WHERE visit_id = $1${key.only()} AND status = 'proposed') AS n`,
    [visitId],
  );
  return Number(rows[0].n);
}

const CHART_VALUES_AN_EDIT_REPLACES = [
  "dose",
  "previous_dose",
  "frequency",
  "timing",
  "timing_category",
  "time_of_day",
  "times_of_day",
  "clinical_note",
  "instructions",
];

const UNSLOTTED_WHEN_TO_TAKE = `NULLIF(
  ARRAY(SELECT w FROM unnest(medications.when_to_take) w WHERE w::text = 'With milk'), '{}')`;

const conflictValue = (column, replace) =>
  replace && CHART_VALUES_AN_EDIT_REPLACES.includes(column)
    ? `${column} = EXCLUDED.${column}`
    : `${column} = COALESCE(EXCLUDED.${column}, medications.${column})`;

export async function writeMedicines(
  client,
  { patientId, consultationId, visitDate, items, replace = false, heldByOther = new Set() },
) {
  assertNoRepeatedMedicine(items);
  // ── 2. Medicines ─────────────────────────────────────────────────────────
  const held = (i) => heldByOther.has(itemKey(i));
  const stopped = items.filter((i) => i.change_type === "stopped" && !held(i));
  const active = items.filter((i) => DISPENSABLE.includes(i.change_type));
  const paused = items.filter((i) => i.change_type === "paused" && !held(i));
  if (stopped.length) {
    await client.query(
      `DELETE FROM medications old
        WHERE old.patient_id = $1
          AND old.is_active = false
          AND UPPER(COALESCE(old.pharmacy_match, old.name)) = ANY($2::text[])
          AND EXISTS (
            SELECT 1 FROM medications cur
             WHERE cur.patient_id = old.patient_id
               AND cur.is_active = true
               AND UPPER(COALESCE(cur.pharmacy_match, cur.name))
                   = UPPER(COALESCE(old.pharmacy_match, old.name)))`,
      [patientId, stopped.map((i) => (i.pharmacy_match || i.medicine_name).toUpperCase())],
    );

    await client.query(
      `UPDATE medications m
          SET is_active = false,
              stopped_date = COALESCE(m.stopped_date, CURRENT_DATE),
              stop_reason = COALESCE(t.stop_reason, m.stop_reason),
              change_type = 'stopped',
              consultation_id = $2,
              updated_at = NOW()
         FROM UNNEST($3::text[], $4::text[]) AS t(key, stop_reason)
        WHERE m.patient_id = $1
          AND m.is_active = true
          AND UPPER(COALESCE(m.pharmacy_match, m.name)) = UPPER(t.key)`,
      [
        patientId,
        consultationId,
        stopped.map((i) => i.pharmacy_match || i.medicine_name),
        stopped.map((i) => i.stop_reason || "Stopped at consultation"),
      ],
    );
  }
  if (paused.length) {
    await client.query(
      `UPDATE medications m
          SET change_type = 'paused',
              consultation_id = $2,
              updated_at = NOW()
         FROM UNNEST($3::text[]) AS t(key)
        WHERE m.patient_id = $1 AND m.is_active = true
          AND UPPER(COALESCE(m.pharmacy_match, m.name)) = UPPER(t.key)`,
      [patientId, consultationId, paused.map((i) => i.pharmacy_match || i.medicine_name)],
    );
  }

  if (active.length) {
    await client.query(
      `INSERT INTO medications
         (patient_id, consultation_id, name, pharmacy_match, composition, dose, previous_dose,
          frequency, timing, timing_category, when_to_take, time_of_day, times_of_day, route,
          form, clinical_note, instructions, drug_class, change_type, is_new, is_active,
          started_date, last_prescribed_date)
       SELECT $1, $2, t.name, t.pharm, t.composition, t.dose, t.previous_dose,
              t.frequency, t.timing, t.timing_category,
              NULLIF(string_to_array(t.when_to_take, '|'), '{}')::when_to_take_pill[],
              t.time_of_day::time, NULLIF(string_to_array(t.times_of_day, '|'), '{}'),
              t.route, t.form,
              t.reason, t.patient_instruction, t.drug_class, t.change_type,
              t.change_type = 'new', true,
              CASE WHEN t.change_type = 'new' THEN $3::date ELSE NULL END, $3::date
         FROM UNNEST($4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[],
                     $10::text[], $11::text[], $12::text[], $13::text[], $14::text[],
                     $15::text[], $16::text[], $17::text[], $18::text[], $19::text[],
                     $20::text[])
              AS t(name, pharm, composition, dose, previous_dose, frequency, timing,
                   timing_category, time_of_day, route, form, reason, patient_instruction,
                   drug_class, change_type, when_to_take, times_of_day)
       ON CONFLICT (patient_id, UPPER(COALESCE(pharmacy_match, name))) WHERE is_active = true
       DO UPDATE SET consultation_id = EXCLUDED.consultation_id,
         ${conflictValue("composition", replace)},
         ${conflictValue("dose", replace)},
         ${conflictValue("previous_dose", replace)},
         ${conflictValue("frequency", replace)},
         timing = CASE
           WHEN EXCLUDED.timing IS NULL
             AND (EXCLUDED.timing_category IS NOT NULL OR EXCLUDED.time_of_day IS NOT NULL)
             THEN NULL
           ELSE ${replace ? "EXCLUDED.timing" : "COALESCE(EXCLUDED.timing, medications.timing)"} END,
         ${conflictValue("timing_category", replace)},
         when_to_take = COALESCE(
           EXCLUDED.when_to_take,
           ${replace ? UNSLOTTED_WHEN_TO_TAKE : "medications.when_to_take"}),
         ${conflictValue("time_of_day", replace)},
         ${conflictValue("times_of_day", replace)},
         ${conflictValue("route", replace)},
         ${conflictValue("form", replace)},
         ${conflictValue("clinical_note", replace)},
         ${conflictValue("instructions", replace)},
         ${conflictValue("drug_class", replace)},
         change_type = EXCLUDED.change_type,
         last_prescribed_date = EXCLUDED.last_prescribed_date,
         stopped_date = NULL,
         stop_reason = NULL,
         updated_at = NOW()`,
      [
        patientId,
        consultationId,
        visitDate,
        active.map((i) => i.medicine_name),
        active.map((i) => i.pharmacy_match),
        active.map((i) => i.composition),
        active.map((i) => i.dose),
        active.map((i) => i.previous_dose),
        active.map((i) => i.frequency),
        active.map((i) => i.timing),
        active.map((i) => i.timing_category),
        active.map((i) => i.time_of_day),
        active.map((i) => i.route),
        active.map((i) => i.form),
        active.map((i) => i.reason),
        active.map((i) => i.patient_instruction),
        active.map((i) => i.drug_class),
        active.map((i) => i.change_type),
        active.map((i) => whenToTakeFor(i.timing_categories).join("|") || null),
        active.map((i) => (i.times_of_day?.length ? i.times_of_day.join("|") : null)),
      ],
    );
  }
  await saveChartOrder(client, patientId, items);
  return { active, stopped, paused };
}

async function labPlanProblemFor(client, visitId, visitDate) {
  const key = await consultKey(client, visitId);
  const { rows } = await client.query(
    `SELECT lab_at_gini, lab_test_date::text AS lab_test_date
       FROM giniflow_care_plans WHERE visit_id = $1${key.only()}`,
    [visitId],
  );
  return labPlanProblem({
    labAtGini: rows[0]?.lab_at_gini ?? null,
    labTestDate: rows[0]?.lab_test_date,
    fromDate: String(visitDate || "").slice(0, 10),
  });
}

async function finalizingSide(db, visitId, { closedBySd, prescriberId }) {
  if (closedBySd) return "chief";
  const pair = await consultsOf(db, visitId);
  if (pair?.chief.doctor_id === prescriberId) return "chief";
  return pair ? (currentSide() ?? "sd") : "sd";
}

export async function finalizeConsult(visitId, actorId = null, db = pool, options = {}) {
  const side = await finalizingSide(db, visitId, {
    closedBySd: options.closedBySd,
    prescriberId: options.consultantId ?? actorId,
  });
  return atSide(side, () => finalizeSide(side, visitId, actorId, db, options));
}

async function finalizeSide(
  side,
  visitId,
  actorId,
  db,
  {
    closedBySd = false,
    requireNextVisit = false,
    requireLabPlan = false,
    consultantId = null,
    interactionReason = null,
    doctorDecides = false,
  } = {},
) {
  const client = await db.connect();
  let patientId = null;
  try {
    await client.query("BEGIN");

    const { rows: visitRows } = await client.query(
      `SELECT v.id, v.patient_id, v.visit_date, v.current_status, v.appointment_id
         FROM giniflow_visits v WHERE v.id = $1 FOR UPDATE`,
      [visitId],
    );
    if (!visitRows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
    const visit = visitRows[0];
    patientId = visit.patient_id;

    if (
      ["doctor_done", "rx_pending", "with_rx", "pharmacy_pending", "dispensed", "exited"].includes(
        visit.current_status,
      )
    ) {
      throw Object.assign(new Error("This consultation is already finalized"), { status: 409 });
    }

    const pair = await consultsOf(client, visitId);
    const prescriberId = consultantId ?? actorId;
    const key = await consultKeyToWrite(client, visitId, side);
    assertSideMayStart(visit.current_status, pair, side);
    const consult = pair?.[side] ?? null;
    const signedBy = consult?.doctor_id ?? prescriberId;
    const appointmentId = consult?.appointment_id ?? visit.appointment_id;

    const allowed = closedBySd
      ? CHIEF_WORK_STATUSES
      : doctorDecides
        ? DOCTOR_FINALIZE_FROM
        : ["with_doctor", "ready_for_doctor"];
    if (!allowed.includes(visit.current_status)) {
      throw Object.assign(
        new Error(
          closedBySd
            ? "This patient can no longer be finalized from the Chief Endocrinologist station"
            : "Start the consultation before finalizing it — this patient is not with you yet",
        ),
        { status: 409 },
      );
    }

    const pending = doctorDecides ? 0 : await pendingProposalCount(visitId, client);
    if (pending) {
      throw Object.assign(
        new Error(
          `${pending} proposal${pending === 1 ? "" : "s"} still to review — decide each one first`,
        ),
        { status: 409, pendingProposals: pending },
      );
    }
    if (doctorDecides) await approvePendingItems(client, visitId, actorId);
    if (interactionReason) await acknowledgeBlocking(visitId, interactionReason, actorId, client);
    const interactions = await checkVisit(visitId, client);
    if (interactions.blocking.length) {
      const first = interactions.blocking[0];
      throw Object.assign(
        new Error(
          `${first.medicines.join(" + ")} — ${first.note} Say why this is intended, or change the prescription.`,
        ),
        { status: 409, blockingInteractions: interactions.blocking },
      );
    }

    if (requireNextVisit) {
      const { rows: plan } = await client.query(
        `SELECT next_visit_date FROM giniflow_care_plans WHERE visit_id = $1${key.only()}`,
        [visitId],
      );
      if (!plan[0]?.next_visit_date) {
        throw Object.assign(new Error("Set the next visit in the Care plan before finalizing"), {
          status: 409,
          nextVisitMissing: true,
        });
      }
    }

    if (requireLabPlan) {
      const problem = await labPlanProblemFor(client, visitId, visit.visit_date);
      if (problem) {
        throw Object.assign(new Error(`${LAB_PLAN_MESSAGES[problem]} in the Care plan`), {
          status: 409,
          labPlanMissing: true,
        });
      }
    }

    const { rows: items } = await client.query(
      `SELECT * FROM giniflow_rx_items
        WHERE visit_id = $1${key.only()} ORDER BY sort_order, created_at`,
      [visitId],
    );

    const { rows: consultRows } = await client.query(
      `INSERT INTO consultations (patient_id, visit_date, visit_type, con_doctor_id, mo_doctor_id, status)
       VALUES ($1, $2::date, 'OPD', $3, $4, 'completed')
       RETURNING id`,
      [
        visit.patient_id,
        visit.visit_date,
        signedBy,
        signedBy && signedBy !== actorId ? actorId : null,
      ],
    );
    const consultationId = consultRows[0].id;

    if (key.id) {
      await keepStartingMedicines(client, visitId);
      await saveConsultMedicines(client, { visitId, consultId: key.id, items });
    }
    const { active, stopped, paused } = await writeMedicines(client, {
      patientId: visit.patient_id,
      consultationId,
      visitDate: visit.visit_date,
      items,
      heldByOther: await keysHeldByOther(client, visitId, key.id),
    });

    // ── 4. Status ────────────────────────────────────────────────────────────
    const actorRole = closedBySd ? "mo_sd" : "doctor";
    const { remaining } = await finishConsultIn(client, {
      visitId,
      side,
      source: "scribe",
      actorRole,
      actorId,
      consultationId,
    });
    if (!remaining) {
      await advanceStatus(client, {
        visitId,
        toStatus: "doctor_done",
        actorRole,
        actorId,
        allowSkip: closedBySd || doctorDecides,
        meta: {
          source: "consult_finalize",
          consultation_id: consultationId,
          medicines: active.length,
          stopped: stopped.length,
          ...(closedBySd ? { closed_by_sd: true } : {}),
        },
      });
      await advanceStatus(client, {
        visitId,
        toStatus: "rx_pending",
        actorRole,
        actorId,
        meta: { source: "consult_finalize", ...(closedBySd ? { closed_by_sd: true } : {}) },
      });
    }

    await client.query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1${key.only()}`, [visitId]);

    const followed = await followLatestPlanSafely(client, visitId, side);

    await client.query("COMMIT");

    announceFollowUp(followed).catch((e) =>
      console.warn("[giniflow finalize] GHM refresh failed:", e?.message),
    );

    markMedicationVisitStatus(patientId).catch(() => {});

    referralsForVisit(visitId)
      .then((referrals) =>
        Promise.all(
          referrals
            .filter((r) => !r.letterUrl)
            .map((r) =>
              generateLetter(r.id).catch((e) =>
                console.warn("[giniflow finalize] referral letter failed:", r.id, e?.message),
              ),
            ),
        ),
      )
      .catch((e) => console.warn("[giniflow finalize] referral letters failed:", e?.message));

    buildVisitPayloadFromDb(patientId, { appointmentId, visitId })
      .then((payload) => {
        if (!payload) return null;
        return savePrescriptionForVisit(patientId, payload, {
          appointmentId,
          visitId,
          consultationId,
          source: "visit",
        });
      })
      .catch((e) => console.warn("[giniflow finalize] Rx auto-save failed:", e?.message));

    return {
      finalized: true,
      consultationId,
      medicines: active.length,
      stopped: stopped.length,
      paused: paused.length,
      nextDoctor: remaining?.name ?? null,
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function fastPathFinalize(visitId, actorId = null, db = pool, { consultantId } = {}) {
  const key = await consultKey(db, visitId);
  const { rows } = await db.query(
    `SELECT v.category, v.current_status,
            (SELECT count(*)::int FROM giniflow_rx_items i
              WHERE i.visit_id = v.id${key.only("i")} AND i.change_type <> 'stopped') AS medicines,
            (SELECT next_visit_date FROM giniflow_care_plans c
              WHERE c.visit_id = v.id${key.only("c")} LIMIT 1)
              AS next_visit_date
       FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
  const visit = rows[0];

  if (visit.category !== "in_control") {
    throw Object.assign(
      new Error(
        `The fast path is for green-category patients — this one is ${visit.category || "uncategorised"}`,
      ),
      { status: 409 },
    );
  }
  if (!visit.medicines) {
    throw Object.assign(new Error("Nothing to continue — the prescription is empty"), {
      status: 409,
    });
  }
  const pending = await pendingProposalCount(visitId, db);
  if (pending) {
    throw Object.assign(
      new Error(`${pending} proposal${pending === 1 ? "" : "s"} still to review`),
      { status: 409 },
    );
  }
  await acknowledgeBlocking(visitId, INTENDED_BY_PRESCRIBER, actorId, db);

  let nextVisitDate = visit.next_visit_date;
  if (!nextVisitDate) {
    const { rows: d } = await db.query(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + INTERVAL '3 months')::date::text AS d`,
    );
    nextVisitDate = await firstDateWithRoom(
      visitId,
      await skipOffDaysForVisit(d[0].d, visitId, db),
      db,
    );
    await saveCarePlan(visitId, { nextVisitDate, nextVisitInterval: "~3 months" }, actorId, db);
  }

  const { rows: repeatable } = await db.query(
    `SELECT DISTINCT t.test_name FROM giniflow_lab_orders o
       JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE o.visit_id = $1
        AND NOT EXISTS (SELECT 1 FROM giniflow_lab_order_tests ut
                          JOIN giniflow_lab_orders uo ON uo.id = ut.lab_order_id
                         WHERE uo.visit_id = $1 AND ut.test_name = t.test_name
                           AND uo.sample_status = ANY($2))`,
    [visitId, UNDRAWN_SAMPLE_STATUSES],
  );
  const tests = repeatable.map((r) => r.test_name);
  if (tests.length) {
    await orderTests(visitId, { urgency: "next_visit", tests, actorId }, db);
  }

  const result = await finalizeConsult(visitId, actorId, undefined, { consultantId });
  return { ...result, fastPath: true, nextVisitDate, testsRepeated: tests };
}

export async function finalizePreview(visitId, db = pool) {
  const key = await consultKey(db, visitId);
  const { rows: items } = await db.query(
    `SELECT medicine_name, change_type, pharmacy_match FROM giniflow_rx_items
      WHERE visit_id = $1${key.only()} ORDER BY sort_order`,
    [visitId],
  );
  const { rows: orders } = await db.query(
    `SELECT o.urgency, count(t.id)::int AS tests
       FROM giniflow_lab_orders o
       LEFT JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE o.visit_id = $1 GROUP BY o.urgency`,
    [visitId],
  );
  const referrals = await referralsForVisit(visitId, db);

  const { rows: outOfStock } = await db.query(
    `SELECT i.medicine_name FROM giniflow_rx_items r
       JOIN pharmacy_inventory i
         ON UPPER(i.medicine_name) = UPPER(COALESCE(r.pharmacy_match, r.medicine_name))
      WHERE r.visit_id = $1${key.only("r")} AND i.stock_qty = 0`,
    [visitId],
  );

  const { rows: plan } = await db.query(
    `SELECT next_visit_date::text AS next_visit_date, lab_at_gini,
            lab_test_date::text AS lab_test_date
       FROM giniflow_care_plans WHERE visit_id = $1${key.only()}`,
    [visitId],
  );

  const pendingTests = (await testsOptional(db, visitId))
    ? (await getTestsHold(visitId, db)).count
    : 0;

  return {
    pendingTests,
    nextVisitDate: plan[0]?.next_visit_date || null,
    labAtGini: plan[0]?.lab_at_gini ?? null,
    labTestDate: plan[0]?.lab_test_date || null,
    labPlanProblem: labPlanProblem({
      labAtGini: plan[0]?.lab_at_gini ?? null,
      labTestDate: plan[0]?.lab_test_date,
    }),
    medicines: items.filter((i) => DISPENSABLE.includes(i.change_type)).length,
    stopped: items.filter((i) => i.change_type === "stopped").length,
    tests: orders.reduce((n, o) => n + o.tests, 0),
    testsByUrgency: orders,
    undecidedProposals: await pendingProposalCount(visitId, db),
    interactions: await checkVisit(visitId, db),
    outOfStock: outOfStock.map((r) => r.medicine_name),
    referrals: referrals.map((r) => ({
      id: r.id,
      icon: r.icon,
      specialty: r.specialty,
      label: `${r.icon} ${r.specialtyLabel} referral`,
      hasLetter: !!r.letterUrl,
    })),
  };
}

export async function finalizeCheck(visitId, db = pool) {
  const { rows: visit } = await db.query(`SELECT 1 FROM giniflow_visits WHERE id = $1`, [visitId]);
  if (!visit.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
  const key = await consultKey(db, visitId);
  const [preview, { rows }] = await Promise.all([
    finalizePreview(visitId, db),
    db.query(
      `SELECT
         (SELECT count(*)::int FROM giniflow_rx_proposals
           WHERE visit_id = $1${key.only()} AND status = 'proposed') AS rx_proposals,
         (SELECT count(*)::int FROM giniflow_rx_items
           WHERE visit_id = $1${key.only()} AND approval_status = 'pending') AS rx_rows,
         ARRAY(SELECT field FROM giniflow_plan_suggestions
                WHERE visit_id = $1${key.only()} AND status = 'proposed' AND field <> 'next_visit'
                ORDER BY field) AS suggestions,
         (SELECT value ->> 'date' FROM giniflow_plan_suggestions
           WHERE visit_id = $1${key.only()} AND status = 'proposed' AND field = 'next_visit'
           ORDER BY created_at DESC LIMIT 1) AS suggested_next_visit,
         (SELECT value FROM giniflow_plan_suggestions
           WHERE visit_id = $1${key.only()} AND status = 'proposed' AND field = 'next_visit'
           ORDER BY created_at DESC LIMIT 1) AS suggested_plan`,
      [visitId],
    ),
  ]);
  const state = rows[0];
  return {
    medicines: preview.medicines,
    tests: preview.tests,
    pendingTests: preview.pendingTests,
    nextVisitDate: state.suggested_next_visit || preview.nextVisitDate,
    nextVisitSuggested: !!state.suggested_next_visit,
    labPlanProblem:
      typeof state.suggested_plan?.labAtGini === "boolean"
        ? labPlanProblem(state.suggested_plan)
        : preview.labPlanProblem,
    pending: {
      rxProposals: state.rx_proposals,
      rxRows: state.rx_rows,
      suggestions: state.suggestions,
    },
    blockingInteractions: preview.interactions.blocking,
    uncheckedInteractions: preview.interactions.unchecked || [],
    outOfStock: preview.outOfStock,
  };
}
