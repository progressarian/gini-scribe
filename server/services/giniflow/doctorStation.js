import pool from "../../config/db.js";
import { hiddenFromDoctor, withoutHidden } from "./consultPrivacy.js";
import { consultKey, consultKeyToWrite } from "./consultScope.js";
import { withFollowUpRoom } from "./followUpLoad.js";
import { advanceStatus, budgetColour, returnToQueue, IST_TODAY } from "./statusEngine.js";
import { getSlaConfig, budgetMap, budgetLookup } from "./board.js";
import {
  CHAIN,
  slaKeyForStatus,
  STATUS_LABEL,
  WAIT_SINCE_SQL,
} from "../../../shared/giniflowStatus.js";
import { todaysVitals, previousVitals } from "./visitVitals.js";
import { buildBrief } from "./consultBrief.js";
import { seedDraftOn } from "./prescription.js";
import { OPEN_LAB_CASES_SQL } from "./labStation.js";
import { MISSING_RESULTS_SQL, missingResultsText } from "./missingResults.js";
import { nonTestPredicate } from "../../utils/nonTests.js";
import { skipOffDaysForVisit } from "../slots/profileRules.js";
import { ONLINE_CONSULT_SQL, assertOnlineConsultRoom, onlineConsultOf } from "./visitDates.js";
import { LAB_ONLY_DOCTOR, labOnlyPredicate } from "./labOnlyVisits.js";
import { CHECKED_IN_SQL, RECENT_CONSULT_SQL, PRIOR_VISITS_SQL } from "./stepSql.js";
import {
  LAB_RESULT_FOLLOW_UP_DAYS,
  TESTS_HOLD_SQL,
  TESTS_OPTIONAL_SQL,
  getTestsHold,
  testsOptional,
} from "./testsHold.js";
import { busyElsewhere, busyStations } from "./stationLock.js";
import { TEAM_NOTE_SQL } from "./orderNotes.js";
import { rxHidesHistory } from "../rxHistorySetting.js";
import { visitsOn } from "./leftAt.js";
import { SEES_CHIEF_AND_CONSULTANT_SQL } from "./journey.js";
import {
  assertSideMayStart,
  consultsForVisits,
  consultsOf,
  otherDoctorNote,
  statusForSide,
} from "./visitConsults.js";

const QUEUE_STATUSES = [
  "checked_in",
  "vitals_pending",
  "with_vitals",
  "vitals_done",
  "sd_pending",
  "with_sd",
  "ready_for_doctor",
  "with_doctor",
  "doctor_done",
  "rx_pending",
  "with_rx",
  "pharmacy_pending",
  "dispensed",
  "exited",
  "blocked_reports",
];

const DONE_STATUSES = [
  "doctor_done",
  "rx_pending",
  "with_rx",
  "pharmacy_pending",
  "dispensed",
  "exited",
];

const RAIL = [
  { key: "checkin", label: "Check-in", statuses: ["checked_in", "vitals_pending"] },
  { key: "vitals", label: "Vitals", statuses: ["with_vitals", "vitals_done"] },
  { key: "mo", label: "Chief Endo", statuses: ["sd_pending", "with_sd"] },
  { key: "doctor", label: "With Dr.", statuses: ["ready_for_doctor", "with_doctor"] },
  {
    key: "rx",
    label: "Prescription Explain",
    statuses: ["doctor_done", "rx_pending", "with_rx"],
  },
  { key: "pharmacy", label: "Pharmacy", statuses: ["pharmacy_pending"] },
];

const railFor = (status, reachedKeys) =>
  RAIL.map((step) => {
    const current = step.statuses.includes(status);
    return {
      key: step.key,
      label: step.label,
      state: current ? "current" : reachedKeys.has(step.key) ? "done" : "todo",
    };
  });

const minutesSince = (from, now) =>
  from ? Math.max(0, Math.round((now.getTime() - new Date(from).getTime()) / 60000)) : null;
const waitingOnLab = (row) =>
  !row.tests_optional &&
  (row.results_status === "partial" ||
    (row.results_status !== "ready" && row.open_orders + row.open_cases > 0));

const groupOf = (row, isMine) => {
  if (row.current_status === "with_doctor") return isMine ? "withMe" : "withOtherDoctor";
  if (DONE_STATUSES.includes(row.current_status)) return "done";
  if (row.current_status === "ready_for_doctor" && !waitingOnLab(row) && !row.busy_at) {
    return isMine ? "resultsReady" : "pipeline";
  }
  return "pipeline";
};

const resultsLine = (row) => {
  if (row.busy_at) return { status: "pending", label: `At ${row.busy_at}` };
  if (row.tests_pending > 0) return { status: "pending", label: "Tests pending" };
  if (row.results_status === "ready" && row.missing_results?.length)
    return { status: "partial", label: missingResultsText(row.missing_results) };
  if (row.results_status === "ready") {
    return { status: "ready", label: row.lab_name ? `✓ ${row.lab_name}` : "✓ Ready" };
  }
  if (row.results_status === "partial") return { status: "partial", label: "Partial results" };
  if (row.open_orders + row.open_cases > 0) return { status: "awaiting", label: "Awaiting lab" };
  if (row.biomarkers) return { status: "previous", label: "Previous reports on file" };
  return { status: "missing", label: "✗ Missing — no reports yet" };
};

