import pool from "../../config/db.js";
import { advanceStatus, budgetColour } from "./statusEngine.js";
import { pharmacyWaitsForRx } from "../../../shared/manualFloor.js";
import { getSlaConfig, budgetLookup } from "./board.js";
import { buildCard } from "./medicineCard.js";
import { doctorNamesByVisit, sectionsByDoctor, visitPrescriptions } from "./visitPrescriptions.js";
import { buildCounsellingNote } from "./counsellingNote.js";
import {
  appointmentFor,
  collectionsFor,
  markCollection,
  markCollections,
  COLLECTION_STATUSES,
} from "../medication/collection.js";
import { sendMedicineCard } from "../msg91.js";
import {
  BOARD_COLUMNS,
  STATUS_LABEL,
  chainIndex,
  compareQueue,
  columnForStatus,
  isChainStatus,
  slaKeyForStatus,
  WAIT_SINCE_SQL,
} from "../../../shared/giniflowStatus.js";
import { LAB_ONLY_DOCTOR, labOnlyHiddenPredicate } from "./labOnlyVisits.js";
import { hideLabOnlyPatients } from "./floorSettings.js";
import { CHECKED_IN_SQL, RECENT_CONSULT_SQL } from "./stepSql.js";
import { visitsOn } from "./leftAt.js";

const COLUMN_NAME = Object.fromEntries(BOARD_COLUMNS.map((c) => [c.key, c.name]));

// The visit is over: nobody is coming to the counter for these.
const FINISHED = ["dispensed", "exited", "no_show", "cancelled"];

const QUEUE_STATUSES = ["doctor_done", "rx_pending", "with_rx", "pharmacy_pending"];
const DONE_STATUSES = ["dispensed", "exited"];
const AWAITING_RX = ["doctor_done", "rx_pending", "with_rx"];
const RX_WAIT_REASON =
  "Waiting for Prescription Explain — the Rx desk marks it explained before the pharmacy dispenses";

export const rxBlock = (status) =>
  pharmacyWaitsForRx() && AWAITING_RX.includes(status) ? RX_WAIT_REASON : null;

const assertExplained = (status) => {
  const reason = rxBlock(status);
  if (reason) throw Object.assign(new Error(reason), { status: 409, awaitingRx: true });
};

const HANDOVER_READY = ["pharmacy_pending", ...FINISHED];

const handoverBlock = (status) =>
  pharmacyWaitsForRx() && status && !HANDOVER_READY.includes(status) ? RX_WAIT_REASON : null;

export const handoverBlockFor = async (db, patientId, visitDate) => {
  const { rows } = await db.query(
    `SELECT current_status FROM giniflow_visits WHERE patient_id = $1 AND visit_date = $2::date`,
    [patientId, visitDate],
  );
  return handoverBlock(rows[0]?.current_status);
};

export const assertPatientExplained = async (db, patientId, visitDate) => {
  const reason = await handoverBlockFor(db, patientId, visitDate);
  if (reason) throw Object.assign(new Error(reason), { status: 409, awaitingRx: true });
};

const minutesSince = (from, now) =>
  from ? Math.max(0, Math.round((now.getTime() - new Date(from).getTime()) / 60000)) : null;

const iso = (value) => (value ? new Date(value).toISOString() : null);

const SEARCH_MATCH_SQL = (param) => `(${param}::text IS NULL
         OR p.name ILIKE '%' || ${param} || '%'
         OR COALESCE(p.file_no, '') ILIKE '%' || ${param} || '%'
         OR COALESCE(p.phone, '') ILIKE '%' || ${param} || '%')`;

export const pharmacySearchTerm = (q) =>
  q && String(q).trim().length >= 2 ? String(q).trim() : null;

