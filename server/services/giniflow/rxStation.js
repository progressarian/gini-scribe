import { patientAgeSql } from "../patientAgeSql.js";
import { PLAN_CHANGED_SINCE_RX_SQL } from "./rxFreshness.js";
import pool from "../../config/db.js";
import { ONLINE_CONSULT_SQL, onlineConsultView } from "./visitDates.js";
import { RX_NOTES_WAIT_COLUMNS, RX_NOTES_WAIT_JOIN, notesWaitOf } from "../healthray/notesRead.js";
import { advanceStatus, budgetColour, returnToQueue } from "./statusEngine.js";
import { getSlaConfig, budgetLookup, getTestsPlacements } from "./board.js";
import { buildCard } from "./medicineCard.js";
import {
  doctorNamesByVisit,
  latestAmendment,
  prescriptionStatesByVisit,
  visitPrescriptions,
} from "./visitPrescriptions.js";
import { consultKey } from "./consultScope.js";
import { buildCounsellingNote } from "./counsellingNote.js";
import { stoppedToday } from "./pharmacyStation.js";
import { STATUS_LABEL, WAIT_SINCE_SQL, slaKeyForStatus } from "../../../shared/giniflowStatus.js";
import { LAB_ONLY_DOCTOR, labOnlyPredicate } from "./labOnlyVisits.js";
import { getMachines } from "./machineCatalog.js";
import { machineForTest } from "../../../shared/machineStages.js";
import {
  EXPLAINED_SQL,
  ONLINE_VISIT_SQL,
  getRxFollowups,
  AMENDED_AT_SQL,
  AMENDED_AFTER_EXPLAINED_SQL,
} from "./rxFollowups.js";
import { holdsForVisits } from "./coordinatorHold.js";
import { NEEDS_ADMISSION_SQL } from "./visitNextVisit.js";
import { TESTS_HOLD_SQL, TESTS_OPTIONAL_SQL, chiefWaitClock } from "./testsHold.js";
import { CHECKED_IN_SQL, RECENT_CONSULT_SQL } from "./stepSql.js";
import { visitsOn } from "./leftAt.js";

const QUEUE_STATUSES = ["doctor_done", "rx_pending", "with_rx"];
const DONE_STATUSES = ["pharmacy_pending", "dispensed", "exited"];