const QUEUE_SQL = (visits) => `
  SELECT v.id, v.current_status, v.results_status, v.category, v.stability, v.stability_reasons, v.blocked_reason, v.paused_at,
         v.priority, v.priority_reason, v.assigned_doctor_id, v.assigned_sd_id,
         v.appointment_time::text AS appointment_time,
         p.id AS patient_id, p.name, p.file_no, p.age, p.sex,
         ${RECENT_CONSULT_SQL("v")} AS recent_consult,
         COALESCE(doc.short_name, doc.name) AS doctor_name,
         sd.short_name  AS sd_name,
         seq.visit_number,
         a.biomarkers,
         first_ev.occurred_at AS checked_in_at,
         last_ev.occurred_at  AS status_since,
         (SELECT count(*)::int FROM giniflow_lab_orders o
           WHERE o.visit_id = v.id
             AND o.sample_status NOT IN ('uploaded', 'sent_outside')) AS open_orders,
         ${OPEN_LAB_CASES_SQL} AS open_cases,
         ${MISSING_RESULTS_SQL("v", "p")} AS missing_results,
         -- Which rail steps this visit has actually passed through. Read from the
         -- log rather than inferred from the current status, so a patient the
         -- HealthRay sync jumped forward does not show phantom completed steps.
         (SELECT array_agg(DISTINCT e.status) FROM giniflow_visit_events e
           WHERE e.visit_id = v.id) AS reached,
         -- Either table, for the reason visitVitals.js gives: a nurse working on
         -- HealthRay's screen writes the older one, and that reading is what
         -- moved the patient here.
         COALESCE(
           (SELECT max(gv.recorded_at) FROM giniflow_vitals gv WHERE gv.visit_id = v.id),
           (SELECT max(tv.recorded_at) FROM vitals tv
             WHERE tv.patient_id = v.patient_id
               AND (tv.recorded_at AT TIME ZONE 'Asia/Kolkata')::date = v.visit_date)
         ) AS vitals_at,
         ($3::text IS NULL
          OR p.name ILIKE '%' || $3 || '%'
          OR p.file_no ILIKE '%' || $3 || '%') AS matches,
         ${TESTS_OPTIONAL_SQL("v")} AS tests_optional,
         optional_hold.tests_pending
    FROM ${visits} v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
    LEFT JOIN doctors sd  ON sd.id  = v.assigned_sd_id
    LEFT JOIN appointments a ON a.id = v.appointment_id
    CROSS JOIN LATERAL (SELECT ${PRIOR_VISITS_SQL("v")} + 1 AS visit_number) seq
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_visit_events e
       WHERE e.visit_id = v.id AND e.status = 'checked_in' ORDER BY occurred_at LIMIT 1
    ) first_ev ON TRUE
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_visit_events e
       WHERE e.visit_id = v.id AND ${WAIT_SINCE_SQL("e", "v")}
       ORDER BY occurred_at DESC, id DESC LIMIT 1
    ) last_ev ON TRUE
    LEFT JOIN LATERAL (
      SELECT h.tests_pending FROM (${TESTS_HOLD_SQL("v", "p")}) h
       WHERE ${TESTS_OPTIONAL_SQL("v")}
    ) optional_hold ON TRUE
   WHERE v.visit_date = $1::date
     AND v.current_status = ANY($2)
     AND ${CHECKED_IN_SQL("v")}
     AND NOT COALESCE(p.is_blocked, FALSE)
     -- Samples-only patients are not this consultant's queue, and the manager
     -- board has always kept them out of the consultation columns. This query
     -- did not, so anyone advancing such a visit past check-in put a patient
     -- who came only to give bloods in front of the doctor.
     AND NOT ${labOnlyPredicate("v", "$4")}
   ORDER BY v.appointment_time NULLS LAST, first_ev.occurred_at NULLS LAST`;

const EARLIER_SQL = `
  SELECT v.id, v.patient_id, v.visit_date::text AS visit_date, v.current_status, v.category,
         v.priority, v.priority_reason, v.assigned_doctor_id,
         (to_jsonb(v)->>'editing_by')::int AS editing_by,
         p.name, p.file_no, p.age, p.sex,
         COALESCE(doc.short_name, doc.name) AS doctor_name,
         tests.pending, tests.new_reports
    FROM giniflow_visits v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
    CROSS JOIN LATERAL (
      SELECT max(fe.occurred_at) AS at FROM giniflow_visit_events fe
       WHERE fe.visit_id = v.id AND fe.meta->>'source' = 'consult_finalize'
         AND fe.meta ? 'consultation_id'
    ) finalized
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (
               WHERE o.sample_status NOT IN ('uploaded', 'reported', 'sent_outside', 'cancelled')
             )::int AS pending,
             count(*) FILTER (
               WHERE o.sample_status IN ('uploaded', 'reported')
                 AND o.updated_at > GREATEST(finalized.at,
                       (to_jsonb(v)->>'amended_at')::timestamptz)
             )::int AS new_reports
        FROM giniflow_lab_orders o
       WHERE o.visit_id = v.id AND o.urgency = 'today'
    ) tests
   WHERE v.visit_date < $1::date
     AND v.visit_date >= $1::date - ${LAB_RESULT_FOLLOW_UP_DAYS}
     AND $1::date = ${IST_TODAY}
     AND v.current_status = ANY($2::text[])
     AND ($3::int IS NULL OR v.assigned_doctor_id = $3)
     AND finalized.at IS NOT NULL
     AND NOT COALESCE(p.is_blocked, FALSE)
     AND ${TESTS_OPTIONAL_SQL("v")}
     AND ($4::text IS NULL
          OR p.name ILIKE '%' || $4 || '%'
          OR p.file_no ILIKE '%' || $4 || '%')
     AND (tests.pending > 0 OR tests.new_reports > 0 OR $4::text IS NOT NULL
          OR (to_jsonb(v)->>'editing_by') IS NOT NULL)
   ORDER BY v.visit_date DESC, p.name
   LIMIT 100`;

const earlierResultsLine = (row) => {
  if (row.new_reports > 0) return { status: "ready", label: "✓ New reports in" };
  if (row.pending > 0) return { status: "pending", label: "Tests pending" };
  return { status: "previous", label: row.editing_by ? "Open for editing" : "Earlier visit" };
};

const earlierCard = (row) => ({
  visitId: row.id,
  patientId: row.patient_id,
  visitDay: row.visit_date,
  name: row.name,
  fileNo: row.file_no,
  age: row.age,
  sex: row.sex,
  category: row.category,
  priority: row.priority || "normal",
  priorityReason: row.priority_reason,
  status: row.current_status,
  statusLabel: STATUS_LABEL[row.current_status] || row.current_status,
  doctorName: row.doctor_name,
  journey: [],
  keyNumbers: [],
  results: earlierResultsLine(row),
  testsOptional: true,
});

const RAIL_STATUS_TO_KEY = new Map(RAIL.flatMap((step) => step.statuses.map((s) => [s, step.key])));

const REACHED_EXTRA = { dispensed: "pharmacy", exited: "pharmacy" };