const QUEUE_SQL = (visits) => `
  SELECT v.id, v.current_status, v.visit_date::text AS visit_date, v.card_sent_at, v.category,
         v.priority, v.priority_reason, v.queue_position, v.queue_column,
         v.appointment_time::text AS appointment_time,
         p.id AS patient_id, p.name, p.file_no, p.age, p.sex, p.phone,
         ${RECENT_CONSULT_SQL("v")} AS recent_consult,
         COALESCE(doc.short_name, sd.short_name) AS doctor_name,
         fin.occurred_at  AS finalized_at,
         pend.occurred_at AS pharmacy_since,
         last_ev.occurred_at AS status_since,
         done_ev.occurred_at AS dispensed_at,
         med.names, med.gini, med.external, med.low_stock, med.out_of_stock,
         col.given, col.not_given, col.partial,
         ${SEARCH_MATCH_SQL("$5")} AS matches
    FROM ${visits} v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
    LEFT JOIN doctors sd  ON sd.id  = v.assigned_sd_id
    -- Finalized at, not checked in at: what this station waits on is the doctor
    -- finishing, and that is the only clock the counter can act on.
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_visit_events e
       WHERE e.visit_id = v.id AND e.status = 'doctor_done'
       ORDER BY occurred_at DESC LIMIT 1
    ) fin ON TRUE
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_visit_events e
       WHERE e.visit_id = v.id AND e.status = 'pharmacy_pending'
       ORDER BY occurred_at DESC LIMIT 1
    ) pend ON TRUE
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_visit_events e
       WHERE e.visit_id = v.id AND e.status = ANY('{dispensed,exited}')
       ORDER BY occurred_at LIMIT 1
    ) done_ev ON TRUE
    LEFT JOIN LATERAL (
      SELECT occurred_at FROM giniflow_visit_events e
       WHERE e.visit_id = v.id AND ${WAIT_SINCE_SQL("e", "v")}
       ORDER BY occurred_at DESC, id DESC LIMIT 1
    ) last_ev ON TRUE
    -- The medicine names the pharmacist starts pulling stock from, and how many
    -- of them the inventory knows to be low or out. A medicine with no inventory
    -- row counts as neither: absence means unknown, never "in stock" (14 §7).
    LEFT JOIN LATERAL (
      SELECT array_agg(m.name ORDER BY m.time_of_day NULLS LAST, m.name)
               FILTER (WHERE m.external_doctor IS NULL) AS names,
             count(*) FILTER (WHERE m.external_doctor IS NULL)::int AS gini,
             count(*) FILTER (WHERE m.external_doctor IS NOT NULL)::int AS external,
             count(*) FILTER (WHERE m.external_doctor IS NULL
                                AND i.stock_qty IS NOT NULL AND i.stock_qty = 0)::int
               AS out_of_stock,
             count(*) FILTER (WHERE m.external_doctor IS NULL
                                AND i.stock_qty IS NOT NULL AND i.stock_qty > 0
                                AND i.stock_qty <= COALESCE(i.reorder_level, 0))::int
               AS low_stock
        FROM medications m
        LEFT JOIN pharmacy_inventory i
               ON UPPER(i.medicine_name) = UPPER(COALESCE(m.pharmacy_match, m.name))
       WHERE m.patient_id = v.patient_id AND m.is_active = true
    ) med ON TRUE
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE mc.status = 'given')::int     AS given,
             count(*) FILTER (WHERE mc.status = 'not_given')::int AS not_given,
             count(*) FILTER (WHERE mc.status = 'partial')::int   AS partial
        FROM medicine_collections mc
       WHERE mc.patient_id = v.patient_id AND mc.collected_date = v.visit_date
    ) col ON TRUE
   WHERE v.visit_date = $1::date
     AND v.current_status = ANY($2)
     AND ${CHECKED_IN_SQL("v")}
     AND NOT COALESCE(p.is_blocked, FALSE)
     -- Samples-only patients don't show on any station screen while the
     -- floor has that toggled on (settings/flow) — see awaitingRegistration()
     -- in labStation.js for where this started. They reach 'exited' through
     -- sweepLabOnlyExits (appointmentSync.js), not through this counter, so
     -- without this they leaked into "dispensed".
     AND NOT ${labOnlyHiddenPredicate("v", "$3", "$4")}`;

export const PHARMACY_GROUPS = ["toDispense", "onFloor", "dispensed", "gone"];