const QUEUE_SQL = (visits) => `
  SELECT v.id AS visit_id, v.patient_id, v.current_status, v.category, v.visit_date::text AS visit_date,
         p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex,
         ${RECENT_CONSULT_SQL("v")} AS recent_consult,
         doc.short_name AS doctor_name,
         last_ev.occurred_at AS status_since,
         hold.tests_pending,
         hold.tests_ready_at,
         ${TESTS_OPTIONAL_SQL("v")} AS tests_optional,
         cons.id AS consultation_id,
         rx.source AS rx_source,
         (rx.id IS NOT NULL AND (rx.source <> 'visit'
               OR ((rxchg.last_change IS NULL OR rxchg.last_change <= rx.created_at)
                   AND ${PLAN_CHANGED_SINCE_RX_SQL("v", "rx")} IS NOT TRUE)))
           AS has_printable_rx,
         ${RX_NOTES_WAIT_COLUMNS("rx.source")},
         (rx.id IS NOT NULL AND rx.source = 'visit'
           AND (rxchg.last_change > rx.created_at
                OR ${PLAN_CHANGED_SINCE_RX_SQL("v", "rx")})) AS rx_stale,
         meds.n AS medicine_count,
         ${EXPLAINED_SQL("v")} AS explained,
         ${AMENDED_AT_SQL("v")} AS amended_at,
         ${AMENDED_AFTER_EXPLAINED_SQL("v")} AS amended_after_explained,
         ${ONLINE_VISIT_SQL("v")} AS online
    FROM ${visits} v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_visit_events e
       WHERE e.visit_id = v.id AND ${WAIT_SINCE_SQL("e", "v")}
       ORDER BY occurred_at DESC, id DESC LIMIT 1
    ) last_ev ON TRUE
    LEFT JOIN LATERAL (${TESTS_HOLD_SQL("v", "p")}) hold ON TRUE
    LEFT JOIN LATERAL (
      SELECT id FROM consultations c
       WHERE c.patient_id = v.patient_id AND c.visit_date = v.visit_date
       ORDER BY id DESC LIMIT 1
    ) cons ON TRUE
    LEFT JOIN LATERAL (
      SELECT d.id, d.created_at, d.source, d.extracted_data FROM documents d
       WHERE d.patient_id = v.patient_id
         AND d.doc_type = 'prescription'
         AND (d.file_url IS NOT NULL OR d.storage_path IS NOT NULL)
         AND d.consultation_id IS NOT DISTINCT FROM cons.id
       ORDER BY d.id DESC LIMIT 1
    ) rx ON TRUE
    LEFT JOIN LATERAL (
      SELECT max(m2.updated_at) AS last_change FROM medications m2
       WHERE m2.consultation_id = cons.id
    ) rxchg ON TRUE
    ${RX_NOTES_WAIT_JOIN("v")}
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS n FROM medications m
       WHERE m.patient_id = v.patient_id AND m.is_active
    ) meds ON TRUE
   WHERE v.visit_date = $1::date
     AND v.current_status = ANY($2)
     AND ${CHECKED_IN_SQL("v")}
     AND NOT COALESCE(p.is_blocked, FALSE)
     AND NOT ${labOnlyPredicate("v", "$3")}
     AND (
       $4::text IS NULL
       OR p.name ILIKE '%' || $4 || '%'
       OR p.file_no ILIKE '%' || $4 || '%'
       OR doc.short_name ILIKE '%' || $4 || '%'
       OR EXISTS (
         SELECT 1 FROM medications ms
          WHERE ms.patient_id = v.patient_id
            AND ms.is_active
            AND ms.name ILIKE '%' || $4 || '%'
       )
     )
   ORDER BY last_ev.occurred_at NULLS LAST`;

const minutesSince = (from, now) =>
  from ? Math.max(0, Math.round((now - new Date(from)) / 60000)) : null;

const toRow = (row, budgetFor, now) => {
  const r = { ...row, since: chiefWaitClock(row).since };
  const budget = budgetFor(slaKeyForStatus(r.current_status), r.category);
  const minutes = minutesSince(r.since, now);
  return {
    visitId: r.visit_id,
    patientId: r.patient_id,
    name: r.name || "Patient not matched yet",
    fileNo: r.file_no,
    age: r.age,
    sex: r.sex,
    category: r.category,
    recentConsult: r.recent_consult ?? null,
    status: r.current_status,
    statusLabel: STATUS_LABEL[r.current_status] || r.current_status,
    doctorName: r.doctor_name,
    consultationId: r.consultation_id,
    medicineCount: r.medicine_count ?? 0,
    canPrint: !!r.has_printable_rx || !!notesWaitOf(r, now)?.healthrayRxId || !r.consultation_id,
    rxDraft: !r.consultation_id && !notesWaitOf(r, now)?.healthrayRxId,
    rxStale: !!r.rx_stale,
    rxFromHealthray: r.rx_source === "healthray" || !!notesWaitOf(r, now)?.healthrayRxId,
    notesWait: notesWaitOf(r, now),
    explained: !!r.explained,
    amendedAt: r.amended_at ? new Date(r.amended_at).toISOString() : null,
    amendedAfterExplained: !!r.amended_after_explained,
    online: !!r.online,
    testsPending: r.tests_optional ? (r.tests_pending ?? 0) : 0,
    since: r.since ? new Date(r.since).toISOString() : null,
    minutes,
    budget,
    colour: budgetColour(minutes ?? 0, budget),
  };
};

