import { advanceStatus, returnToQueue } from "./statusEngine.js";
import {
  consultsForVisits,
  consultsOf,
  dropConsult,
  droppedConsults,
  markConsultDone,
  otherSide,
  unfinishedSides,
  visitsLeftByADoctor,
} from "./visitConsults.js";

const HAND_OVER = {
  chief: { status: "sd_pending", from: ["ready_for_doctor", "with_doctor"] },
  sd: { status: "ready_for_doctor", from: ["vitals_done", "sd_pending", "with_sd"] },
};

const HEALTHRAY_DONE = ["completed", "seen"];

export async function finishConsultIn(
  client,
  {
    visitId,
    side,
    source,
    actorRole = "system",
    actorId = null,
    consultationId = null,
    bringBack = false,
  },
) {
  const pair = await consultsOf(client, visitId);
  if (!pair) return { remaining: null };
  if (pair[side].status !== "done") {
    await markConsultDone(client, pair[side], { actorId, source, consultationId });
  }
  const remaining = pair[otherSide(side)];
  if (remaining.status === "done") return { remaining: null };

  const { rows } = await client.query(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [
    visitId,
  ]);
  const next = HAND_OVER[remaining.side];
  if (bringBack || next.from.includes(rows[0].current_status)) {
    await returnToQueue(client, {
      visitId,
      toStatus: next.status,
      actorRole,
      actorId,
      released: false,
      meta: {
        source: "consult_handed_over",
        finished_by: pair[side].doctor_id,
        next_doctor: remaining.doctor_id,
        finished_in: source,
      },
    });
  }
  return { remaining: { side: remaining.side, name: remaining.doctor_name } };
}

export async function closeDroppedConsults(client, day) {
  let closed = 0;
  for (const consult of await droppedConsults(client, day)) {
    try {
      await client.query("BEGIN");
      await dropConsult(client, consult);
      for (const toStatus of ["doctor_done", "rx_pending"]) {
        await advanceStatus(client, {
          visitId: consult.visit_id,
          toStatus,
          allowSkip: true,
          meta: { source: "second_consult_cancelled", doctor_id: consult.doctor_id },
        });
      }
      await client.query("COMMIT");
      closed++;
    } catch (e) {
      await client.query("ROLLBACK");
      console.error(`giniflow cancelled consult ${consult.visit_id}: ${e.message}`);
    }
  }
  return closed;
}

export async function moveToRemainingDoctor(client, day) {
  let moved = 0;
  for (const visit of await visitsLeftByADoctor(client, day)) {
    const toStatus =
      visit.current_status === "ready_for_doctor" ? "sd_pending" : "ready_for_doctor";
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT current_status FROM giniflow_visits WHERE id = $1 FOR UPDATE`,
        [visit.id],
      );
      if (rows[0].current_status === visit.current_status) {
        await returnToQueue(client, {
          visitId: visit.id,
          toStatus,
          released: false,
          meta: { source: "other_consult_cancelled" },
        });
        moved++;
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      console.error(`giniflow remaining doctor ${visit.id}: ${e.message}`);
    }
  }
  return moved;
}

const appointmentFor = (pair, base, byId) => {
  const open = unfinishedSides(pair);
  if (!open.length) return base;
  const bookingOf = (side) => byId.get(pair[side].appointment_id);
  const finishes = open.find(
    (side) => !pair[side].direct_consult && HEALTHRAY_DONE.includes(bookingOf(side)?.status),
  );
  if (finishes) return { ...base, ...bookingOf(finishes), direct_consult: false, finishes };
  if (open.includes("chief") && bookingOf("chief")?.status === "in_visit")
    return { ...base, ...bookingOf("chief"), direct_consult: false };
  return ["in_visit", ...HEALTHRAY_DONE].includes(base.status) ? null : base;
};

export async function perDoctorAppointments(db, appts) {
  const pairs = await consultsForVisits(db, appts.map((a) => a.visit_id).filter(Boolean));
  if (!pairs.size) return appts;
  const ids = [...pairs.values()].flatMap((p) => [p.chief.appointment_id, p.sd.appointment_id]);
  const { rows } = await db.query(
    `SELECT id, status, time_slot, biomarkers->>'engagedStart' AS engaged_start,
            biomarkers->>'engagedEnd' AS engaged_end
       FROM appointments WHERE id = ANY($1::int[])`,
    [ids.filter(Boolean)],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return appts
    .map((appt) => {
      const pair = pairs.get(appt.visit_id);
      return pair ? appointmentFor(pair, appt, byId) : appt;
    })
    .filter(Boolean);
}