export async function getPharmacyQueue(
  visitDate,
  now = new Date(),
  db = pool,
  { group = "all", q = null } = {},
) {
  const search = pharmacySearchTerm(q);
  const budgetFor = budgetLookup(await getSlaConfig(db));
  const hideLabOnly = await hideLabOnlyPatients(db);

  const [{ rows: waiting }, { rows: finished }] = await Promise.all([
    db.query(QUEUE_SQL(visitsOn(visitDate)), [
      visitDate,
      QUEUE_STATUSES,
      LAB_ONLY_DOCTOR,
      hideLabOnly,
      search,
    ]),
    db.query(QUEUE_SQL(visitsOn(visitDate)), [
      visitDate,
      DONE_STATUSES,
      LAB_ONLY_DOCTOR,
      hideLabOnly,
      search,
    ]),
  ]);

  const doctors = await doctorNamesByVisit(
    db,
    [...waiting, ...finished].map((r) => r.id),
  );

  const card = (r) => {
    const names = r.names || [];
    const low = r.low_stock ?? 0;
    const out = r.out_of_stock ?? 0;
    return {
      visitId: r.id,
      patientId: r.patient_id,
      name: r.name,
      fileNo: r.file_no,
      age: r.age,
      sex: r.sex,
      recentConsult: r.recent_consult ?? null,
      status: r.current_status,
      blockedReason: rxBlock(r.current_status),
      doctor: doctors.get(r.id) ?? r.doctor_name,
      priority: r.priority || "normal",
      priorityReason: r.priority_reason,
      appointmentTime: r.appointment_time,
      // A manual position only counts inside the queue it was set for.
      queuePosition:
        r.queue_column && r.queue_column === columnForStatus(r.current_status)
          ? r.queue_position
          : null,
      finalizedAt: iso(r.finalized_at),
      dispensedAt: iso(r.dispensed_at),
      cardSentAt: iso(r.card_sent_at),
      medicines: names,
      counts: {
        gini: r.gini ?? 0,
        external: r.external ?? 0,
        given: r.given ?? 0,
        notGiven: r.not_given ?? 0,
        partial: r.partial ?? 0,
      },
      // (16 §4.2, review CS-06).
      stock: low || out ? { low, out } : null,
      matches: r.matches === true,
      dispensedHere:
        r.current_status === "dispensed" ||
        (r.given ?? 0) + (r.not_given ?? 0) + (r.partial ?? 0) > 0,
    };
  };

  const toDispense = waiting
    .map((r) => {
      const since = r.pharmacy_since || r.finalized_at || r.status_since;
      const minutes = minutesSince(since, now);
      const budget = budgetFor(slaKeyForStatus("pharmacy_pending"), r.category);
      return {
        ...card(r),
        since: iso(since),
        waitMinutes: minutes,
        waitBudget: budget,
        waitColour: budgetColour(minutes ?? 0, budget),
        statusMinutes: minutes,
      };
    })
    .sort(compareQueue);

  const dispensed = finished
    .map((r) => ({
      ...card(r),
      since: iso(r.dispensed_at || r.status_since),
      counselled: !!r.card_sent_at,
    }))
    .sort((a, b) => (b.dispensedAt || "").localeCompare(a.dispensedAt || ""));

  const allHandover = await getPendingHandover(visitDate, db, search);
  const wanted = PHARMACY_GROUPS.includes(group) ? group : "all";
  const found = toDispense.filter((c) => c.matches);
  const foundDone = dispensed.filter((c) => c.matches);
  const handover = allHandover.filter((r) => r.matches);

  return {
    counts: {
      toDispense: toDispense.length,
      closedElsewhere: dispensed.filter((c) => !c.dispensedHere).length,
      stockWarnings: toDispense.filter((c) => c.stock).length,
      dispensed: dispensed.filter((c) => c.dispensedHere).length,
    },
    toDispense: wanted === "all" || wanted === "toDispense" ? found : [],
    dispensed: wanted === "all" || wanted === "dispensed" ? foundDone : [],
    pendingHandover: handover.filter(
      (r) =>
        wanted === "all" || (wanted === "onFloor" && !r.gone) || (wanted === "gone" && !!r.gone),
    ),
    group: wanted,
    q: search,
    groupCounts: {
      toDispense: found.length,
      onFloor: handover.filter((r) => !r.gone).length,
      dispensed: foundDone.length,
      gone: handover.filter((r) => r.gone).length,
    },
  };
}