const withPrescriptions = (row, states, names) => {
  const prescriptions = states.get(row.visitId);
  if (!prescriptions) return { ...row, prescriptions: [] };
  return {
    ...row,
    doctorName: names.get(row.visitId) ?? row.doctorName,
    prescriptions,
    canPrint: prescriptions.some((p) => p.canPrint),
    rxDraft: prescriptions.every((p) => p.rxDraft),
    rxStale: prescriptions.some((p) => p.rxStale),
    rxFromHealthray: false,
    notesWait: null,
    amendedAt: latestAmendment(prescriptions) ?? row.amendedAt,
  };
};

export async function attachPrescriptions(rows, db = pool) {
  const ids = rows.map((r) => r.visitId);
  const [states, names] = await Promise.all([
    prescriptionStatesByVisit(db, ids),
    doctorNamesByVisit(db, ids),
  ]);
  return rows.map((row) => withPrescriptions(row, states, names));
}

export async function getRxQueue(visitDate, q = null, now = new Date(), db = pool) {
  const search = q && String(q).trim().length >= 2 ? String(q).trim() : null;

  const [sla, { rows: queued }, { rows: done }, echoHandovers] = await Promise.all([
    getSlaConfig(db),
    db.query(QUEUE_SQL(visitsOn(visitDate)), [visitDate, QUEUE_STATUSES, LAB_ONLY_DOCTOR, search]),
    db.query(QUEUE_SQL(visitsOn(visitDate)), [visitDate, DONE_STATUSES, LAB_ONLY_DOCTOR, search]),
    getEchoHandovers(visitDate, search, db),
  ]);
  const budgetFor = budgetLookup(sla);
  const testsFirst = await getTestsPlacements(
    queued.filter((r) => r.current_status !== "with_rx").map((r) => r.visit_id),
    now,
    db,
  );
  const open = queued.filter((r) => !testsFirst.get(r.visit_id));

  const holds = await holdsForVisits(
    db,
    open.map((r) => r.visit_id),
    now,
  );
  const rows = await attachPrescriptions(
    open.map((r) => ({
      ...toRow(r, budgetFor, now),
      coordinator: holds.get(r.visit_id) ?? null,
    })),
    db,
  );
  return {
    echoHandovers,
    atDesk: rows.filter((r) => r.status === "with_rx"),
    waiting: rows
      .filter((r) => r.status !== "with_rx")
      .sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0)),
    explained: await attachPrescriptions(
      done.map((r) => toRow(r, budgetFor, now)),
      db,
    ),
  };
}