const reachedKeysFor = (reached) => {
  const keys = new Set();
  for (const status of reached || []) {
    const key = RAIL_STATUS_TO_KEY.get(status) || REACHED_EXTRA[status];
    if (key) keys.add(key);
  }
  return keys;
};

const keyNumbersFor = (biomarkers) => {
  if (!biomarkers) return [];
  const { tiles } = buildBrief(biomarkers, {});
  return tiles
    .filter((t) => t.value !== null && t.value !== undefined)
    .slice(0, 2)
    .map((t) => ({ test: t.label, value: String(t.value), unit: t.unit }));
};

const SECOND_CONSULT_SQL = `
  SELECT a.id AS appointment_id, a.patient_id, COALESCE(p.name, a.patient_name) AS name,
         COALESCE(p.file_no, a.file_no) AS file_no, a.age, a.sex, a.time_slot, a.status,
         a.visit_type,
         (SELECT COALESCE(od.short_name, od.name)
            FROM giniflow_visits fv JOIN doctors od ON od.id = fv.assigned_doctor_id
           WHERE fv.patient_id = a.patient_id AND fv.visit_date = a.appointment_date
           LIMIT 1) AS floor_doctor
    FROM appointments a
    JOIN doctors d ON d.id = $2
    LEFT JOIN patients p ON p.id = a.patient_id
   WHERE a.appointment_date = $1::date
     AND (a.doctor_id = d.id OR lower(btrim(a.doctor_name)) = lower(btrim(d.name)))
     AND a.status IN ('checkedin', 'in_visit', 'seen', 'completed')
     AND NOT EXISTS (SELECT 1 FROM giniflow_visits v WHERE v.appointment_id = a.id)
     AND EXISTS (SELECT 1 FROM giniflow_visits v
                  WHERE v.patient_id = a.patient_id AND v.visit_date = a.appointment_date
                    AND v.assigned_doctor_id IS DISTINCT FROM d.id
                    AND ${CHECKED_IN_SQL("v")})
     AND NOT EXISTS (SELECT 1 FROM patients bp WHERE bp.id = a.patient_id AND bp.is_blocked)
   ORDER BY a.time_slot NULLS LAST, a.id`;

const SECOND_CONSULT_DONE = ["seen", "completed"];