async function getPendingHandover(visitDate, db = pool, search = null) {
  const { rows } = await db.query(
    `SELECT p.id AS patient_id, p.name, p.file_no, p.age, p.sex,
            v.current_status, bool_or(${SEARCH_MATCH_SQL("$4")}) AS matches,
            count(*)::int AS medicines,
            array_agg(m.name ORDER BY m.name) AS names,
            min(m.created_at) AS prescribed_at
       FROM medications m
       JOIN giniflow_visits v ON v.patient_id = m.patient_id AND v.visit_date = $1::date
       JOIN patients p ON p.id = m.patient_id
      WHERE (m.created_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date
        AND m.is_active
        AND m.external_doctor IS NULL
        AND NOT COALESCE(p.is_blocked, FALSE)
        -- Samples-only patients don't show on any station screen while the
        -- floor has that toggled on (settings/flow) — see
        -- awaitingRegistration() in labStation.js for where this started.
        AND NOT ${labOnlyHiddenPredicate("v", "$2", "$3")}
        AND v.current_status <> ALL($5::text[])
        AND ${CHECKED_IN_SQL("v")}
        AND NOT EXISTS (
          SELECT 1 FROM medicine_collections c
           WHERE c.medication_id = m.id AND c.collected_date = $1::date
        )
      GROUP BY p.id, p.name, p.file_no, p.age, p.sex, v.current_status
      ORDER BY min(m.created_at)`,
    [visitDate, LAB_ONLY_DOCTOR, await hideLabOnlyPatients(db), search, QUEUE_STATUSES],
  );

  return rows.map((r) => ({
    patientId: r.patient_id,
    matches: r.matches === true,
    name: r.name,
    fileNo: r.file_no,
    age: r.age,
    sex: r.sex,
    medicines: r.medicines,
    names: r.names || [],
    station: FINISHED.includes(r.current_status)
      ? STATUS_LABEL[r.current_status] || r.current_status
      : COLUMN_NAME[columnForStatus(r.current_status)] ||
        STATUS_LABEL[r.current_status] ||
        r.current_status,
    gone: FINISHED.includes(r.current_status),
    blockedReason: handoverBlock(r.current_status),
    prescribedAt: iso(r.prescribed_at),
  }));
}

// ── One patient at the counter ──────────────────────────────────────────────

