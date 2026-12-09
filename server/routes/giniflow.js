import { Router } from "express";
import jwt from "jsonwebtoken";
import pool from "../config/db.js";
import { handleError } from "../utils/errorHandler.js";
import { requireCapability } from "../middleware/auth.js";
import { validate, validateQuery } from "../middleware/validate.js";
import {
  giniflowDateQuerySchema,
  giniflowReportQuerySchema,
  giniflowSearchQuerySchema,
  giniflowSlaUpdateSchema,
  giniflowPrioritySchema,
  giniflowReorderSchema,
  giniflowMoveSchema,
  giniflowNoticeSchema,
  giniflowBehindQuerySchema,
  giniflowTokenQuerySchema,
  giniflowTokenSchema,
} from "../schemas/index.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { STATUS_LABEL } from "../../shared/giniflowStatus.js";
import { isUuid } from "../../shared/crmReferralRules.js";
import { publishNotice, realtimeStatus } from "../services/giniflow/realtimeBus.js";
import { getStationTimes, pauseVisit, resumeVisit } from "../services/giniflow/statusEngine.js";
import {
  getSlaConfig,
  budgetMap,
  getDayBoard,
  getBottleneck,
  getDayStats,
  getStationAverages,
  searchDayVisits,
  boardClock,
  getTestsOrderedAt,
  getTestSegments,
  getScribeLabMarks,
} from "../services/giniflow/board.js";
import { getBehindTheFloor, getBehindVisits } from "../services/giniflow/observation.js";
import {
  LAB_ONLY_DOCTOR,
  labOnlyPredicate,
  APPOINTMENT_ARRIVED_AT_SQL,
  getLabOnlyTimeline,
  getLabTrack,
} from "../services/giniflow/labOnlyVisits.js";
import { setPriority, reorderColumn, moveToColumn } from "../services/giniflow/queue.js";
import { listTokenQueue, setToken, TokenError } from "../services/giniflow/token.js";
import { seedDemoDay, cleanDemoDay, demoAllowed } from "../services/giniflow/demo.js";
import { addClient, removeClient, hubStatus } from "../services/giniflow/eventHub.js";
import { trackByToken } from "../services/giniflow/journey.js";
import { getMachineTrack } from "../services/giniflow/machineStation.js";
import { getTestsHold, testsNoLongerHold, testsOptional } from "../services/giniflow/testsHold.js";
import { REST_SKIPPED_SQL } from "../services/giniflow/vitalsRest.js";
import { getFlowReport } from "../services/giniflow/reports.js";
import { getDayTestsDue } from "../services/giniflow/testsDue.js";

const router = Router();

// Live updates for the board and the stations (docs/gini-flow/12-REALTIME-PLAN.md).
//
// Server-Sent Events rather than a socket to Supabase Realtime: this way the
// connection is authenticated by our own middleware — `EventSource` cannot set
// headers, which is exactly what the `?token=` form in middleware/auth.js is
// for — and no anon key reaches the browser. The frames carry a signal, never a
// patient row; the screen refetches through the API it is already signed in to.
// The patient's own view of their journey. No login — the opaque token IS the
// credential — so the payload carries a first name and their stops, nothing
// that would identify them to someone who found the link.
// Public paths are listed explicitly in middleware/auth.js; this one is there.
router.get("/giniflow/track/:token", async (req, res) => {
  try {
    const view = await trackByToken(req.params.token);
    if (!view) return res.status(404).json({ error: "Not found" });
    res.json(view);
  } catch (e) {
    handleError(res, e, "Gini Flow track");
  }
});

router.get("/giniflow/events", requireCapability(CAP.GINIFLOW_VIEW), async (req, res) => {
  try {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || "") ? req.query.date : null;

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      // `no-transform` is what stops the compression middleware buffering the
      // stream; `X-Accel-Buffering` is the same instruction to nginx. Without
      // them nothing arrives until the connection closes.
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    });

    const client = addClient(res, {
      date,
      lastEventId: req.headers["last-event-id"] || req.query.lastEventId || null,
    });
    if (!client) {
      res.write(`event: full\ndata: {"reason":"too many open screens"}\n\n`);
      return res.end();
    }
    req.on("close", () => removeClient(client));
  } catch (e) {
    handleError(res, e, "Gini Flow live events");
  }
});

