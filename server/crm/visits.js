import { withCrmContext } from "./db.js";
import { VISIT_DUE_CTE } from "./visitDue.js";
import {
  VISIT_TYPE_VALUES,
  VISIT_OUTCOME_VALUES,
  VISIT_FORM_STATUS_VALUES,
  VISIT_SLOT_VALUES,
  visitSlotAt,
  DOCTOR_PRIORITY_VALUES,
} from "../../shared/crmVocab.js";
import {
  IST_DAY_START,
  IST_TODAY,
  IST_MONTH_START,
  ddmmyyyy,
  istDate,
  istDayOf,
  monthStartOf,
  periodCounts,
  uploadWindow,
} from "./istPeriods.js";
import { DoctorError, isLead } from "./doctors.js";
import { doctorRemovalState } from "./removals.js";
import { syncVisitTasks, visitNextDateChanged, visitsUndone } from "./tasks.js";
import { daysOffSql, offIndex, perWorkingDay, workingDays } from "./daysOff.js";

// Visit logging (brief §5) and the rep home screen (§13).
//
// The one constraint that shapes everything here: a rep logs a visit standing
// in a corridor, on a phone, often with no signal. So the visit id is minted on
// the CLIENT, and this module is written to be called twice with the same id
// and do the work once. That is what makes the offline queue safe to retry —
// there is no dedupe pass, no "did this already send?" bookkeeping, just a
// primary key doing its job.

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

export const lockRepVisits = (sql, executiveId) =>
  sql("SELECT pg_advisory_xact_lock(hashtext('crm.visits:' || $1::text))", [executiveId]);

export const SAME_DAY_VISIT = `
  SELECT id, occurred_at, synced_at FROM crm.visits
   WHERE deleted_at IS NULL AND executive_id = $1 AND doctor_id = $2
     AND ${istDayOf("occurred_at")} = $3::date
   LIMIT 1`;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_GPS_ACCURACY_M = 10_000;

function usableGps(gps) {
  const latitude = Number(gps?.latitude);
  const longitude = Number(gps?.longitude);
  const accuracy = Number(gps?.accuracy);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    return null;
  }
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > MAX_GPS_ACCURACY_M) return null;
  const captured = new Date(gps.captured_at);
  return {
    latitude: Math.round(latitude * 1e6) / 1e6,
    longitude: Math.round(longitude * 1e6) / 1e6,
    accuracy: Math.round(accuracy * 100) / 100,
    captured_at: Number.isNaN(captured.getTime()) ? null : captured.toISOString(),
  };
}

function visitBase(clientCreatedAt) {
  const now = new Date();
  const at = clientCreatedAt ? new Date(clientCreatedAt) : now;
  return Number.isNaN(at.getTime()) || at > now ? now : at;
}

function checkVisitDay(day, base = new Date()) {
  const window = uploadWindow(base);
  if (!DAY.test(String(day)) || Number.isNaN(new Date(`${day}T00:00:00Z`).getTime())) {
    throw new DoctorError("Choose the visit date from the calendar.");
  }
  if (day > window.to) throw new DoctorError("The visit date cannot be in the future.");
  if (day < window.from) {
    throw new DoctorError(
      `Choose a date from ${ddmmyyyy(window.from)} to today (this week and this month).`,
    );
  }
  return day;
}

/**
 * Create a visit, or return the one already stored under this id.
 *
 * ON CONFLICT DO NOTHING plus a follow-up SELECT, rather than an upsert: a
 * replayed visit must not overwrite what the rep may have since corrected on
 * another device. First write wins, every later attempt is a no-op that still
 * reports success so the queue can drain.
 */