export async function getDoctorQueue(
  visitDate,
  {
    doctorId: consultantId = null,
    scope = "mine",
    q = null,
    rxMoId = null,
    excludeConsultantId = null,
  } = {},
  now = new Date(),
  db = pool,
) {
  const doctorId = rxMoId ? null : consultantId;
  const raw = typeof q === "string" && q.trim() ? q.trim() : null;
  const term = raw ? raw.replace(/[%_\\]/g, "\\$&") : null;

  const [
    { rows: visitRows },
    sla,
    { rows: durations },
    { rows: bookedAgain },
    { rows: earlierRows },
  ] = await Promise.all([
    db
      .query(QUEUE_SQL(visitsOn(visitDate)), [visitDate, QUEUE_STATUSES, term, LAB_ONLY_DOCTOR])
      .then(async (res) => {
        if (!rxMoId) return res;
        const { rows: assigned } = await db.query(
          `SELECT id FROM giniflow_visits WHERE visit_date = $1::date AND rx_mo_id = $2`,
          [visitDate, rxMoId],
        );
        const ids = new Set(assigned.map((r) => r.id));
        return {
          ...res,
          rows: res.rows.filter(
            (r) =>
              ids.has(r.id) &&
              (!excludeConsultantId ||
                (r.assigned_doctor_id ?? r.assigned_sd_id) !== excludeConsultantId),
          ),
        };
      }),
    getSlaConfig(db),
    db.query(
      `SELECT v.id, v.assigned_doctor_id,
              EXTRACT(EPOCH FROM (next_ev.occurred_at - e.occurred_at)) / 60 AS minutes
         FROM giniflow_visit_events e
         JOIN giniflow_visits v ON v.id = e.visit_id
         JOIN LATERAL (
           SELECT occurred_at FROM giniflow_visit_events n
            WHERE n.visit_id = e.visit_id
              AND (n.occurred_at, n.id) > (e.occurred_at, e.id)
            ORDER BY n.occurred_at, n.id LIMIT 1
         ) next_ev ON TRUE
        WHERE v.visit_date = $1::date AND e.status = 'with_doctor'`,
      [visitDate],
    ),
    doctorId && scope !== "all"
      ? db.query(SECOND_CONSULT_SQL, [visitDate, doctorId])
      : Promise.resolve({ rows: [] }),
    rxMoId
      ? Promise.resolve({ rows: [] })
      : db.query(EARLIER_SQL, [
          visitDate,
          [...DONE_STATUSES, "abandoned", "back_for_tests"],
          scope === "all" ? null : doctorId,
          term,
        ]),
  ]);
  const pairs = await consultsForVisits(
    db,
    visitRows.map((r) => r.id),
  );
  const pairBookings = new Set(
    [...pairs.values()].flatMap((p) => [p.chief.appointment_id, p.sd.appointment_id]),
  );
  const secondRows = bookedAgain.filter((r) => !pairBookings.has(r.appointment_id));
  const rows = visitRows
    .filter((r) => !excludeConsultantId || pairs.get(r.id)?.chief.doctor_id !== excludeConsultantId)
    .map((r) => {
      const pair = pairs.get(r.id);
      if (!pair) return r;
      return {
        ...r,
        other_doctor: otherDoctorNote(r.current_status, pair, "sd"),
        current_status: statusForSide(r.current_status, pair, "sd"),
        assigned_doctor_id: pair.sd.doctor_id,
        doctor_name: pair.sd.doctor_name,
      };
    });
  const budgetFor = budgetLookup(sla);
  const budgets = budgetMap(sla);
  const mine = (r) => !r.assigned_doctor_id || !doctorId || r.assigned_doctor_id === doctorId;
  const inScope = (r) => scope === "all" || mine(r);
  const countable = (r) => scope === "all" || !doctorId || r.assigned_doctor_id === doctorId;

  const groups = { withMe: [], withOtherDoctor: [], resultsReady: [], pipeline: [], done: [] };
  const othersPipeline = new Map();
  const counters = {
    withMe: 0,
    withOtherDoctor: 0,
    resultsReady: 0,
    pipeline: 0,
    done: 0,
    missingResults: 0,
    total: 0,
  };
  const completedDurations = durations
    .filter(
      (d) =>
        !doctorId ||
        scope === "all" ||
        (pairs.get(d.id)?.sd.doctor_id ?? d.assigned_doctor_id) === doctorId,
    )
    .map((d) => Math.max(0, Math.round(Number(d.minutes))))
    .filter((m) => Number.isFinite(m));

  const busy = await busyStations(
    db,
    rows
      .filter((r) => r.tests_optional && r.current_status === "ready_for_doctor")
      .map((r) => r.id),
  );

  for (const row of rows) {
    row.busy_at = busyElsewhere(busy, row.id, "doctor")?.label ?? null;
    const isMine = mine(row);
    const group = groupOf(row, isMine);
    const belongsToOther = scope !== "all" && !isMine && group === "pipeline";
    const onScreen = inScope(row) || belongsToOther;
    const foundBySearch = term !== null && row.matches;
    if (!onScreen && !foundBySearch) continue;

    if (onScreen && countable(row)) {
      counters.total++;
      if (!belongsToOther) counters[group]++;
      if (!DONE_STATUSES.includes(row.current_status) && waitingOnLab(row)) {
        counters.missingResults++;
      }
    }

    const waited = minutesSince(row.status_since, row.paused_at ? new Date(row.paused_at) : now);
    const budget = budgetFor(slaKeyForStatus(row.current_status), row.category);

    const card = {
      visitId: row.id,
      patientId: row.patient_id,
      name: row.name,
      fileNo: row.file_no,
      age: row.age,
      sex: row.sex,
      visitNumber: row.visit_number,
      appointmentTime: (row.appointment_time || "").slice(0, 5) || null,
      category: row.category,
      stability: row.stability
        ? { state: row.stability, reasons: row.stability_reasons || [] }
        : null,
      recentConsult: row.recent_consult ?? null,
      priority: row.priority || "normal",
      priorityReason: row.priority_reason,
      blockedReason: row.blocked_reason,
      status: row.current_status,
      statusLabel: row.other_doctor || STATUS_LABEL[row.current_status] || row.current_status,
      otherDoctor: row.other_doctor ?? null,
      sdName: row.sd_name,
      doctorName: row.doctor_name,
      statusSince: row.status_since ? new Date(row.status_since).toISOString() : null,
      pausedAt: row.paused_at ? new Date(row.paused_at).toISOString() : null,
      checkedInAt: row.checked_in_at ? new Date(row.checked_in_at).toISOString() : null,
      waitMinutes: waited,
      waitBudget: budget,
      waitColour: budgetColour(waited ?? 0, budget),
      journey: railFor(row.current_status, reachedKeysFor(row.reached)),
      results: resultsLine(row),
      testsOptional: !!row.tests_optional,
      keyNumbers: keyNumbersFor(row.biomarkers),
      hasVitals: !!row.vitals_at,
    };

    if (!row.matches) continue;
    if (belongsToOther) {
      const key = row.assigned_doctor_id;
      if (!othersPipeline.has(key)) {
        othersPipeline.set(key, {
          doctorId: key,
          doctorName: row.doctor_name || "Unnamed consultant",
          cards: [],
        });
      }
      othersPipeline.get(key).cards.push(card);
    } else {
      groups[group].push(card);
    }
  }

  const needle = raw ? raw.toLowerCase() : null;
  const secondConsults = secondRows
    .map((r) => ({
      appointmentId: r.appointment_id,
      patientId: r.patient_id,
      name: r.name,
      fileNo: r.file_no,
      age: r.age,
      sex: r.sex,
      appointmentTime: (r.time_slot || "").slice(0, 5) || null,
      visitType: r.visit_type,
      seen: SECOND_CONSULT_DONE.includes(r.status),
      status: r.status,
      floorDoctor: r.floor_doctor,
    }))
    .filter((c) => !needle || `${c.name || ""} ${c.fileNo || ""}`.toLowerCase().includes(needle));
  for (const r of secondRows) {
    counters.total++;
    if (SECOND_CONSULT_DONE.includes(r.status)) counters.done++;
  }

  const rank = { urgent: 0, high: 1, normal: 2 };
  const byPriorityThenWait = (a, b) =>
    (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2) ||
    (b.waitMinutes ?? 0) - (a.waitMinutes ?? 0);
  for (const key of Object.keys(groups)) groups[key].sort(byPriorityThenWait);

  // Consultants ordered by who has the most waiting — the longest queue is the
  // one a covering colleague is most likely to be asked about.
  const pipelineOthers = [...othersPipeline.values()]
    .map((g) => ({ ...g, cards: g.cards.sort(byPriorityThenWait) }))
    .sort((a, b) => b.cards.length - a.cards.length || a.doctorName.localeCompare(b.doctorName));

  const avgVisitMinutes = completedDurations.length
    ? Math.round(completedDurations.reduce((a, b) => a + b, 0) / completedDurations.length)
    : null;

  groups.earlier = earlierRows.map(earlierCard);

  return {
    groups,
    pipelineOthers,
    secondConsults,
    query: raw,
    scope,
    counts: {
      total: counters.total,
      withMe: counters.withMe,
      resultsReady: counters.resultsReady,
      pipeline: counters.pipeline,
      completed: counters.done,
      missingResults: counters.missingResults,
      pipelineOthers: pipelineOthers.reduce((n, g) => n + g.cards.length, 0),
      avgVisitMinutes,
      visitBudgetMinutes: budgets.doctor ?? null,
      journeyBudgetMinutes: budgets.total_journey ?? null,
    },
  };
}

