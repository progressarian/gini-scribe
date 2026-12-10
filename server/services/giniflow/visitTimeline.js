// The status timeline the Flow Manager modal shows — every stop the patient
// stood at, with its wait, station time and budget. Shared by the staff route
// (/giniflow/visits/:id/timeline) and the patient app, so both read one clock.
import pool from "../../config/db.js";
import { STATUS_LABEL } from "../../../shared/giniflowStatus.js";
import { getStationTimes } from "./statusEngine.js";
import {
  getSlaConfig,
  budgetMap,
  boardClock,
  getTestsOrderedAt,
  getTestSegments,
  getScribeLabMarks,
} from "./board.js";
import {
  LAB_ONLY_DOCTOR,
  labOnlyPredicate,
  APPOINTMENT_ARRIVED_AT_SQL,
  getLabOnlyTimeline,
  getLabTrack,
} from "./labOnlyVisits.js";
import { getMachineTrack } from "./machineStation.js";
import { getTestsHold, testsNoLongerHold, testsOptional } from "./testsHold.js";
import { REST_SKIPPED_SQL } from "./vitalsRest.js";

const onlineTimeline = (timeline, journeySteps) => {
  const stops = new Map(
    journeySteps
      .filter((j) => j.chain_status && !["pending", "in_progress"].includes(j.status))
      .map((j) => [j.chain_status, j.label]),
  );
  return timeline.flatMap((s) => {
    if (!s.skipped) return [{ ...s, unrecorded: false }];
    const label = stops.get(s.status.replace(/^skipped:/, ""));
    return label ? [{ ...s, label: `${label} — done in HealthRay` }] : [];
  });
};