export async function logVisit(crmUser, visit) {
  const {
    id,
    doctor_id,
    visit_type = "in_person",
    purpose,
    occurred_at,
    discussion_notes,
    // The four fields a manager actually reads a visit for (brief §5). They
    // were in the table and on the Doctor 360 but never in the write path, so
    // they came back null however carefully a rep filled them in.
    doctor_requirements,
    objections,
    opportunities_identified,
    commitments,
    outcome,
    follow_up_required = false,
    next_visit_date,
    gps,
    client_created_at,
    status,
    visit_date,
    visit_slot,
  } = visit;

  if (!id) throw new Error("A visit needs a client-generated id");
  if (!doctor_id) throw new Error("A visit needs a doctor");
  if (!VISIT_TYPE_VALUES.includes(visit_type)) throw new Error(`Unknown visit type: ${visit_type}`);
  if (outcome && !VISIT_OUTCOME_VALUES.includes(outcome)) {
    throw new Error(`Unknown outcome: ${outcome}`);
  }
  if (status && !VISIT_FORM_STATUS_VALUES.includes(status)) {
    throw new DoctorError("Choose Completed or Doctor unavailable.");
  }
  if (visit_slot && !VISIT_SLOT_VALUES.includes(visit_slot)) {
    throw new DoctorError("Choose Morning or Evening.");
  }
  const finalOutcome = status === "doctor_unavailable" ? "doctor_unavailable" : outcome;
  const loggedOn = visitBase(client_created_at);
  const pickedDay = visit_date ? checkVisitDay(visit_date, loggedOn) : null;
  const backDated = pickedDay && pickedDay !== istDate(loggedOn);
  const occurredAt = backDated ? null : (occurred_at ?? null);
  const slot = visit_slot || (backDated ? null : visitSlotAt(occurredAt ?? Date.now()));
  const fix = usableGps(gps);
  const followUp = Boolean(follow_up_required);
  const nextDate = followUp ? next_visit_date || null : null;
  if (nextDate) {
    const visitDay = pickedDay || istDate(loggedOn);
    if (!DAY.test(String(nextDate))) {
      throw new DoctorError("Choose the next visit date from the calendar.");
    }
    if (nextDate <= visitDay) {
      throw new DoctorError("The next visit date must be after the visit date.");
    }
  }

  return withCrmContext(crmUser, async (sql) => {
    const { rows: replay } = await sql(
      "SELECT id, occurred_at, synced_at FROM crm.visits WHERE id = $1",
      [id],
    );
    if (replay[0]) return { ...replay[0], duplicate: true };

    await lockRepVisits(sql, crmUser.id);
    const { rows: day } = await sql(
      `SELECT CASE WHEN $2::date IS NOT NULL THEN $2::date
                   ELSE ${istDayOf("COALESCE($1::timestamptz, now())")} END AS d`,
      [occurredAt, backDated ? pickedDay : null],
    );
    const { rows: sameDay } = await sql(SAME_DAY_VISIT, [crmUser.id, doctor_id, day[0].d]);
    if (sameDay[0]) return { ...sameDay[0], duplicate: true, reason: "already_logged_today" };

    const { rows: hos } = await sql("SELECT id FROM crm.hospitals WHERE code = 'GACH'");
    const { rows: inserted } = await sql(
      `INSERT INTO crm.visits
         (id, hospital_id, doctor_id, executive_id, visit_type, purpose, occurred_at,
          discussion_notes, doctor_requirements, objections, opportunities_identified,
          commitments, outcome, follow_up_required, next_visit_date,
          gps_latitude, gps_longitude, gps_accuracy_m, gps_captured_at,
          client_created_at, created_by, visit_slot)
       VALUES ($1,$2,$3,$4,$5,$6,
               COALESCE($7, LEAST(($21::date + time '12:00') AT TIME ZONE 'Asia/Kolkata', now()), now()),
               $8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$4,
               $22)
       ON CONFLICT (id) DO NOTHING
       RETURNING id, occurred_at, synced_at`,
      [
        id,
        hos[0]?.id,
        doctor_id,
        crmUser.id,
        visit_type,
        purpose ?? null,
        occurredAt,
        discussion_notes ?? null,
        doctor_requirements ?? null,
        objections ?? null,
        opportunities_identified ?? null,
        commitments ?? null,
        finalOutcome ?? null,
        followUp,
        nextDate,
        fix?.latitude ?? null,
        fix?.longitude ?? null,
        fix?.accuracy ?? null,
        fix?.captured_at ?? null,
        client_created_at ?? null,
        backDated ? pickedDay : null,
        slot,
      ],
    );

    if (inserted[0]) {
      await syncVisitTasks(sql, [id]);
      return { ...inserted[0], duplicate: false };
    }

    const { rows: existing } = await sql(
      "SELECT id, occurred_at, synced_at FROM crm.visits WHERE id = $1",
      [id],
    );
    return { ...existing[0], duplicate: true };
  });
}