export async function getRxPatient(visitId, db = pool) {
  const key = await consultKey(db, visitId);
  const { rows } = await db.query(
    `SELECT v.id AS visit_id, v.patient_id, v.current_status, v.visit_date::text AS visit_date,
            p.name, p.file_no, ${patientAgeSql("p")} AS age, p.sex, p.phone,
            ${RECENT_CONSULT_SQL("v")} AS recent_consult,
            doc.short_name AS doctor_name,
            cons.id AS consultation_id,
            rx.id AS document_id,
            rx.source AS rx_source,
            (rx.id IS NOT NULL AND rx.source = 'visit'
           AND (rxchg.last_change > rx.created_at
                OR ${PLAN_CHANGED_SINCE_RX_SQL("v", "rx")})) AS rx_stale,
            ${RX_NOTES_WAIT_COLUMNS("rx.source")},
            ${labOnlyPredicate("v", "$2")} AS lab_only,
            ${EXPLAINED_SQL("v")} AS explained,
            ${AMENDED_AT_SQL("v")} AS amended_at,
            ${AMENDED_AFTER_EXPLAINED_SQL("v")} AS amended_after_explained,
            ${ONLINE_VISIT_SQL("v")} AS online,
            ${NEEDS_ADMISSION_SQL("v")} AS needs_admission,
            cpd.next_visit_date::text AS next_visit_date, cpd.next_visit_interval,
            cpd.lab_at_gini, cpd.lab_test_date::text AS lab_test_date,
            ${ONLINE_CONSULT_SQL("cpd")}
       FROM giniflow_visits v
       JOIN patients p ON p.id = v.patient_id
       LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
       LEFT JOIN giniflow_care_plans cpd ON cpd.visit_id = v.id${key.only("cpd")}
       LEFT JOIN LATERAL (
         SELECT id FROM consultations c
          WHERE c.patient_id = v.patient_id AND c.visit_date = v.visit_date
          ORDER BY id DESC LIMIT 1
       ) cons ON TRUE
       LEFT JOIN LATERAL (
         SELECT d.id, d.created_at, d.source, d.extracted_data FROM documents d
          WHERE d.patient_id = v.patient_id
            AND d.doc_type = 'prescription'
            AND (d.file_url IS NOT NULL OR d.storage_path IS NOT NULL)
            AND d.consultation_id IS NOT DISTINCT FROM cons.id
          ORDER BY d.id DESC LIMIT 1
       ) rx ON TRUE
       LEFT JOIN LATERAL (
         SELECT max(m2.updated_at) AS last_change FROM medications m2
          WHERE m2.consultation_id = cons.id
       ) rxchg ON TRUE
       ${RX_NOTES_WAIT_JOIN("v")}
      WHERE v.id = $1`,
    [visitId, LAB_ONLY_DOCTOR],
  );
  if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
  const v = rows[0];

  if (v.lab_only) {
    throw Object.assign(new Error("This patient came for samples only — no prescription"), {
      status: 409,
      reason: "lab_only",
    });
  }

  const card = await buildCard(v.patient_id, db, { visitId: v.visit_id });
  const active = card.groups.flatMap((g) => g.medicines);
  const prescriptions = await visitPrescriptions(
    { visitId: v.visit_id, patientId: v.patient_id },
    db,
  );
  const [stopped, followups, holds] = await Promise.all([
    prescriptions.length ? [] : stoppedToday(v.patient_id, v.visit_date, db),
    getRxFollowups(v.visit_id, db),
    holdsForVisits(db, [v.visit_id]),
  ]);

  const patient = {
    visitId: v.visit_id,
    patientId: v.patient_id,
    name: v.name,
    fileNo: v.file_no,
    age: v.age,
    sex: v.sex,
    recentConsult: v.recent_consult ?? null,
    status: v.current_status,
    statusLabel: STATUS_LABEL[v.current_status] || v.current_status,
    doctorName: v.doctor_name,
    consultationId: v.consultation_id,
    canPrint:
      (!!v.document_id && !v.rx_stale) || !!notesWaitOf(v)?.healthrayRxId || !v.consultation_id,
    rxDraft: !v.consultation_id && !notesWaitOf(v)?.healthrayRxId,
    rxStale: !!v.rx_stale,
    rxFromHealthray: v.rx_source === "healthray" || !!notesWaitOf(v)?.healthrayRxId,
    notesWait: notesWaitOf(v),
    visitDate: v.visit_date,
    phone: v.phone,
    explained: !!v.explained,
    amendedAt: v.amended_at ? new Date(v.amended_at).toISOString() : null,
    amendedAfterExplained: !!v.amended_after_explained,
    online: !!v.online,
    needsAdmission: !!v.needs_admission,
    visitDates: {
      nextVisitDate: v.next_visit_date || "",
      nextVisitInterval: v.next_visit_interval || "",
      labAtGini: v.lab_at_gini ?? null,
      labTestDate: v.lab_test_date || "",
      onlineConsult: onlineConsultView(v),
    },
    followups,
    coordinator: holds.get(v.visit_id) ?? null,
    card,
    stopped,
    counselling: buildCounsellingNote([...active, ...stopped]),
  };
  if (!prescriptions.length) return { ...patient, prescriptions };
  const [row] = await attachPrescriptions([patient], db);
  return { ...row, prescriptions, counselling: null };
}

