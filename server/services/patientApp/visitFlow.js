// Today's visit for the patient app, stop by stop: the same rows the Flow
// Manager timeline modal draws (FlowManagerPage TimelineModal), so the patient
// sees what the floor sees. Staff-only detail — who moved them, corrections,
// unrecorded-station warnings — stays out of the payload.
import pool from "../../config/db.js";
import {
  CHAIN,
  chainIndex,
  isChainStatus,
  isTerminalStatus,
  STATUS_LABEL,
  STATUS_TO_SLA_KEY,
  VITALS_REST_MINUTES,
  WAIT_ONLY,
  CONSULTANT_ONLY,
  CHIEF_ONLY,
  BOOKING_STATUSES,
  TEST_STEP_STATUSES,
} from "../../../shared/giniflowStatus.js";
import { consultsOf } from "../giniflow/visitConsults.js";
import { getSlaConfig } from "../giniflow/board.js";
import { getVisitTimeline } from "../giniflow/visitTimeline.js";

const minutesSince = (iso, now) =>
  iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000)) : null;

// A report wait that finished before the patient arrived reads as still pending
// under its own label; on the modal it becomes "… done", and so here.
const labelBeforeArrival = (step) => {
  if (step.status !== "reports_wait") return step.label;
  const what = step.label.replace(/^Waiting for /, "");
  const label = `${what === "reports" ? "lab reports" : what} done`;
  return label[0].toUpperCase() + label.slice(1);
};

// The modal splits a checked-in wait whose station started later into a
// "Checked in" moment and the stop itself.
const withCheckIn = (step) =>
  step.waitStatus === "checked_in" && step.stationAt && step.stationAt !== step.enteredAt
    ? [
        {
          status: "checked_in",
          label: STATUS_LABEL.checked_in,
          timestampOnly: true,
          enteredAt: step.enteredAt,
          isCurrent: false,
        },
        step,
      ]
    : [step];

const vitalsOf = (v) =>
  v
    ? {
        bp: v.bp || null,
        weight: v.weight || null,
        pulse: v.pulse || null,
        spo2: v.spo2 || null,
        temp: v.temp || null,
      }
    : null;

function stepRow(step, all, now) {
  const start =
    step.stationAt && step.stationAt !== step.enteredAt ? step.stationAt : step.enteredAt;
  const checkpoint = !!step.timestampOnly;
  const live = step.isCurrent && step.stationMinutes === 0;
  const waitMin = live
    ? (minutesSince(step.restUntil || step.enteredAt, now) ?? step.waitMinutes)
    : (step.waitMinutes ?? 0);
  const totalMin = step.isCurrent ? waitMin + (step.stationMinutes ?? 0) : step.totalMinutes;
  const showVitals =
    step.meta?.vitals &&
    (step.status === "vitals_recorded" ||
      (!step.awaitingLab && !all.some((x) => x.status === "vitals_recorded")));
  return {
    key: step.status,
    label: step.label,
    state: step.isCurrent ? "current" : "done",
    checkpoint,
    started_at: start || null,
    ended_at: !step.isCurrent && !checkpoint ? step.leftAt || null : null,
    wait_min: checkpoint || step.unrecorded ? null : waitMin,
    station_min: checkpoint || step.unrecorded ? null : (step.stationMinutes ?? 0),
    total_min: checkpoint ? null : (totalMin ?? null),
    budget_min: checkpoint ? null : (step.budgetMinutes ?? null),
    over_min: checkpoint
      ? 0
      : step.isCurrent && step.budgetMinutes
        ? Math.max(0, totalMin - step.budgetMinutes)
        : (step.overBy ?? 0),
    vitals: showVitals ? vitalsOf(step.meta.vitals) : null,
  };
}

const chiefStillWaiting = (pair, status) =>
  pair?.chief.status === "waiting" && ["ready_for_doctor", "with_doctor"].includes(status);