/**
 * Fill a gap on a doctor record from the visit screen.
 *
 * The universe arrives as skeleton records — 47 doctors, no phone numbers —
 * and the only people who will ever learn those numbers are the reps standing
 * in front of them. So the gaps are answered where the rep already is, rather
 * than in a back-office data-cleaning screen nobody opens.
 */
export async function fillDoctorGap(crmUser, doctorId, patch) {
  const allowed = ["mobile", "whatsapp", "email", "specialty", "clinic_name", "area", "priority"];
  const fields = Object.entries(patch).filter(
    ([k, v]) => allowed.includes(k) && v !== undefined && v !== null && String(v).trim() !== "",
  );
  if (fields.length === 0) throw new Error("Nothing to update");
  if (patch.priority && !DOCTOR_PRIORITY_VALUES.includes(patch.priority)) {
    throw new Error(`Unknown priority: ${patch.priority}`);
  }

  return withCrmContext(crmUser, async (sql) => {
    const sets = fields.map(([k], i) => `${k} = $${i + 2}`).join(", ");
    const { rows } = await sql(
      `UPDATE crm.doctors SET ${sets}, updated_by = $${fields.length + 2}
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id, full_name, mobile, specialty, clinic_name, area,
                  profile_complete, missing_fields`,
      [doctorId, ...fields.map(([, v]) => String(v).trim()), crmUser.id],
    );
    if (!rows[0]) throw new Error("Doctor not found, or not yours");
    return rows[0];
  });
}

/**
 * Everything the home screen needs, in one round trip.
 *
 * A rep opens this on a corridor connection. Six separate requests would mean
 * six chances to hang; one means the screen either arrives or it does not.
 */