export async function startRxExplain(visitId, actorId = null, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await advanceStatus(client, {
      visitId,
      toStatus: "with_rx",
      actorRole: "nurse",
      actorId,
      allowSkip: true,
      meta: { source: "rx_station" },
    });
    await client.query("COMMIT");
    return { ok: true, status: "with_rx" };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function returnRxToQueue(visitId, actorId = null, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT current_status FROM giniflow_visits WHERE id = $1 FOR UPDATE`,
      [visitId],
    );
    if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
    if (rows[0].current_status !== "with_rx") {
      throw Object.assign(new Error("This patient is not at the desk"), { status: 409 });
    }
    await returnToQueue(client, {
      visitId,
      toStatus: "rx_pending",
      actorRole: "nurse",
      actorId,
      meta: { source: "rx_station", reason: "opened_in_error" },
    });
    await client.query("COMMIT");
    return { ok: true, status: "rx_pending" };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function markRxExplained(visitId, actorId = null, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await advanceStatus(client, {
      visitId,
      toStatus: "pharmacy_pending",
      actorRole: "nurse",
      actorId,
      allowSkip: true,
      meta: { source: "rx_station", explained: true },
    });
    await client.query("COMMIT");
    return { ok: true, status: "pharmacy_pending" };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

const ECHO_HANDOVER_SQL = `
  SELECT v.id, v.current_status, p.name, p.file_no,
         COALESCE(doc.short_name, doc.name) AS doctor_name,
         COALESCE(json_agg(json_build_object('test', t.test_name, 'status', o.sample_status))
                    FILTER (WHERE o.id IS NOT NULL), '[]') AS tests
    FROM giniflow_visits v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
    LEFT JOIN giniflow_lab_orders o
           ON o.visit_id = v.id AND o.kind = 'machine' AND o.urgency = 'today'
          AND o.sample_status <> 'cancelled'
    LEFT JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
   WHERE v.visit_date = $1::date
     AND v.echo_referral
     AND v.echo_handed_over_at IS NULL
     AND v.current_status NOT IN ('cancelled', 'no_show', 'dispensed', 'exited')
     AND ${CHECKED_IN_SQL("v")}
     AND ($2::text IS NULL OR p.name ILIKE '%' || $2 || '%' OR p.file_no ILIKE '%' || $2 || '%')
   GROUP BY v.id, p.name, p.file_no, doc.short_name, doc.name
   ORDER BY p.name`;

const echoTestsOf = (tests, machines) =>
  (tests || []).filter((t) => machineForTest(machines, t.test)?.station === "echo");

export async function getEchoHandovers(visitDate, search = null, db = pool) {
  const [{ rows }, machines] = await Promise.all([
    db.query(ECHO_HANDOVER_SQL, [visitDate, search]),
    getMachines(db),
  ]);
  return rows.map((row) => {
    const echo = echoTestsOf(row.tests, machines);
    return {
      visitId: row.id,
      name: row.name,
      fileNo: row.file_no,
      doctorName: row.doctor_name,
      echoTests: echo.map((t) => t.test),
      reportReady: echo.length > 0 && echo.every((t) => t.status === "reported"),
    };
  });
}

export async function handOverEchoReport(visitId, actorId = null, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT v.echo_referral, v.echo_handed_over_at, v.visit_date::text AS visit_date
         FROM giniflow_visits v WHERE v.id = $1 FOR NO KEY UPDATE`,
      [visitId],
    );
    if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
    if (!rows[0].echo_referral) {
      throw Object.assign(new Error("This patient is not an echo referral"), { status: 409 });
    }
    if (rows[0].echo_handed_over_at) {
      throw Object.assign(new Error("The echo report was already handed over"), { status: 409 });
    }
    const [mine] = (await getEchoHandovers(rows[0].visit_date, null, client)).filter(
      (entry) => entry.visitId === visitId,
    );
    if (!mine?.reportReady) {
      throw Object.assign(
        new Error("The echo report is not uploaded yet — hand it over once it is"),
        { status: 409 },
      );
    }
    await client.query(
      `UPDATE giniflow_visits
          SET echo_handed_over_at = NOW(), echo_handed_over_by = $2, updated_at = NOW()
        WHERE id = $1`,
      [visitId, actorId],
    );
    await client.query("COMMIT");
    return { visitId, handedOver: true };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