router.get("/giniflow/events/status", requireCapability(CAP.GINIFLOW_VIEW), (req, res) => {
  res.json({ ...hubStatus(), realtime: realtimeStatus() });
});

// ── Supabase Realtime ───────────────────────────────────────────────────────
// docs/gini-flow/21-SUPABASE-REALTIME-PLAN.md §4.3.
//
// Scribe's auth is its own JWT system, not Supabase Auth. Realtime accepts any
// token signed with the project's JWT secret, so the server mints a second,
// much narrower one rather than the app adopting Supabase Auth wholesale.
//
// One hour and no refresh token, deliberately: the browser has to come back
// here, where the capability is re-checked against a live `auth_sessions` row.
// A long-lived token would outlive a revoked login, which is the failure this
// shape exists to prevent.
const REALTIME_TOKEN_TTL_S = 3600;

router.get("/giniflow/realtime-token", requireCapability(CAP.GINIFLOW_VIEW), async (req, res) => {
  try {
    const secret = process.env.SUPABASE_JWT_SECRET;
    const url = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    // Not an error: Realtime is additive while SSE still carries every event,
    // so an unconfigured server tells the client to stay on SSE rather than
    // failing a screen that works.
    if (!secret || !url || !anonKey) return res.json({ enabled: false });

    // The days this token may listen to. Today and tomorrow covers every screen
    // — the stations show today, triage shows either — and naming them means a
    // token cannot be replayed against an arbitrary date.
    const { rows } = await pool.query(
      `SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS today,
              ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 1)::text AS tomorrow,
              ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1)::text AS yesterday`,
    );
    const days = [rows[0].yesterday, rows[0].today, rows[0].tomorrow];

    const token = jwt.sign(
      {
        role: "authenticated",
        sub: String(req.doctor?.doctor_id ?? "giniflow"),
        giniflow_rt: "v1",
        giniflow_days: days,
      },
      secret,
      { expiresIn: REALTIME_TOKEN_TTL_S },
    );
    res.json({ enabled: true, token, url, anonKey, days, expiresIn: REALTIME_TOKEN_TTL_S });
  } catch (e) {
    handleError(res, e, "Gini Flow realtime token");
  }
});

// The coordinator telling a station it is the bottleneck — the one message no
// table change implies, and the reason this transport exists (§3).
router.post(
  "/giniflow/notify",
  requireCapability(CAP.GINIFLOW_MANAGE_QUEUE),
  validate(giniflowNoticeSchema),
  async (req, res) => {
    try {
      const from =
        (req.doctor?.short_name || req.doctor?.doctor_name || "").trim() || "Coordinator";
      const sent = [];
      let reachable = false;
      for (const station of req.body.stations) {
        const r = await publishNotice(station, {
          text: req.body.text,
          from,
          at: new Date().toISOString(),
        });
        if (r.published) sent.push(station);
        if (r.reachable) reachable = true;
      }
      // `reachable` is the honest half. Publishing succeeds whenever the service
      // key is set, but until the browser half is configured no station screen
      // can subscribe — so "sent" would be true and "heard" false. A coordinator
      // who believes a desk was told stops walking over to tell them (RT-04).
      res.json({ sent, delivered: sent.length, requested: req.body.stations.length, reachable });
    } catch (e) {
      handleError(res, e, "Gini Flow notify");
    }
  },
);