export async function repHome(crmUser, { limit = 25, lists = true } = {}) {
  return withCrmContext(crmUser, async (sql) => {
    const [todays, due, dueTotal, doctors, tasks, performance, daysOff] = await Promise.all([
      sql(
        `SELECT v.id, v.doctor_id, d.full_name, d.area, v.visit_type, v.visit_slot, v.outcome,
                v.occurred_at, v.source
           FROM crm.visits v JOIN crm.doctors d ON d.id = v.doctor_id
          WHERE v.deleted_at IS NULL
            AND v.executive_id = $1
            AND v.occurred_at >= ${IST_DAY_START}
          ORDER BY v.occurred_at DESC`,
        [crmUser.id],
      ),
      // v_doctor_visit_due carries the cadence maths, not the doctor's details,
      // so the specialty and area the rep needs to recognise a name come from
      // the table itself.
      lists
        ? sql(
            `WITH ${VISIT_DUE_CTE}
         SELECT vd.doctor_id, vd.full_name, vd.priority, vd.due_state,
                vd.last_visit_at, vd.next_due_on,
                d.specialty, d.area, d.mobile, d.profile_complete
           FROM vd_all vd
           JOIN crm.doctors d ON d.id = vd.doctor_id
          WHERE vd.due_state IN ('overdue', 'due', 'never_visited')
          ORDER BY CASE vd.due_state WHEN 'overdue' THEN 0 WHEN 'due' THEN 1 ELSE 2 END,
                   CASE vd.priority WHEN 'A' THEN 0 WHEN 'B' THEN 1 WHEN 'C' THEN 2 ELSE 3 END,
                   vd.last_visit_at NULLS FIRST
          LIMIT $1`,
            [clamp(Number(limit) || 25, 1, 100)],
          )
        : { rows: [] },
      // The list is paged; the COUNT is not. Without this the home screen
      // showed the page size as the workload — "To visit 25" when 46 doctors
      // were waiting — which is the one number on that screen a rep plans
      // their day around.
      sql(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE due_state = 'overdue')::int AS overdue,
                count(*) FILTER (WHERE due_state = 'never_visited')::int AS never_visited
           FROM crm.v_doctor_visit_due
          WHERE due_state IN ('overdue', 'due', 'never_visited')`,
      ),
      lists
        ? sql(
            `WITH ${VISIT_DUE_CTE}
         SELECT d.id AS doctor_id, d.full_name, d.specialty, d.area, d.city, d.priority,
                d.relationship_stage, d.mobile, d.profile_complete, d.missing_fields,
                d.needs_verification, t.name AS territory_name,
                vd.due_state, vd.last_visit_at
           FROM crm.doctors d
           LEFT JOIN crm.territories t ON t.id = d.territory_id
           LEFT JOIN vd_all vd ON vd.doctor_id = d.id
          WHERE d.deleted_at IS NULL AND d.is_active
          ORDER BY t.name NULLS LAST,
                   CASE d.priority WHEN 'A' THEN 0 WHEN 'B' THEN 1 WHEN 'C' THEN 2 ELSE 3 END,
                   d.full_name`,
          )
        : sql(
            `SELECT count(*)::int AS assigned,
                    count(*) FILTER (WHERE profile_complete IS NOT TRUE)::int AS incomplete
               FROM crm.doctors WHERE deleted_at IS NULL AND is_active`,
          ),
      lists
        ? sql(
            `SELECT id, title, due_date, priority, status, doctor_id
           FROM crm.tasks
          WHERE deleted_at IS NULL AND owner_id = $1 AND status IN ('open', 'in_progress')
          ORDER BY due_date NULLS LAST, CASE priority
                     WHEN 'critical' THEN 0 WHEN 'high' THEN 1
                     WHEN 'normal' THEN 2 ELSE 3 END
          LIMIT 25`,
            [crmUser.id],
          )
        : { rows: [] },
      sql(
        `SELECT ${periodCounts()},
           count(DISTINCT doctor_id) FILTER (WHERE occurred_at >= ${IST_MONTH_START})::int
             AS unique_doctors_month
           FROM crm.visits WHERE deleted_at IS NULL AND executive_id = $1`,
        [crmUser.id],
      ),
      sql(daysOffSql(`date_trunc('month', ${IST_TODAY})`, IST_TODAY, "ARRAY[$1]"), [crmUser.id]),
    ]);
    const today = istDate();
    const month = workingDays(
      offIndex(daysOff.rows),
      [crmUser.id],
      monthStartOf(today),
      today,
    ).total;

    const myDoctors = lists ? doctors.rows : [];
    const doctorCounts = lists
      ? {
          assigned: myDoctors.length,
          incomplete: myDoctors.filter((d) => !d.profile_complete).length,
        }
      : doctors.rows[0];
    return {
      user: { id: crmUser.id, name: crmUser.full_name, role: crmUser.role },
      todays_visits: todays.rows,
      due_visits: due.rows,
      due_summary: {
        ...dueTotal.rows[0],
        showing: due.rows.length,
      },
      my_doctors: myDoctors,
      tasks: tasks.rows,
      performance: {
        ...performance.rows[0],
        working_days_month: month.working,
        per_working_day_month: perWorkingDay(performance.rows[0].visits_month, month.working),
        // The reason the import shipped skeleton records: turning fieldwork
        // into the thing that completes the universe.
        doctors_assigned: doctorCounts.assigned,
        doctors_incomplete: doctorCounts.incomplete,
      },
    };
  });
}

/**
 * Set A/B/C on many doctors at once, scoped to a territory (brief §2).
 *
 * Classifying 273 doctors one at a time is how a universe stays Unclassified
 * forever, so the bulk path is the point rather than a convenience. It writes
 * through the same RLS as everything else: an executive can only reclassify
 * doctors they already own, and the row count returned says how many actually
 * moved rather than how many were asked for.
 */
export async function setPriority(crmUser, { doctorIds, territory, priority }) {
  if (!DOCTOR_PRIORITY_VALUES.includes(priority)) {
    throw new Error(`Unknown priority: ${priority}`);
  }
  const ids = Array.isArray(doctorIds) ? doctorIds.filter(Boolean) : [];
  if (ids.length === 0 && !territory) throw new Error("Pick doctors or a territory");

  return withCrmContext(crmUser, async (sql) => {
    const { rows } = await sql(
      `UPDATE crm.doctors d
          SET priority = $1, updated_by = $2
        WHERE d.deleted_at IS NULL
          AND d.priority IS DISTINCT FROM $1
          AND (
            ($3::uuid[] IS NOT NULL AND cardinality($3::uuid[]) > 0 AND d.id = ANY($3::uuid[]))
            OR ($4::text IS NOT NULL AND d.territory_id = (
                  SELECT id FROM crm.territories
                   WHERE lower(name) = lower($4::text) AND deleted_at IS NULL))
          )
        RETURNING d.id`,
      [priority, crmUser.id, ids.length ? ids : null, territory ?? null],
    );
    return { updated: rows.length, priority };
  });
}

/**
 * Doctor 360 (brief §8): the header, the KPI cards, and one chronological
 * record of everything that has happened with this doctor.
 *
 * The timeline is assembled here rather than read from crm.v_doctor_timeline
 * because that view summarises a visit to its purpose — and the thing a rep
 * actually needs six weeks later is what was *said*. Notes, purpose and outcome
 * all travel.
 */
export async function doctor360(crmUser, doctorId) {
  return withCrmContext(crmUser, async (sql) => {
    const [doc, kpis, visits, referrals, tasks, stages] = await Promise.all([
      sql(
        `SELECT d.id, d.full_name, d.specialty, d.sub_specialty, d.qualifications,
                d.clinic_name, d.address_line, d.area, d.city, d.mobile, d.clinic_phone,
                d.whatsapp, d.email, d.priority, d.relationship_stage, d.notes,
                d.estimated_monthly_potential_inr, d.profile_complete, d.missing_fields,
                d.needs_verification, d.verification_note, d.updated_at,
                d.deleted_at, d.is_active, d.removed_reason, d.removed_note,
                rb.full_name AS removed_by_name,
                t.name AS territory_name,
                a.executive_id, ex.full_name AS executive_name,
                vd.due_state, vd.last_visit_at, vd.next_due_on, vd.interval_days
           FROM crm.doctors d
           LEFT JOIN crm.territories t ON t.id = d.territory_id
           LEFT JOIN crm.doctor_assignments a
                  ON a.doctor_id = d.id AND a.effective_to IS NULL
           LEFT JOIN crm.users ex ON ex.id = a.executive_id
           LEFT JOIN crm.v_doctor_visit_due vd ON vd.doctor_id = d.id
           LEFT JOIN crm.users rb ON rb.id = d.removed_by
          WHERE d.id = $1`,
        [doctorId],
      ),
      sql(`SELECT * FROM crm.v_doctor_kpis WHERE doctor_id = $1`, [doctorId]),
      sql(
        `SELECT v.id, v.occurred_at, v.visit_type, v.visit_slot, v.purpose, v.outcome,
                v.discussion_notes, v.doctor_requirements, v.objections,
                v.opportunities_identified, v.commitments,
                v.follow_up_required, v.next_visit_date,
                (v.gps_latitude IS NOT NULL) AS has_gps,
                v.client_created_at, v.synced_at, v.source, v.executive_id,
                ${istDayOf("v.occurred_at")}::text AS visit_day,
                (${istDayOf("v.created_at")} = ${istDayOf("now()")}) AS logged_today,
                u.full_name AS executive_name
           FROM crm.visits v
           LEFT JOIN crm.users u ON u.id = v.executive_id
          WHERE v.doctor_id = $1 AND v.deleted_at IS NULL
          ORDER BY v.occurred_at DESC`,
        [doctorId],
      ),
      sql(
        `SELECT r.id, r.referral_code, r.referred_at, r.status, r.attribution_status,
                r.patient_name_raw, r.urgency
           FROM crm.doctor_referrals r
          WHERE r.referring_doctor_id = $1 AND r.deleted_at IS NULL
          ORDER BY r.referred_at DESC`,
        [doctorId],
      ),
      sql(
        `SELECT id, title, due_date, priority, status, completed_at
           FROM crm.tasks
          WHERE doctor_id = $1 AND deleted_at IS NULL
          ORDER BY due_date NULLS LAST`,
        [doctorId],
      ),
      sql(
        `SELECT from_stage, to_stage, reason, changed_at
           FROM crm.doctor_stage_history
          WHERE doctor_id = $1 ORDER BY changed_at DESC`,
        [doctorId],
      ),
    ]);

    const lead = isLead(crmUser);
    if (!doc.rows[0] || (doc.rows[0].deleted_at && !lead)) {
      throw new DoctorError(
        "This doctor is not on your list. They may have been moved or removed.",
        404,
      );
    }
    const removal = doc.rows[0].deleted_at
      ? null
      : await doctorRemovalState(sql, crmUser, doctorId);
    const canChange = (v) => lead || (v.executive_id === crmUser.id && v.logged_today);

    // One list, newest first. Each entry keeps its own shape so the page can
    // render a visit differently from a referral without re-querying.
    const timeline = [
      ...visits.rows.map((v) => ({
        kind: "visit",
        at: v.occurred_at,
        ...v,
        can_change: canChange(v),
      })),
      ...referrals.rows.map((r) => ({ kind: "referral", at: r.referred_at, ...r })),
      ...tasks.rows
        .filter((t) => t.completed_at)
        .map((t) => ({ kind: "task", at: t.completed_at, ...t })),
      ...stages.rows.map((h) => ({ kind: "stage", at: h.changed_at, ...h })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at));

    return {
      doctor: doc.rows[0],
      kpis: kpis.rows[0] ?? null,
      timeline,
      open_tasks: tasks.rows.filter((t) => !t.completed_at),
      counts: { visits: visits.rows.length, referrals: referrals.rows.length },
      removal,
      viewer: { id: crmUser.id, is_lead: lead },
    };
  });
}

/**
 * The next visit date the cadence policy implies, so the rep confirms a date
 * rather than choosing one. A/B doctors every 15 days, C every 45.
 */
export async function suggestedNextVisit(crmUser, doctorId) {
  return withCrmContext(crmUser, async (sql) => {
    const { rows } = await sql(
      `SELECT (now() + make_interval(days => p.interval_days))::date AS next_visit_date,
              p.interval_days, d.priority
         FROM crm.doctors d
         JOIN crm.visit_cadence_policies p
           ON p.hospital_id = d.hospital_id AND p.priority = d.priority
        WHERE d.id = $1`,
      [doctorId],
    );
    return rows[0] ?? null;
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 4000;

async function changeableVisit(sql, crmUser, visitId, reason) {
  if (!UUID.test(visitId || "")) throw new DoctorError("Visit not found.", 404);
  const { rows } = await sql(
    `SELECT v.id, v.doctor_id, v.executive_id, v.occurred_at, v.outcome, v.deleted_at,
            v.next_visit_date::text AS next_visit_date,
            ${istDayOf("v.occurred_at")}::text AS visit_day,
            (${istDayOf("v.created_at")} = ${istDayOf("now()")}) AS logged_today,
            d.full_name AS doctor_name
       FROM crm.visits v JOIN crm.doctors d ON d.id = v.doctor_id
      WHERE v.id = $1`,
    [visitId],
  );
  const v = rows[0];
  if (!v) throw new DoctorError("Visit not found.", 404);
  if (v.deleted_at) throw new DoctorError("This visit was already undone.", 409);
  const ownToday = v.executive_id === crmUser.id && v.logged_today;
  if (!ownToday && !isLead(crmUser)) {
    throw new DoctorError(
      v.executive_id === crmUser.id
        ? "You can change a visit only on the day you logged it. Ask your admin to change it."
        : "You can only change your own visits.",
      403,
    );
  }
  const why = String(reason ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!ownToday && !why) {
    throw new DoctorError("Write a short reason for changing this visit.", 400, {
      fields: { reason: "Write a short reason for changing this visit." },
    });
  }
  if (why.length > 300) throw new DoctorError("The reason is too long (max 300 letters).");
  const { rows: locked } = await sql(
    "SELECT id FROM crm.visits WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
    [visitId],
  );
  if (!locked[0]) throw new DoctorError("This visit was already undone.", 409);
  return { visit: v, reason: why || null };
}

export async function editVisit(crmUser, visitId, body = {}) {
  return withCrmContext(crmUser, async (sql) => {
    const { visit, reason } = await changeableVisit(sql, crmUser, visitId, body.reason);
    const status =
      body.status ?? (visit.outcome === "doctor_unavailable" ? "doctor_unavailable" : "completed");
    if (!VISIT_FORM_STATUS_VALUES.includes(status)) {
      throw new DoctorError("Choose Completed or Doctor unavailable.");
    }
    const type = body.visit_type ?? undefined;
    if (type !== undefined && !VISIT_TYPE_VALUES.includes(type)) {
      throw new DoctorError("Choose a visit type from the list.");
    }
    const slot = body.visit_slot ?? undefined;
    if (slot !== undefined && !VISIT_SLOT_VALUES.includes(slot)) {
      throw new DoctorError("Choose Morning or Evening.");
    }
    let outcome = "outcome" in body ? body.outcome || null : visit.outcome;
    if (outcome && !VISIT_OUTCOME_VALUES.includes(outcome)) {
      throw new DoctorError("Choose an outcome from the list.");
    }
    if (status === "doctor_unavailable") outcome = "doctor_unavailable";
    else if (outcome === "doctor_unavailable") outcome = null;

    const day = body.visit_date ? checkVisitDay(body.visit_date) : visit.visit_day;
    const next = "next_visit_date" in body ? body.next_visit_date || null : undefined;
    if (next !== undefined && next !== null) {
      if (!DAY.test(next)) throw new DoctorError("Choose the next visit date from the calendar.");
      if (next <= day) throw new DoctorError("The next visit date must be after the visit date.");
    }
    for (const key of ["purpose", "discussion_notes"]) {
      if (key in body && String(body[key] ?? "").length > MAX_TEXT) {
        throw new DoctorError("Notes are too long (max 4,000 letters).");
      }
    }

    if (day !== visit.visit_day) {
      await lockRepVisits(sql, visit.executive_id);
      const { rows: clash } = await sql(
        `${SAME_DAY_VISIT.replace("LIMIT 1", "")} AND id <> $4 LIMIT 1`,
        [visit.executive_id, visit.doctor_id, day, visit.id],
      );
      if (clash[0]) {
        throw new DoctorError(
          `A visit to ${visit.doctor_name} is already logged on ${ddmmyyyy(day)}.`,
          409,
        );
      }
    }

    const sets = ["outcome = $2", "change_reason = $3", "updated_at = now()"];
    const params = [visit.id, outcome, reason];
    const add = (sqlText, value) => {
      params.push(value);
      sets.push(sqlText.replace("?", `$${params.length}`));
    };
    if (day !== visit.visit_day) {
      params.push(day);
      const p = `$${params.length}::date`;
      sets.push(
        `occurred_at = CASE WHEN ${p} = ${istDayOf("now()")} THEN now()
           ELSE LEAST((${p} + time '12:00') AT TIME ZONE 'Asia/Kolkata', now()) END`,
      );
    }
    if (type !== undefined) add("visit_type = ?", type);
    if (slot !== undefined) add("visit_slot = ?", slot);
    if ("purpose" in body) add("purpose = ?", String(body.purpose ?? "").trim() || null);
    if ("discussion_notes" in body) {
      add("discussion_notes = ?", String(body.discussion_notes ?? "").trim() || null);
    }
    if (next !== undefined) {
      add("next_visit_date = ?", next);
      add("follow_up_required = ?", Boolean(next) || Boolean(body.follow_up_required));
    } else if ("follow_up_required" in body) {
      add("follow_up_required = ?", Boolean(body.follow_up_required));
    }
    await sql(`UPDATE crm.visits SET ${sets.join(", ")} WHERE id = $1`, params);
    if (next !== undefined && next !== visit.next_visit_date) {
      await visitNextDateChanged(sql, visit.id);
    }
    return { id: visit.id, visit_date: day, outcome };
  });
}

export async function undoVisit(crmUser, visitId, body = {}) {
  return withCrmContext(crmUser, async (sql) => {
    const { visit, reason } = await changeableVisit(sql, crmUser, visitId, body.reason);
    await sql(
      `UPDATE crm.visits SET deleted_at = now(), change_reason = $2, updated_at = now()
        WHERE id = $1`,
      [visit.id, reason],
    );
    await visitsUndone(sql, [visit.id]);
    return { id: visit.id, undone: true };
  });
}

export async function loggedVisitDays(crmUser, doctorId) {
  if (!UUID.test(doctorId || "")) throw new DoctorError("Doctor not found.", 404);
  const window = uploadWindow();
  return withCrmContext(crmUser, async (sql) => {
    const { rows } = await sql(
      `SELECT ${istDayOf("occurred_at")}::text AS day, id AS visit_id
         FROM crm.visits
        WHERE deleted_at IS NULL AND executive_id = $1 AND doctor_id = $2
          AND ${istDayOf("occurred_at")} BETWEEN $3::date AND $4::date
        ORDER BY 1 DESC`,
      [crmUser.id, doctorId, window.from, window.to],
    );
    return { window, days: rows };
  });
}