async function loadVisit(visitId, db = pool) {
  const { rows } = await db.query(
    `SELECT v.id, v.patient_id, v.visit_date::text AS visit_date, v.current_status,
            v.appointment_id, v.card_sent_at,
            p.name, p.file_no, p.age, p.sex, p.phone,
            ${RECENT_CONSULT_SQL("v")} AS recent_consult,
            COALESCE(doc.short_name, sd.short_name) AS doctor_name,
            fin.occurred_at AS finalized_at,
            to_jsonb(v)->>'amended_at' AS amended_at
       FROM giniflow_visits v
       JOIN patients p ON p.id = v.patient_id
       LEFT JOIN doctors doc ON doc.id = v.assigned_doctor_id
       LEFT JOIN doctors sd  ON sd.id  = v.assigned_sd_id
       LEFT JOIN LATERAL (
         SELECT occurred_at FROM giniflow_visit_events e
          WHERE e.visit_id = v.id AND e.status = 'doctor_done'
          ORDER BY occurred_at DESC LIMIT 1
       ) fin ON TRUE
      WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) return null;
  const doctors = await doctorNamesByVisit(db, [visitId]);
  return { ...rows[0], doctor_name: doctors.get(visitId) ?? rows[0].doctor_name };
}
export async function stoppedToday(patientId, visitDate, db) {
  const { rows } = await db.query(
    `SELECT id, name, dose, previous_dose, stop_reason
       FROM medications
      WHERE patient_id = $1 AND is_active = false
        AND change_type = 'stopped' AND stopped_date = $2::date
      ORDER BY name`,
    [patientId, visitDate],
  );
  return rows.map((r) => ({
    medicationId: r.id,
    name: r.name,
    dose: r.dose,
    previousDose: r.previous_dose,
    stopReason: r.stop_reason,
    changeType: "stopped",
  }));
}

const stockWarningFor = (medicine) => {
  const stock = medicine.stock;
  if (!stock) return null;
  if (stock.out) {
    const alt = (stock.alternatives || [])[0];
    return {
      medicationId: medicine.medicationId,
      name: medicine.name,
      tone: "out",
      message: alt
        ? `out of stock. ${alt} is available as an equivalent — confirm with the patient.`
        : "out of stock. The doctor has been notified.",
    };
  }
  if (stock.low) {
    return {
      medicationId: medicine.medicationId,
      name: medicine.name,
      tone: "low",
      message: `only ${stock.qty} left. Reorder urgently.`,
    };
  }
  return null;
};

export async function getPharmacyPatient(visitId, db = pool) {
  const visit = await loadVisit(visitId, db);
  if (!visit) return null;

  const [card, collections, stopped, prescriptions] = await Promise.all([
    buildCard(visit.patient_id, db, { visitId }),
    collectionsFor(visit.patient_id, visit.visit_date, db),
    stoppedToday(visit.patient_id, visit.visit_date, db),
    visitPrescriptions({ visitId, patientId: visit.patient_id }, db),
  ]);

  const all = card.groups.flatMap((g) => g.medicines);

  const withState = (medicine) => {
    const mark = collections.get(medicine.medicationId) || null;
    return {
      ...medicine,
      collection: mark
        ? {
            status: mark.status,
            reason: mark.reason,
            qtyNote: mark.qty_note,
            markedBy: mark.marked_by,
            markedAt: iso(mark.marked_at),
          }
        : null,
      dispensable: !medicine.external,
      warning: stockWarningFor(medicine),
    };
  };

  const shown = prescriptions.length ? sectionsByDoctor(card.groups, prescriptions) : card.groups;
  const groups = shown.map((g) => ({ ...g, medicines: g.medicines.map(withState) }));
  const medicines = groups.flatMap((g) => g.medicines);
  const gini = medicines.filter((m) => m.dispensable);

  const given = gini.filter((m) => m.collection?.status === "given").length;
  const notGiven = gini.filter((m) => m.collection?.status === "not_given").length;
  const partial = gini.filter((m) => m.collection?.status === "partial").length;
  const pending = gini.length - given - notGiven - partial;

  return {
    visitId: visit.id,
    patientId: visit.patient_id,
    name: visit.name,
    fileNo: visit.file_no,
    age: visit.age,
    sex: visit.sex,
    phone: visit.phone,
    recentConsult: visit.recent_consult ?? null,
    doctor: visit.doctor_name,
    status: visit.current_status,
    blockedReason: rxBlock(visit.current_status),
    visitDate: visit.visit_date,
    finalizedAt: iso(visit.finalized_at),
    amendedAt: iso(visit.amended_at),
    cardSentAt: iso(visit.card_sent_at),
    finished: DONE_STATUSES.includes(visit.current_status),
    counselling: buildCounsellingNote([...all, ...stopped]),
    stopped,
    prescriptions: prescriptions.map(({ side, doctorName, canPrint }) => ({
      side,
      doctorName,
      canPrint,
    })),
    stockWarnings: medicines.map((m) => m.warning).filter(Boolean),
    card: { groups, counts: card.counts },
    totals: {
      gini: gini.length,
      external: medicines.length - gini.length,
      given,
      notGiven,
      partial,
      pending,
    },
    blockedByNotGiven: notGiven > 0,
  };
}

// ── Marking one medicine ────────────────────────────────────────────────────

export async function dispenseItem(
  visitId,
  medicationId,
  { status = "given", reason = null, qtyNote = null, actorId = null, actorName = null },
  db = pool,
) {
  if (!COLLECTION_STATUSES.includes(status)) {
    throw Object.assign(new Error(`Unknown dispense status: ${status}`), { status: 400 });
  }
  if (status === "not_given" && !String(reason || "").trim()) {
    throw Object.assign(
      new Error("Say why the medicine was not given — the not-collected report is built on it"),
      { status: 400 },
    );
  }

  const visit = await loadVisit(visitId, db);
  if (!visit) throw Object.assign(new Error("Visit not found"), { status: 404 });

  if (DONE_STATUSES.includes(visit.current_status)) {
    throw Object.assign(
      new Error("This visit is closed — the medicine card has already gone to the patient"),
      { status: 409 },
    );
  }
  assertExplained(visit.current_status);

  const { rows } = await db.query(
    `SELECT id, name, external_doctor FROM medications
      WHERE id = $1 AND patient_id = $2 AND is_active = true`,
    [medicationId, visit.patient_id],
  );
  if (!rows.length) {
    throw Object.assign(new Error("That medicine is not on this patient's card"), { status: 404 });
  }
  if (rows[0].external_doctor) {
    throw Object.assign(
      new Error(`${rows[0].name} was prescribed outside Gini — the pharmacy does not dispense it`),
      { status: 409 },
    );
  }

  const appointmentId =
    visit.appointment_id || (await appointmentFor(db, visit.patient_id, visit.visit_date));

  const mark = await markCollection(db, {
    medicationId,
    patientId: visit.patient_id,
    appointmentId,
    date: visit.visit_date,
    status,
    reason: reason || null,
    qtyNote,
    markedBy: actorName || null,
  });

  return {
    medicationId,
    name: rows[0].name,
    status: mark.status,
    reason: mark.reason,
    qtyNote: mark.qty_note,
    markedAt: iso(mark.marked_at),
    actorId,
  };
}

export async function dispenseAll(visitId, { actorId = null, actorName = null } = {}, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");

    const { rows: visitRows } = await client.query(
      `SELECT id, patient_id, visit_date::text AS visit_date, current_status, appointment_id
         FROM giniflow_visits WHERE id = $1 FOR UPDATE`,
      [visitId],
    );
    if (!visitRows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
    const visit = visitRows[0];

    if (DONE_STATUSES.includes(visit.current_status)) {
      throw Object.assign(new Error("This patient has already been dispensed"), { status: 409 });
    }
    assertExplained(visit.current_status);
    if (!QUEUE_STATUSES.includes(visit.current_status)) {
      throw Object.assign(
        new Error("The consultation is not finalized yet — nothing to dispense"),
        { status: 409 },
      );
    }

    const { rows: meds } = await client.query(
      `SELECT m.id, m.name, mc.status
         FROM medications m
         LEFT JOIN medicine_collections mc
           ON mc.medication_id = m.id AND mc.collected_date = $2::date
        WHERE m.patient_id = $1 AND m.is_active = true AND m.external_doctor IS NULL`,
      [visit.patient_id, visit.visit_date],
    );

    const appointmentId =
      visit.appointment_id || (await appointmentFor(client, visit.patient_id, visit.visit_date));

    const pending = meds.filter((m) => !m.status);
    for (const med of pending) {
      await markCollection(client, {
        medicationId: med.id,
        patientId: visit.patient_id,
        appointmentId,
        date: visit.visit_date,
        status: "given",
        markedBy: actorName || null,
      });
    }

    if (["doctor_done", "rx_pending", "with_rx"].includes(visit.current_status)) {
      await advanceStatus(client, {
        visitId,
        toStatus: "pharmacy_pending",
        actorRole: "pharmacy",
        actorId,
        meta: { source: "pharmacy_dispense_all" },
      });
    }
    await advanceStatus(client, {
      visitId,
      toStatus: "dispensed",
      actorRole: "pharmacy",
      actorId,
      meta: { source: "pharmacy_dispense_all", medicines: meds.length, marked: pending.length },
    });
    await advanceStatus(client, {
      visitId,
      toStatus: "exited",
      actorRole: "pharmacy",
      actorId,
      meta: { source: "pharmacy_dispense_all" },
    });

    await client.query("COMMIT");

    const notGiven = meds.filter((m) => m.status === "not_given");
    return {
      dispensed: true,
      medicines: meds.length,
      marked: pending.length,
      notGiven: notGiven.map((m) => m.name),
      // The counter handed over what it could; the record says so.
      partial: notGiven.length > 0,
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function endVisit(
  visitId,
  {
    actorId = null,
    actorRole = "pharmacy",
    explained = false,
    onlyBefore = null,
    meta = null,
  } = {},
  db = pool,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT v.current_status, p.name
         FROM giniflow_visits v JOIN patients p ON p.id = v.patient_id
        WHERE v.id = $1 FOR UPDATE OF v`,
      [visitId],
    );
    if (!rows.length) throw Object.assign(new Error("No such visit"), { status: 404 });
    const { current_status: from, name } = rows[0];

    if (FINISHED.includes(from)) {
      // Two people closing the same patient is one statement, not an error.
      await client.query("COMMIT");
      return { visitId, currentStatus: from, unchanged: true };
    }

    if (onlyBefore && !(isChainStatus(from) && chainIndex(from) < chainIndex(onlyBefore))) {
      await client.query("COMMIT");
      return { visitId, currentStatus: from, unchanged: true, tooLate: true };
    }

    const explainedNow = explained && !!rxBlock(from);
    if (explainedNow) {
      await advanceStatus(client, {
        visitId,
        toStatus: "pharmacy_pending",
        actorRole,
        actorId,
        allowSkip: true,
        meta: { source: "rx_station", explained: true, onExit: true },
      });
    }
    if (!explainedNow && rxBlock(from)) {
      throw Object.assign(new Error(RX_WAIT_REASON), { status: 409, awaitingRx: true });
    }

    await advanceStatus(client, {
      visitId,
      toStatus: "exited",
      actorRole,
      actorId,
      allowSkip: true,
      meta: {
        source: "counter_end_visit",
        from,
        ...(explainedNow ? { explained: true } : {}),
        ...meta,
      },
    });

    await client.query("COMMIT");
    return { visitId, name, currentStatus: "exited", from, unchanged: false };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function sendCardToPatient(visitId, { force = false } = {}, db = pool) {
  const visit = await loadVisit(visitId, db);
  if (!visit) throw Object.assign(new Error("Visit not found"), { status: 404 });
  if (visit.card_sent_at && !force) {
    return { sent: false, alreadySent: true, sentAt: iso(visit.card_sent_at) };
  }
  if (!visit.phone) {
    throw Object.assign(new Error("This patient has no phone number on file"), { status: 409 });
  }

  const [card, stopped] = await Promise.all([
    buildCard(visit.patient_id, db),
    stoppedToday(visit.patient_id, visit.visit_date, db),
  ]);
  const medicines = card.groups.flatMap((g) => g.medicines);
  const note = buildCounsellingNote([...medicines, ...stopped]);

  const result = await sendMedicineCard(visit.phone, {
    patient_name: visit.name,
    medicine_count: String(card.counts.gini),
    changes: note.english,
    doctor_name: visit.doctor_name || "Gini Health",
  });

  if (result?.dev) {
    return {
      sent: false,
      dev: true,
      phone: visit.phone,
      reason: "The WhatsApp medicine-card template is not live yet — the card was logged, not sent",
    };
  }

  await db.query(`UPDATE giniflow_visits SET card_sent_at = NOW() WHERE id = $1`, [visitId]);
  return { sent: true, phone: visit.phone };
}

const HANDOVER_MEDS_SQL = `
  SELECT m.id, m.name, m.dose, m.frequency, m.timing, m.route, m.form,
         m.time_of_day::text AS time_of_day, m.times_of_day,
         m.instructions, m.for_diagnosis, m.prescriber, m.created_at,
         c.status, c.reason, c.qty_note, c.marked_by, c.marked_at
    FROM medications m
    LEFT JOIN medicine_collections c
      ON c.medication_id = m.id AND c.collected_date = $2::date
   WHERE m.patient_id = $1
     AND (m.created_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date
     AND m.is_active
     AND m.external_doctor IS NULL
   ORDER BY m.name`;

export async function getHandoverPatient(patientId, visitDate, db = pool) {
  const { rows: who } = await db.query(
    `SELECT p.id, p.name, p.file_no, p.age, p.sex, v.id AS visit_id, v.current_status
       FROM patients p
       LEFT JOIN giniflow_visits v ON v.patient_id = p.id AND v.visit_date = $2::date
      WHERE p.id = $1`,
    [patientId, visitDate],
  );
  if (!who.length) throw Object.assign(new Error("Patient not found"), { status: 404 });

  const { rows: meds } = await db.query(HANDOVER_MEDS_SQL, [patientId, visitDate]);
  const items = meds.map((m) => ({
    medicationId: m.id,
    name: m.name,
    dose: m.dose,
    frequency: m.frequency,
    timing: m.timing,
    time_of_day: m.time_of_day,
    times_of_day: m.times_of_day,
    route: m.route,
    form: m.form,
    instructions: m.instructions,
    forDiagnosis: m.for_diagnosis,
    prescriber: m.prescriber,
    status: m.status || null,
    reason: m.reason || null,
    qtyNote: m.qty_note || null,
    markedBy: m.marked_by || null,
    markedAt: iso(m.marked_at),
  }));

  const status = who[0].current_status;
  return {
    patientId: who[0].id,
    name: who[0].name,
    fileNo: who[0].file_no,
    age: who[0].age,
    sex: who[0].sex,
    visitId: who[0].visit_id || null,
    station: FINISHED.includes(status)
      ? STATUS_LABEL[status] || status
      : COLUMN_NAME[columnForStatus(status)] ||
        STATUS_LABEL[status] ||
        status ||
        "Not on the floor",
    gone: FINISHED.includes(status),
    blockedReason: handoverBlock(status),
    items,
    pending: items.filter((i) => !i.status).length,
    given: items.filter((i) => i.status === "given").length,
    notGiven: items.filter((i) => i.status === "not_given").length,
  };
}

export async function markHandoverItem(
  patientId,
  medicationId,
  { status = "given", reason = null, qtyNote = null, actorName = null, date },
  db = pool,
) {
  if (!COLLECTION_STATUSES.includes(status)) {
    throw Object.assign(new Error(`Unknown dispense status: ${status}`), { status: 400 });
  }
  if (status === "not_given" && !String(reason || "").trim()) {
    throw Object.assign(
      new Error("Say why the medicine was not given — the not-collected report is built on it"),
      { status: 400 },
    );
  }
  await assertPatientExplained(db, patientId, date);
  const { rows } = await db.query(
    `SELECT m.id, m.name FROM medications m
      WHERE m.id = $1 AND m.patient_id = $2 AND m.is_active AND m.external_doctor IS NULL`,
    [medicationId, patientId],
  );
  if (!rows.length) {
    throw Object.assign(new Error("That medicine is not on this patient's list"), { status: 404 });
  }

  const mark = await markCollection(db, {
    medicationId,
    patientId,
    appointmentId: await appointmentFor(db, patientId, date),
    date,
    status,
    reason: reason || null,
    qtyNote,
    markedBy: actorName || null,
  });
  return {
    medicationId,
    name: rows[0].name,
    status: mark.status,
    reason: mark.reason,
    markedAt: iso(mark.marked_at),
  };
}

export async function markHandoverAll(patientId, { actorName = null, date }, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await assertPatientExplained(client, patientId, date);
    const { rows: meds } = await client.query(HANDOVER_MEDS_SQL, [patientId, date]);
    const pending = meds.filter((m) => !m.status);
    if (!pending.length) {
      await client.query("COMMIT");
      return { patientId, marked: 0, alreadyDone: true };
    }
    await markCollections(client, {
      patientId,
      appointmentId: await appointmentFor(client, patientId, date),
      date,
      items: pending.map((m) => ({ medicationId: m.id, status: "given" })),
      markedBy: actorName || null,
    });
    await client.query("COMMIT");
    return { patientId, marked: pending.length, alreadyDone: false };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