export async function getVisitTimeline(visitId) {
  const visit = await pool.query(
    `SELECT v.id, v.patient_id, v.current_status, v.category, v.blocked_reason,
            v.paused_at, v.visit_date::text AS visit_date,
            p.name, p.age, p.sex, p.file_no,
            COALESCE(vt.for_online, FALSE) AS online, vt.max_time_min AS journey_max_minutes,
            ${labOnlyPredicate("v", "$2")} AS lab_only,
            ${REST_SKIPPED_SQL("v")} AS rest_skipped,
            ${APPOINTMENT_ARRIVED_AT_SQL("v")} AS appointment_arrived_at,
            (SELECT vs.created_at FROM giniflow_visit_steps vs
              WHERE vs.visit_id = v.id AND vs.step_catalog_id = 'vitals'
                AND EXISTS (SELECT 1 FROM giniflow_visit_steps es
                             WHERE es.visit_id = v.id
                               AND es.created_at < vs.created_at - interval '1 second')
              ORDER BY vs.created_at LIMIT 1) AS vitals_planned_at,
            -- The same count the board's own query uses. Counting
            -- giniflow_visits instead made the modal say "Visit 1" beside a
            -- card reading "Visit 3": that table has no history before the
            -- module was switched on (GF-05).
            (SELECT COUNT(*)::int + 1 FROM appointments pa
              WHERE pa.patient_id = v.patient_id
                AND pa.appointment_date < v.visit_date
                AND pa.status = 'completed') AS visit_number
       FROM giniflow_visits v JOIN patients p ON p.id = v.patient_id
       LEFT JOIN flow_visit_types vt ON vt.id = v.visit_type_id
      WHERE v.id = $1`,
    [visitId, LAB_ONLY_DOCTOR],
  );
  const { rows: journeySteps } = await pool.query(
    `SELECT id, step_name AS label, planned_duration_min AS budget, status, chain_status
       FROM giniflow_visit_steps
      WHERE visit_id = $1
      ORDER BY step_order`,
    [visitId],
  );
  if (!visit.rows.length) return null;
  const labOnly = !!visit.rows[0].lab_only;

  // Per-category budgets: a timeline judged against the base budget would
  // mark a red-category patient's consultation over budget while the board
  // beside it — which now resolves per category — shows the same step green.
  const sla = await getSlaConfig();
  // A lab-only visit gets its own timeline rather than the chain's: see
  // getLabOnlyTimeline for why the chain could not describe it truthfully.
  const pausedAt = visit.rows[0].paused_at ? new Date(visit.rows[0].paused_at) : null;
  const now = pausedAt ?? boardClock(visit.rows[0].visit_date);
  // The parallel lab leg, for an ordinary visit that has one. A lab-only visit
  // already has these milestones as its whole timeline. Read before the chain,
  // which is judged against it.
  const labTrack = labOnly
    ? []
    : await getLabTrack(
        pool,
        {
          visitDate: visit.rows[0].visit_date,
          patientId: visit.rows[0].patient_id,
          fileNo: visit.rows[0].file_no,
        },
        now,
      );
  const testsHold = labOnly ? null : await getTestsHold(visitId);
  const [labOrderedAt, tests, scribeLabMarks] = labOnly
    ? [null, { segments: [], orderTimes: [] }, []]
    : await Promise.all([
        getTestsOrderedAt(visitId),
        getTestSegments(visitId, now),
        getScribeLabMarks(visitId),
      ]);
  const steps = labOnly
    ? await getLabOnlyTimeline(
        pool,
        {
          visitId: visitId,
          visitDate: visit.rows[0].visit_date,
          patientId: visit.rows[0].patient_id,
          fileNo: visit.rows[0].file_no,
        },
        now,
      )
    : await getStationTimes(pool, visitId, budgetMap(sla), now, {
        slaConfig: sla,
        category: visit.rows[0].category,
        labReadyAt: testsHold.pending ? null : testsHold.readyAt,
        labPending: testsHold.pending,
        labOrderedAt,
        segments: tests.segments,
        orderTimes: tests.orderTimes,
        restSkipped: visit.rows[0].rest_skipped,
        vitalsPlannedAt: visit.rows[0].vitals_planned_at
          ? new Date(visit.rows[0].vitals_planned_at)
          : null,
      });

  const machineTrack = await getMachineTrack(pool, visitId, now);
  const reportsPending =
    !labOnly &&
    testsHold.pending &&
    !testsNoLongerHold({
      tests_optional: await testsOptional(pool, visitId),
      current_status: visit.rows[0].current_status,
    });
  const arrivedAt = visit.rows[0].appointment_arrived_at;
  const sinceArrival = (m) => !arrivedAt || new Date(m.enteredAt) >= new Date(arrivedAt);
  const readyAt = !labOnly && !testsHold.pending ? testsHold.readyAt : null;
  const reportsReadyAt =
    readyAt && (!arrivedAt || new Date(readyAt) >= new Date(arrivedAt)) ? readyAt : null;
  const timeline = labOnly
    ? steps
    : [
        ...steps.filter((s) => s.status !== "results_received"),
        ...(reportsReadyAt
          ? [
              {
                status: "results_received",
                timestampOnly: true,
                label: STATUS_LABEL.results_received,
                actorRole: null,
                meta: null,
                enteredAt: reportsReadyAt.toISOString(),
                leftAt: null,
                waitMinutes: 0,
                waitBudget: null,
                stationMinutes: 0,
                stationBudget: null,
                totalMinutes: 0,
                budgetMinutes: null,
                overBy: 0,
                colour: "neutral",
                isCurrent: false,
                visits: 1,
              },
            ]
          : []),
      ].sort(
        (a, b) =>
          new Date(a.enteredAt) - new Date(b.enteredAt) ||
          Number(!!b.timestampOnly) - Number(!!a.timestampOnly),
      );

  return {
    visit: { ...visit.rows[0], labOnly },
    steps: visit.rows[0].online ? onlineTimeline(timeline, journeySteps) : timeline,
    journeySteps,
    reportsPending,
    labTrack: [...labTrack, ...scribeLabMarks]
      .filter(sinceArrival)
      .sort((a, b) => new Date(a.enteredAt) - new Date(b.enteredAt))
      .map((m, i, all) => {
        if (m.group) {
          const last = all.filter((x) => x.group?.key === m.group.key).at(-1);
          return { ...m, isCurrent: !reportsReadyAt && !m.group.done && last === m };
        }
        const scribe = all.filter((x) => x.status.startsWith("lab:") && !x.group);
        const firstPartial = scribe.find((x) => x.partial);
        const current = reportsReadyAt
          ? null
          : firstPartial ||
            (scribe.some((x) => x.label === "Report uploaded") ? null : scribe.at(-1)) ||
            (scribe.length ? null : all.at(-1));
        return {
          ...m,
          isCurrent: current === m && m.status !== "lab_reported",
        };
      }),
    machineTrack,
    serverTime: boardClock(visit.rows[0].visit_date).toISOString(),
  };
}