// "Today" is the IST day. The server runs UTC, so CURRENT_DATE would show
// yesterday's board to anyone on the floor before 05:30 IST.
const istToday = async () =>
  (await pool.query(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).rows[0].d;

const resolveDate = async (raw) => (/^\d{4}-\d{2}-\d{2}$/.test(raw || "") ? raw : await istToday());

// Who is behind, and which desk owes the step (39-HYBRID-FLOOR-PLAN.md §5.4).
//
// Read-only, and on the board's own capability rather than a new one: it answers
// the same question the board does — where is everybody — and the answer is only
// useful to whoever is already responsible for the floor.
router.get(
  "/giniflow/behind",
  requireCapability(CAP.GINIFLOW_BOARD),
  validateQuery(giniflowBehindQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const [stations, visits] = await Promise.all([
        getBehindTheFloor(date, pool),
        getBehindVisits(date, pool, { station: req.query.station || null }),
      ]);
      res.json({ date, stations, visits, total: stations.reduce((n, s) => n + s.visits, 0) });
    } catch (e) {
      handleError(res, e, "Gini Flow behind");
    }
  },
);

router.get(
  "/giniflow/tests-due",
  requireCapability(CAP.GINIFLOW_BOARD),
  validateQuery(giniflowDateQuerySchema),
  async (req, res) => {
    try {
      res.json(await getDayTestsDue(await resolveDate(req.query.date)));
    } catch (e) {
      handleError(res, e, "Gini Flow tests due today");
    }
  },
);

// Everything the board needs in one request. serverTime lets the client tick its
// timers against the server rather than a wall display's drifting clock.
router.get(
  "/giniflow/board",
  requireCapability(CAP.GINIFLOW_BOARD),
  validateQuery(giniflowDateQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const now = new Date();
      const sla = await getSlaConfig();
      const [board, stationAverages] = await Promise.all([
        getDayBoard(date, sla, boardClock(date, now)),
        getStationAverages(date, sla),
      ]);
      const stats = await getDayStats(date, board, sla);

      res.json({
        date,
        serverTime: now.toISOString(),
        columns: board.columns,
        stats,
        bottleneck: getBottleneck(board.columns),
        stationAverages,
        slaConfig: sla,
      });
    } catch (e) {
      handleError(res, e, "Gini Flow board");
    }
  },
);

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

router.get("/giniflow/visits/:id/timeline", async (req, res) => {
  try {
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
      [req.params.id, LAB_ONLY_DOCTOR],
    );
    const { rows: journeySteps } = await pool.query(
      `SELECT id, step_name AS label, planned_duration_min AS budget, status, chain_status
         FROM giniflow_visit_steps
        WHERE visit_id = $1
        ORDER BY step_order`,
      [req.params.id],
    );
    if (!visit.rows.length) return res.status(404).json({ error: "Visit not found" });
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
    const testsHold = labOnly ? null : await getTestsHold(req.params.id);
    const [labOrderedAt, tests, scribeLabMarks] = labOnly
      ? [null, { segments: [], orderTimes: [] }, []]
      : await Promise.all([
          getTestsOrderedAt(req.params.id),
          getTestSegments(req.params.id, now),
          getScribeLabMarks(req.params.id),
        ]);
    const steps = labOnly
      ? await getLabOnlyTimeline(
          pool,
          {
            visitId: req.params.id,
            visitDate: visit.rows[0].visit_date,
            patientId: visit.rows[0].patient_id,
            fileNo: visit.rows[0].file_no,
          },
          now,
        )
      : await getStationTimes(pool, req.params.id, budgetMap(sla), now, {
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

    const machineTrack = await getMachineTrack(pool, req.params.id, now);
    const reportsPending =
      !labOnly &&
      testsHold.pending &&
      !testsNoLongerHold({
        tests_optional: await testsOptional(pool, req.params.id),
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

    res.json({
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
    });
  } catch (e) {
    handleError(res, e, "Gini Flow timeline");
  }
});

// Search is server-side: the floor can hold 100+ patients and the answer must
// not depend on which cards happen to be rendered.
router.get(
  "/giniflow/search",
  requireCapability(CAP.GINIFLOW_BOARD),
  validateQuery(giniflowSearchQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      res.json({ date, query: req.query.q, results: await searchDayVisits(date, req.query.q) });
    } catch (e) {
      handleError(res, e, "Gini Flow search");
    }
  },
);

router.get("/giniflow/sla-config", async (req, res) => {
  try {
    res.json({ slaConfig: await getSlaConfig() });
  } catch (e) {
    handleError(res, e, "Gini Flow SLA config");
  }
});

router.patch(
  "/giniflow/sla-config",
  requireCapability(CAP.GINIFLOW_SLA_ADMIN),
  validate(giniflowSlaUpdateSchema),
  async (req, res) => {
    const { budgets } = req.body;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const b of budgets) {
        // `categoryOverrides` is optional and COALESCEd, so a client that sends
        // only budgets — the shape this endpoint had before Phase 4 — leaves
        // existing overrides alone rather than wiping them. An explicit `{}`
        // clears them, which is how the drawer removes one.
        await client.query(
          `UPDATE giniflow_sla_config
              SET budget_minutes    = $2,
                  category_overrides = COALESCE($4::jsonb, category_overrides),
                  updated_at = NOW(),
                  updated_by = $3
            WHERE station = $1`,
          [
            b.station,
            b.budgetMinutes,
            req.doctor?.short_name || req.doctor?.doctor_name || null,
            b.categoryOverrides === undefined ? null : JSON.stringify(b.categoryOverrides),
          ],
        );
      }
      await client.query("COMMIT");
      res.json({ slaConfig: await getSlaConfig() });
    } catch (e) {
      await client.query("ROLLBACK");
      handleError(res, e, "Gini Flow SLA update");
    } finally {
      client.release();
    }
  },
);