function stillToCome(data, steps, budgetFor, pair) {
  const visit = data.visit;
  const journeyStops = (data.journeySteps || [])
    .filter((s) => s.status !== "skipped")
    .map((s) => s.chain_status);
  const seesChief = !journeyStops.length || journeyStops.includes("with_sd");
  const seesConsultant = !journeyStops.length || journeyStops.includes("with_doctor");
  const done = new Set(steps.map((s) => s.status));
  const onChain = isChainStatus(visit.current_status);
  const awayForTests = steps.some((s) => s.isCurrent && TEST_STEP_STATUSES.has(s.status));
  const chiefReview =
    awayForTests && done.has("with_sd") && !visit.labOnly
      ? [
          {
            key: "chief_review",
            label: "Back to Chief Endocrinologist for review",
            budget_min: budgetFor("with_sd"),
          },
        ]
      : [];
  const onlineJourney = visit.online && (data.journeySteps || []).length > 0;
  const onlineToCome = onlineJourney
    ? data.journeySteps
        .filter((s) => s.status === "pending" || s.status === "in_progress")
        .map((s) => ({
          key: String(s.id),
          label: s.label,
          budget_min: s.budget ?? null,
          stop: s.chain_status,
        }))
    : [];
  const nextStop = onlineToCome.findIndex(
    (s) => s.stop && chainIndex(s.stop) >= chainIndex(visit.current_status),
  );
  const beforeNow = onChain && nextStop > 0 ? onlineToCome.slice(0, nextStop) : [];
  const notInJourney = (status) =>
    (!seesConsultant && CONSULTANT_ONLY.has(status)) || (!seesChief && CHIEF_ONLY.has(status));
  const projected =
    !onChain || visit.labOnly
      ? []
      : onlineJourney
        ? onlineToCome.slice(beforeNow.length)
        : CHAIN.slice(CHAIN.indexOf("checked_in"))
            .filter(
              (status) =>
                chainIndex(status) > chainIndex(visit.current_status) &&
                !done.has(status) &&
                !WAIT_ONLY.has(status) &&
                !notInJourney(status),
            )
            .map((status) => ({
              key: status,
              label: STATUS_LABEL[status] || status,
              budget_min: budgetFor(status),
            }));
  const reports = data.reportsPending
    ? [{ key: "reports_pending", label: STATUS_LABEL.results_received, budget_min: null }]
    : [];
  const otherDoctor = chiefStillWaiting(pair, visit.current_status)
    ? [{ key: "with_sd", label: STATUS_LABEL.with_sd, budget_min: budgetFor("with_sd") }]
    : [];
  return [...beforeNow, ...reports, ...chiefReview, ...otherDoctor, ...projected].map(
    ({ key, label, budget_min }) => ({ key, label, budget_min }),
  );
}

export async function visitFlowFor(visitId) {
  const [data, sla, pair] = await Promise.all([
    getVisitTimeline(visitId),
    getSlaConfig(),
    consultsOf(pool, visitId),
  ]);
  if (!data) return null;
  const now = new Date(data.serverTime).getTime();
  const visit = data.visit;
  const all = data.steps || [];
  const checkedInAt = all.find((s) => s.status === "checked_in")?.enteredAt || null;
  const preArrival = checkedInAt
    ? all.filter(
        (s) =>
          !BOOKING_STATUSES.has(s.status) &&
          new Date(s.enteredAt) < new Date(checkedInAt) &&
          (s.timestampOnly || (s.leftAt && new Date(s.leftAt) <= new Date(checkedInAt))),
      )
    : [];
  const steps = preArrival.length ? all.filter((s) => !preArrival.includes(s)) : all;
  const budgetFor = (status) =>
    sla.find((c) => c.station === STATUS_TO_SLA_KEY[status])?.budgetMinutes ?? null;

  const finished = isTerminalStatus(visit.current_status);
  const endedAt = finished ? steps.at(-1)?.enteredAt : null;
  const floorStartedAt =
    checkedInAt && !visit.labOnly && !visit.rest_skipped
      ? new Date(new Date(checkedInAt).getTime() + VITALS_REST_MINUTES * 60000).toISOString()
      : checkedInAt;
  const target =
    (visit.online && visit.journey_max_minutes) ||
    sla.find((c) => c.station === "total_journey")?.budgetMinutes ||
    null;

  const rows = steps.flatMap(withCheckIn).map((s) => stepRow(s, steps, now));
  const elapsed = floorStartedAt
    ? minutesSince(floorStartedAt, endedAt ? new Date(endedAt).getTime() : now)
    : null;

  return {
    finished,
    server_time: data.serverTime,
    journey_min: elapsed ?? rows.reduce((sum, r) => sum + (r.total_min ?? 0), 0),
    journey_target_min: target,
    before_arrival: preArrival.map((s) => ({
      key: s.status,
      label: labelBeforeArrival(s),
      at: s.enteredAt,
    })),
    steps: rows,
    to_come: finished ? [] : stillToCome(data, steps, budgetFor, pair),
  };
}

export async function visitFlowForPatientToday(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT id FROM giniflow_visits
      WHERE patient_id = $1
        AND visit_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
    [patientId],
  );
  return rows[0] ? visitFlowFor(rows[0].id) : null;
}