// Everything the consult screen reads. One round trip per patient.
export async function getConsult(visitId, db = pool) {
  const { rows } = await db.query(
    `SELECT v.id, v.patient_id, v.appointment_id, v.current_status, v.results_status, v.category, v.stability, v.stability_reasons,
            v.blocked_reason, v.priority, v.priority_reason,
            v.assigned_doctor_id, v.assigned_sd_id, v.visit_date::text AS visit_date,
            v.visit_date = ${IST_TODAY} AS is_today,
            ${RECENT_CONSULT_SQL("v")} AS recent_consult,
            ${MISSING_RESULTS_SQL("v", "p")} AS missing_results,
            (to_jsonb(v)->>'editing_by')::int AS editing_by,
            to_jsonb(v)->>'editing_since' AS editing_since,
            to_jsonb(v)->>'amended_at' AS amended_at,
            (SELECT COALESCE(ed.short_name, ed.name) FROM doctors ed
              WHERE ed.id = (to_jsonb(v)->>'editing_by')::int) AS editing_name,
            (SELECT e.actor_id FROM giniflow_visit_events e
              WHERE e.visit_id = v.id AND e.meta->>'source' = 'consult_finalize'
              ORDER BY e.occurred_at DESC LIMIT 1) AS finalized_by,
            EXISTS (SELECT 1 FROM giniflow_visit_events e
                     WHERE e.visit_id = v.id AND e.meta->>'source' = 'consult_finalize'
                       AND e.meta ? 'consultation_id') AS scribe_rx,
            p.name, p.file_no, p.age, p.sex, p.notes,
            COALESCE(doc.short_name, doc.name) AS doctor_name,
            sd.short_name  AS sd_name,
            seq.visit_number,
            a.biomarkers, a.compliance, a.pre_visit_compliance,
            a.doctor_name AS appointment_doctor_name,
            first_ev.occurred_at AS checked_in_at,
            last_ev.occurred_at  AS status_since
       FROM giniflow_visits v
       JOIN patients p ON p.id = v.patient_id
       LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
       LEFT JOIN doctors sd  ON sd.id  = v.assigned_sd_id
       LEFT JOIN appointments a ON a.id = v.appointment_id
       CROSS JOIN LATERAL (SELECT ${PRIOR_VISITS_SQL("v")} + 1 AS visit_number) seq
       LEFT JOIN LATERAL (
         SELECT occurred_at FROM giniflow_visit_events e
          WHERE e.visit_id = v.id AND e.status = 'checked_in' ORDER BY occurred_at LIMIT 1
       ) first_ev ON TRUE
       LEFT JOIN LATERAL (
         SELECT occurred_at FROM giniflow_visit_events e
          WHERE e.visit_id = v.id AND ${WAIT_SINCE_SQL("e", "v")}
          ORDER BY occurred_at DESC, id DESC LIMIT 1
       ) last_ev ON TRUE
      WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) return null;
  const v = rows[0];
  const pair = await consultsOf(db, v.id);
  const key = await consultKey(db, v.id, "sd");
  const hidden = await hiddenFromDoctor(db, v.patient_id, pair?.sd.doctor_id);
  if (pair) {
    v.current_status = statusForSide(v.current_status, pair, "sd");
    v.assigned_doctor_id = pair.sd.doctor_id;
    v.doctor_name = pair.sd.doctor_name;
    Object.assign(v, {
      appointment_id: pair.sd.appointment_id ?? v.appointment_id,
      appointment_doctor_name: pair.sd.doctor_full_name,
      assigned_sd_id: null,
      finalized_by: pair.sd.finalized_by,
      scribe_rx: pair.sd.finalized_source === "scribe",
      editing_by: pair.sd.editing_by,
      editing_name: pair.sd.editing_name,
      editing_since: pair.sd.editing_since,
      amended_at: pair.sd.amended_at,
    });
  }

  const [
    { rows: history },
    vitals,
    lastVitals,
    { rows: sdNote },
    { rows: proposals },
    { rows: orders },
    { rows: diagnoses },
    { rows: labs },
    { rows: reports },
    { rows: carePlan },
    { rows: lastVisit },
  ] = await Promise.all([
    db.query(
      `SELECT appointment_date, biomarkers FROM appointments
        WHERE patient_id = $1 AND biomarkers IS NOT NULL
          AND appointment_date < COALESCE(
                (SELECT visit_date FROM giniflow_visits WHERE id = $2),
                (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
        ORDER BY appointment_date DESC NULLS LAST LIMIT 8`,
      [v.patient_id, visitId],
    ),
    todaysVitals(visitId, { patientId: v.patient_id, visitDate: v.visit_date }, db),
    previousVitals(v.patient_id, v.visit_date, db),
    db.query(
      `SELECT n.plan, n.source, n.updated_at, d.short_name AS author
         FROM giniflow_sd_notes n
         LEFT JOIN doctors d ON d.id = n.authored_by
        WHERE n.visit_id = $1${key.only("n")}`,
      [visitId],
    ),
    db.query(
      `SELECT r.id, r.medicine_name, r.from_dose, r.to_dose, r.reason, r.change_type,
              r.status, r.decided_at, d.short_name AS proposed_by_name
         FROM giniflow_rx_proposals r
         LEFT JOIN doctors d ON d.id = r.proposed_by
        WHERE r.visit_id = $1${key.only("r")} ORDER BY r.created_at`,
      [visitId],
    ),
    db.query(
      `SELECT o.id, o.urgency, o.payment_status, o.sample_status, o.created_at,
              COALESCE(json_agg(t.test_name ORDER BY t.test_name)
                       FILTER (WHERE t.test_name IS NOT NULL), '[]'::json) AS tests,
              COALESCE(json_agg(json_build_object('id', t.id, 'name', t.test_name)
                                ORDER BY t.test_name)
                       FILTER (WHERE t.test_name IS NOT NULL), '[]'::json) AS items,
                ${TEAM_NOTE_SQL("o")} AS team_note
           FROM giniflow_lab_orders o
         LEFT JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1
        GROUP BY o.id ORDER BY o.created_at`,
      [visitId],
    ),
    db.query(
      `SELECT diagnosis_id, label, status, category, key_value, trend, since_year, notes
         FROM diagnoses WHERE patient_id = $1 AND is_active
        ORDER BY CASE category WHEN 'primary' THEN 0 ELSE 1 END, sort_order, id`,
      [v.patient_id],
    ),
    // The chart's own lab table — Gini Flow reads the patient's chart, it does
    // not keep a second one.
    db.query(
      `SELECT DISTINCT ON (COALESCE(canonical_name, test_name))
              COALESCE(canonical_name, test_name) AS test, test_name, result, result_text,
              unit, ref_range, flag, panel_name, test_date
         FROM lab_results
        WHERE patient_id = $1
          AND ${nonTestPredicate("COALESCE(canonical_name, test_name)")}
          AND ${nonTestPredicate("test_name")}
        ORDER BY COALESCE(canonical_name, test_name), test_date DESC, id DESC`,
      [v.patient_id],
    ),
    db.query(
      `SELECT id, doc_type, title, doc_date, created_at, file_name, mime_type, source, notes,
              consultation_id
         FROM documents WHERE patient_id = $1
        ORDER BY COALESCE(doc_date, created_at::date) DESC LIMIT 30`,
      [v.patient_id],
    ),
    db.query(
      `SELECT treatment, lifestyle, internal_note, next_visit_date::text AS next_visit_date,
              next_visit_interval, goals, smbg, monitoring_note, needs_admission,
              lab_at_gini, lab_test_date::text AS lab_test_date,
              ${ONLINE_CONSULT_SQL("giniflow_care_plans")}, updated_at
         FROM giniflow_care_plans WHERE visit_id = $1${key.only()}`,
      [visitId],
    ),
    db.query(
      `SELECT appointment_date::text AS date FROM appointments
        WHERE patient_id = $1 AND status = 'completed'
          AND appointment_date < COALESCE(
                (SELECT visit_date FROM giniflow_visits WHERE id = $2),
                (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
        ORDER BY appointment_date DESC NULLS LAST LIMIT 1`,
      [v.patient_id, visitId],
    ),
  ]);

  const current = { ...(v.biomarkers || {}) };
  if (vitals) {
    if (vitals.bp_sys != null) current.sbp = vitals.bp_sys;
    if (vitals.bp_dia != null) current.dbp = vitals.bp_dia;
    if (vitals.weight != null) current.weight = vitals.weight;
    if (vitals.bmi != null) current.bmi = vitals.bmi;
  }
  const previous = history[0]?.biomarkers || null;
  const brief = buildBrief(current, previous);
  const optional = await testsOptional(db, visitId);
  const testsPending = optional ? (await getTestsHold(visitId, db)).count : 0;
  const hidesHistory = await rxHidesHistory(v.appointment_doctor_name, db);

  return {
    historyOnRx: !hidesHistory,
    visitId: v.id,
    patientId: v.patient_id,
    appointmentId: v.appointment_id,
    visitDate: v.visit_date,
    name: v.name,
    fileNo: v.file_no,
    age: v.age,
    sex: v.sex,
    visitNumber: v.visit_number,
    category: v.category,
    stability: v.stability ? { state: v.stability, reasons: v.stability_reasons || [] } : null,
    recentConsult: v.recent_consult ?? null,
    priority: v.priority || "normal",
    priorityReason: v.priority_reason,
    status: v.current_status,
    statusLabel: STATUS_LABEL[v.current_status] || v.current_status,
    resultsStatus: v.results_status,
    missingResults: v.missing_results || [],
    testsOptional: optional,
    testsPending,
    blockedReason: v.blocked_reason,
    sdName: v.sd_name,
    doctorName: v.doctor_name,
    assignedDoctorId: v.assigned_doctor_id,
    checkedInAt: v.checked_in_at ? new Date(v.checked_in_at).toISOString() : null,
    statusSince: v.status_since ? new Date(v.status_since).toISOString() : null,
    // A finalized visit is read-only; the only writable path is an addendum.
    finalized:
      DONE_STATUSES.includes(v.current_status) ||
      (optional && !!v.scribe_rx && ["abandoned", "back_for_tests"].includes(v.current_status)),
    isToday: !!v.is_today,
    finalizedBy: v.finalized_by ?? null,
    scribeRx: !!v.scribe_rx,
    assignedSdId: v.assigned_sd_id ?? null,
    editing: v.editing_by
      ? { by: v.editing_by, name: v.editing_name, since: v.editing_since }
      : null,
    amendedAt: v.amended_at || null,
    inRoom: v.current_status === "with_doctor",
    header: {
      lastVisitDate: lastVisit[0]?.date || null,
      compliancePct: v.pre_visit_compliance?.pct ?? null,
      summary: brief.summary,
    },
    tiles: brief.tiles,
    markers: brief.markers,
    concerns: {
      reports: brief.reportConcerns,
      patient: [],
      sinceLast: [],
    },
    diagnoses,
    labs,
    reports: withoutHidden(reports, hidden),
    vitals,
    lastVitals,
    biomarkerHistory: history
      .map((h) => ({ date: h.appointment_date, biomarkers: h.biomarkers }))
      .reverse(),
    moPlan: sdNote[0]
      ? { plan: sdNote[0].plan, author: sdNote[0].author, updatedAt: sdNote[0].updated_at }
      : null,
    proposals,
    orders: orders.map((o) => ({ ...o, tests: o.tests || [] })),
    carePlan: carePlan[0]
      ? { ...carePlan[0], goals: carePlan[0].goals || [] }
      : { treatment: "", lifestyle: "", internalNote: "", goals: [] },
  };
}

// The trend behind a tapped tile.
export async function getTrend(patientId, marker, db = pool) {
  const { rows } = await db.query(
    `SELECT appointment_date::text AS date, biomarkers FROM appointments
      WHERE patient_id = $1 AND biomarkers IS NOT NULL
      ORDER BY appointment_date`,
    [patientId],
  );
  const key = marker === "bp" ? "sbp" : marker;
  const series = rows
    .map((r) => ({ date: r.date, value: Number(r.biomarkers?.[key]) }))
    .filter((p) => Number.isFinite(p.value));
  return { marker, series };
}
export async function visitConsultantId(visitId, db = pool) {
  const { rows } = await db.query(
    `SELECT v.id, COALESCE(v.assigned_doctor_id, a.doctor_id) AS consultant_id
       FROM giniflow_visits v
       LEFT JOIN appointments a ON a.id = v.appointment_id
      WHERE v.id::text = $1`,
    [String(visitId)],
  );
  if (!rows.length) return null;
  return (await consultsOf(db, rows[0].id))?.sd.doctor_id ?? rows[0].consultant_id ?? null;
}

export async function visitOwnership(visitId, doctorId, db = pool) {
  const { rows } = await db.query(
    `SELECT v.id, v.assigned_doctor_id, COALESCE(d.short_name, d.name) AS doctor_name,
            (to_jsonb(v)->>'editing_by')::int AS editing_by
       FROM giniflow_visits v
       LEFT JOIN doctors d ON d.id = v.assigned_doctor_id
      WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) return { found: false, readOnly: false, ownerName: null };
  return ownershipFor(rows[0], await consultsOf(db, rows[0].id), doctorId);
}

const ownershipFor = (row, pair, doctorId) => {
  const owner = pair?.sd.doctor_id ?? row.assigned_doctor_id;
  const editingBy = pair ? pair.sd.editing_by : row.editing_by;
  return {
    found: true,
    twoConsults: !!pair,
    readOnly: !!owner && !!doctorId && owner !== doctorId && editingBy !== doctorId,
    ownerName: pair?.sd.doctor_name ?? row.doctor_name,
  };
};

export async function rowOwnership(table, rowId, doctorId, db = pool) {
  const { rows } = await db.query(
    `SELECT v.id AS visit_id, v.assigned_doctor_id, COALESCE(d.short_name, d.name) AS doctor_name,
            (to_jsonb(v)->>'editing_by')::int AS editing_by
       FROM ${table} r
       JOIN giniflow_visits v ON v.id = r.visit_id
       LEFT JOIN doctors d ON d.id = v.assigned_doctor_id
      WHERE r.id = $1`,
    [rowId],
  );
  if (!rows.length) return { found: false, readOnly: false, ownerName: null };
  return ownershipFor(rows[0], await consultsOf(db, rows[0].visit_id), doctorId);
}

async function refuseChiefAtConsultantStop(client, visitId, doctorId) {
  if (!doctorId) return;
  const { rows } = await client.query(
    `SELECT COALESCE(d.short_name, d.name) AS name FROM doctors d
      WHERE d.id = $2 AND d.chief_step AND ${SEES_CHIEF_AND_CONSULTANT_SQL("$1")}`,
    [visitId, doctorId],
  );
  if (rows.length) {
    throw Object.assign(
      new Error(
        `${rows[0].name} sees this patient at the Chief Endocrinologist station — the SD consultation is with the other consultant`,
      ),
      { status: 409 },
    );
  }
}

export async function startConsult(
  visitId,
  actorId = null,
  db = pool,
  { consultantId, byRxMo = false } = {},
) {
  const roomId = consultantId ?? actorId;
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT v.current_status, v.visit_date, v.assigned_doctor_id,
              (SELECT COALESCE(d.short_name, d.name) FROM doctors d
                WHERE d.id = v.assigned_doctor_id) AS assigned_doctor_name
         FROM giniflow_visits v WHERE v.id = $1 FOR UPDATE`,
      [visitId],
    );
    if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
    await refuseChiefAtConsultantStop(client, visitId, roomId);
    const pair = await consultsOf(client, visitId);
    assertSideMayStart(rows[0].current_status, pair, "sd");
    const ownerId = pair?.sd.doctor_id ?? rows[0].assigned_doctor_id;
    const ownerName = pair?.sd.doctor_name ?? rows[0].assigned_doctor_name;

    if (roomId && rows[0].current_status === "with_doctor" && ownerId && ownerId !== roomId) {
      throw Object.assign(
        new Error(
          `This patient is already in ${ownerName || "another consultant"}'s room — they cannot be in two places at once`,
        ),
        { status: 409 },
      );
    }

    if (roomId && !byRxMo) {
      const { rows: busy } = await client.query(
        `SELECT v.id, p.name, v.assigned_doctor_id FROM giniflow_visits v
           JOIN patients p ON p.id = v.patient_id
          WHERE v.visit_date = $1::date AND v.current_status = 'with_doctor'
            AND v.id <> $2`,
        [rows[0].visit_date, visitId],
      );
      const inRooms = await consultsForVisits(
        client,
        busy.map((b) => b.id),
      );
      const mine = busy.find(
        (b) => (inRooms.get(b.id)?.sd.doctor_id ?? b.assigned_doctor_id) === roomId,
      );
      if (mine) {
        throw Object.assign(
          new Error(`${mine.name} is already in the room — finish or release them first`),
          { status: 409 },
        );
      }
    }

    if (rows[0].current_status !== "with_doctor") {
      await advanceStatus(client, {
        visitId,
        toStatus: "with_doctor",
        actorRole: "doctor",
        actorId,
        allowSkip: true,
      });
    }
    await client.query(
      `UPDATE giniflow_visits SET assigned_doctor_id = COALESCE(assigned_doctor_id, $2),
              updated_at = NOW() WHERE id = $1`,
      [visitId, roomId],
    );
    const seeded = await seedDraftOn(client, visitId);

    await client.query("COMMIT");
    return { started: true, seeded: seeded.seeded };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function releaseConsult(visitId, actorId = null, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT current_status FROM giniflow_visits WHERE id = $1 FOR UPDATE`,
      [visitId],
    );
    if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
    if (rows[0].current_status !== "with_doctor") {
      throw Object.assign(new Error("This patient is not in the room"), { status: 409 });
    }
    const origin = await statusBeforeClaim(client, visitId);
    await returnToQueue(client, {
      visitId,
      toStatus: origin.status,
      actorRole: "doctor",
      actorId,
      meta: { released: true },
    });
    if (origin.since) await undoClaim(client, visitId, origin);
    await client.query("COMMIT");
    return { released: true, toStatus: origin.status };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

const BEFORE_CONSULTANT = CHAIN.slice(0, CHAIN.indexOf("with_doctor"));

async function statusBeforeClaim(client, visitId) {
  const { rows } = await client.query(
    `SELECT e.status, e.occurred_at AS since
       FROM giniflow_visit_events e
      WHERE e.visit_id = $1
        AND e.status = ANY($2::text[])
        AND e.occurred_at < (
          SELECT max(occurred_at) FROM giniflow_visit_events
           WHERE visit_id = $1 AND status = 'with_doctor')
      ORDER BY e.occurred_at DESC
      LIMIT 1`,
    [visitId, BEFORE_CONSULTANT],
  );
  return rows[0] || { status: "ready_for_doctor", since: null };
}

async function undoClaim(client, visitId, origin) {
  const passed = CHAIN.slice(CHAIN.indexOf(origin.status) + 1, CHAIN.indexOf("with_doctor") + 1);
  await client.query(
    `UPDATE giniflow_visit_steps
        SET status = 'pending',
            started_at = CASE WHEN started_at >= $3 THEN NULL ELSE started_at END,
            completed_at = NULL
      WHERE visit_id = $1
        AND chain_status = ANY($2::text[])
        AND status IN ('done', 'in_progress')
        AND COALESCE(completed_at, started_at) >= $3`,
    [visitId, passed, origin.since],
  );
  if (CHAIN.indexOf(origin.status) >= CHAIN.indexOf("ready_for_doctor")) return;
  const key = await consultKey(client, visitId, "sd");
  await client.query(
    `DELETE FROM giniflow_rx_items
      WHERE visit_id = $1${key.only()}
        AND NOT EXISTS (
          SELECT 1 FROM giniflow_rx_items
           WHERE visit_id = $1${key.only()}
             AND (change_type <> 'continued' OR updated_at <> created_at OR created_at < $2))`,
    [visitId, origin.since],
  );
}

export async function saveCarePlan(visitId, plan, actorId = null, db = pool) {
  const nextVisitDate = (await skipOffDaysForVisit(plan.nextVisitDate, visitId, db)) || null;
  return withFollowUpRoom(db, { visitId, date: nextVisitDate }, async (client) => {
    const online = onlineConsultOf(plan);
    if (online) await assertOnlineConsultRoom(client, visitId, online.date);
    return writeCarePlan(client, visitId, { ...plan, nextVisitDate }, actorId);
  });
}

async function writeCarePlan(db, visitId, plan, actorId) {
  const key = await consultKeyToWrite(db, visitId);
  const { rows } = await db.query(
    `INSERT INTO giniflow_care_plans
       (visit_id${key.column}, treatment, lifestyle, internal_note, next_visit_date,
        next_visit_interval, goals, source, authored_by, smbg, monitoring_note, needs_admission,
        lab_at_gini, lab_test_date, online_consult_date, online_consult_note)
     VALUES ($1${key.value},$2,$3,$4,$5,$6,$7::jsonb,$8,$9,COALESCE($10, false),NULLIF(btrim($11::text), ''),COALESCE($12, false),
             $13::boolean, CASE WHEN $13::boolean IS FALSE THEN NULL ELSE $14::date END,
             $16::date, $17::text)
     ON CONFLICT (visit_id${key.column}) DO UPDATE
        SET treatment = EXCLUDED.treatment,
            lifestyle = EXCLUDED.lifestyle,
            internal_note = EXCLUDED.internal_note,
            next_visit_date = EXCLUDED.next_visit_date,
            next_visit_interval = EXCLUDED.next_visit_interval,
            goals = EXCLUDED.goals,
            smbg = COALESCE($10, giniflow_care_plans.smbg),
            needs_admission = COALESCE($12, giniflow_care_plans.needs_admission),
            lab_at_gini = CASE WHEN $15::boolean THEN $13::boolean ELSE giniflow_care_plans.lab_at_gini END,
            lab_test_date = CASE WHEN NOT $15::boolean THEN giniflow_care_plans.lab_test_date
                                 WHEN $13::boolean IS TRUE THEN $14::date ELSE NULL END,
            online_consult_date = CASE WHEN $18::boolean THEN $16::date
                                       ELSE giniflow_care_plans.online_consult_date END,
            online_consult_note = CASE WHEN $18::boolean THEN $17::text
                                       ELSE giniflow_care_plans.online_consult_note END,
            monitoring_note = CASE WHEN $11::text IS NULL THEN giniflow_care_plans.monitoring_note
                                   ELSE NULLIF(btrim($11::text), '') END,
            source = EXCLUDED.source,
            authored_by = COALESCE(EXCLUDED.authored_by, giniflow_care_plans.authored_by),
            updated_at = NOW()
     RETURNING visit_id, updated_at`,
    [
      visitId,
      plan.treatment ?? null,
      plan.lifestyle ?? null,
      plan.internalNote ?? null,
      plan.nextVisitDate,
      plan.nextVisitInterval ?? null,
      JSON.stringify(plan.goals ?? []),
      plan.source || "typed",
      actorId,
      typeof plan.smbg === "boolean" ? plan.smbg : null,
      typeof plan.monitoringNote === "string" ? plan.monitoringNote : null,
      typeof plan.needsAdmission === "boolean" ? plan.needsAdmission : null,
      typeof plan.labAtGini === "boolean" ? plan.labAtGini : null,
      plan.labAtGini === true ? plan.labTestDate || null : null,
      plan.labAtGini !== undefined,
      onlineConsultOf(plan)?.date ?? null,
      onlineConsultOf(plan)?.note ?? null,
      !!onlineConsultOf(plan),
    ],
  );
  return rows[0];
}

export async function decideProposal(proposalId, decision, actorId = null, db = pool) {
  if (!["approved", "adjusted", "rejected"].includes(decision.status)) {
    throw Object.assign(new Error(`Unknown decision: ${decision.status}`), { status: 400 });
  }
  if (decision.status === "rejected" && !decision.note) {
    throw Object.assign(new Error("Rejecting a proposal needs a reason"), { status: 400 });
  }
  const { rows } = await db.query(
    `UPDATE giniflow_rx_proposals
        SET status = $2,
            to_dose = COALESCE($3, to_dose),
            -- COALESCE, because giniflow_rx_proposals.reason is nullable and the
            -- MO is not required to give one: NULL || ' · consultant: …' is NULL
            -- in Postgres, so the consultant's mandatory justification for
            -- overruling a colleague was being written as nothing (CS-08).
            reason = CASE WHEN $4::text IS NULL THEN reason
                          ELSE NULLIF(CONCAT_WS(' · ', reason, 'consultant: ' || $4), '') END,
            decided_by = $5, decided_at = NOW()
      WHERE id = $1
      RETURNING id, medicine_name, from_dose, to_dose, status, decided_at`,
    [proposalId, decision.status, decision.adjustedDose ?? null, decision.note ?? null, actorId],
  );
  if (!rows.length) throw Object.assign(new Error("Proposal not found"), { status: 404 });
  return rows[0];
}