router.get(
  "/giniflow/reports",
  requireCapability(CAP.GINIFLOW_REPORTS),
  validateQuery(giniflowReportQuerySchema),
  async (req, res) => {
    try {
      res.json(await getFlowReport(req.query.start, req.query.end, await getSlaConfig()));
    } catch (e) {
      handleError(res, e, "Gini Flow reports");
    }
  },
);

// ── Queue management ────────────────────────────────────────────────────────
// Three ways the floor manager rearranges the board, all behind one capability.
// An illegal move is the manager's mistake, not a server fault, so it answers
// 409 with the reason the chain gave rather than a 500.

const queueError = (res, e, label) => {
  if (
    /^(Illegal transition|Unknown |No such visit|Column |Move one station|Cannot move)/.test(
      e.message || "",
    )
  ) {
    return res.status(409).json({ error: e.message });
  }
  return handleError(res, e, label);
};

router.get(
  "/giniflow/tokens",
  requireCapability(CAP.GINIFLOW_TOKEN_ASSIGN),
  validateQuery(giniflowTokenQuerySchema),
  async (req, res) => {
    try {
      const { doctor, from, to, q } = req.query;
      res.json(
        await listTokenQueue({
          date: await resolveDate(req.query.date),
          doctorIds: doctor,
          from,
          to,
          q,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow token queue");
    }
  },
);

router.patch(
  "/giniflow/visits/:id/token",
  requireCapability(CAP.GINIFLOW_TOKEN_ASSIGN),
  validate(giniflowTokenSchema),
  async (req, res) => {
    if (!isUuid(req.params.id))
      return res.status(400).json({ error: "This visit link is not valid. Refresh the list." });
    try {
      res.json(await setToken(req.params.id, req.body.token, req.doctor?.doctor_id ?? null));
    } catch (e) {
      if (e instanceof TokenError) return res.status(e.status).json({ error: e.message });
      handleError(res, e, "Gini Flow set token");
    }
  },
);

router.patch(
  "/giniflow/visits/:id/priority",
  requireCapability(CAP.GINIFLOW_MANAGE_QUEUE),
  validate(giniflowPrioritySchema),
  async (req, res) => {
    try {
      res.json(
        await setPriority(
          req.params.id,
          req.body.priority,
          req.body.reason,
          req.doctor?.doctor_id ?? null,
        ),
      );
    } catch (e) {
      queueError(res, e, "Gini Flow set priority");
    }
  },
);

// The patient stepped out. Not a status change — they resume at the same stop —
// so this only stops their clocks. Reception can do it (they see the patient
// leave and come back) as well as the coordinator on the board; the station
// desks get resume so whoever the patient walks back to can lift it.
// Starting a break is a decision about the day's queue, so it stays with the
// board and the desk. Ending one only has to be done by whoever the patient
// walks back to, which is any station — refusing there would leave a card frozen
// until someone else could be found.
const PAUSE_CAPS = [CAP.GINIFLOW_MANAGE_QUEUE, CAP.RECEPTION_OPS, CAP.GINIFLOW_STATION_RECEPTION];
const RESUME_CAPS = [
  ...PAUSE_CAPS,
  CAP.GINIFLOW_STATION_VITALS,
  CAP.GINIFLOW_STATION_MO,
  CAP.GINIFLOW_STATION_LAB,
  CAP.GINIFLOW_STATION_RX,
  CAP.GINIFLOW_STATION_PHARMACY,
];

router.post("/giniflow/visits/:id/pause", requireCapability(PAUSE_CAPS), async (req, res) => {
  try {
    res.json(
      await pauseVisit(req.params.id, {
        actorId: req.doctor?.doctor_id ?? null,
        actorRole: req.doctor?.role || "reception",
        reason: (req.body?.reason || "").trim() || null,
      }),
    );
  } catch (e) {
    queueError(res, e, "Gini Flow pause visit");
  }
});

router.post("/giniflow/visits/:id/resume", requireCapability(RESUME_CAPS), async (req, res) => {
  try {
    res.json(
      await resumeVisit(req.params.id, {
        actorId: req.doctor?.doctor_id ?? null,
        actorRole: req.doctor?.role || "reception",
      }),
    );
  } catch (e) {
    queueError(res, e, "Gini Flow resume visit");
  }
});

// Dropping a card on another column. The same transition a station screen makes,
// logged against the manager who made it.
router.post(
  "/giniflow/visits/:id/move",
  requireCapability(CAP.GINIFLOW_MANAGE_QUEUE),
  validate(giniflowMoveSchema),
  async (req, res) => {
    try {
      res.json(await moveToColumn(req.params.id, req.body.column, req.doctor?.doctor_id ?? null));
    } catch (e) {
      queueError(res, e, "Gini Flow move visit");
    }
  },
);

// Dragging a card within its column. The body carries the column's whole order,
// not one card's new index, so the result does not depend on the board the
// client happened to be looking at.
router.patch(
  "/giniflow/columns/:key/order",
  requireCapability(CAP.GINIFLOW_MANAGE_QUEUE),
  validate(giniflowReorderSchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.body.date);
      res.json(await reorderColumn(req.params.key, req.body.visitIds, date));
    } catch (e) {
      queueError(res, e, "Gini Flow reorder column");
    }
  },
);

// A destructive endpoint on the live host needs more than a role check: an admin
// misclick would otherwise write fabricated visits into production.
const requireDemoEnabled = (req, res, next) =>
  demoAllowed()
    ? next()
    : res.status(403).json({ error: "Demo endpoints are disabled. Set GINIFLOW_ALLOW_DEMO=1." });

router.post(
  "/giniflow/demo/seed",
  requireCapability(CAP.ADMIN),
  requireDemoEnabled,
  async (req, res) => {
    try {
      res.json(await seedDemoDay());
    } catch (e) {
      handleError(res, e, "Gini Flow demo seed");
    }
  },
);

router.post(
  "/giniflow/demo/clean",
  requireCapability(CAP.ADMIN),
  requireDemoEnabled,
  async (req, res) => {
    try {
      res.json(await cleanDemoDay());
    } catch (e) {
      handleError(res, e, "Gini Flow demo clean");
    }
  },
);

export default router;
