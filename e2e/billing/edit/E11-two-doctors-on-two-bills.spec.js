import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { CONSULTANTS, USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { consultChoiceOf, keepsForChoice } from "../../../shared/directConsult.js";
import { desk, extraVisit, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const { addBillLine } = await import("../../../server/services/billing/billConsultantVisit.js");
const { checkInWithJourney, defaultPlan, getJourney } =
  await import("../../../server/services/giniflow/journey.js");
const vitals = await import("../../../server/services/giniflow/vitalsStation.js");
const { getMoQueue } = await import("../../../server/services/giniflow/moStation.js");
const { getDoctorQueue } = await import("../../../server/services/giniflow/doctorStation.js");
const { finalizeConsult } = await import("../../../server/services/giniflow/finalize.js");
const { bringBackForSecondDoctor } =
  await import("../../../server/services/giniflow/lateConsult.js");
const { closeDroppedConsults } = await import("../../../server/services/giniflow/consultFinish.js");
const { reassignConsultant } = await import("../../../server/services/giniflow/reassign.js");
const { syncConsults } = await import("../../../server/services/giniflow/visitConsults.js");

const CHIEF = CONSULTANTS.banshali;
const OTHER = CONSULTANTS.rahul;
const db = getPool();
const tag = newTag();
const made = [];
let ids;
let before;

async function arrivedFor(label, doctor) {
  const visit = await extraVisit(ids, label, { healthray: false, doctorId: doctor.id });
  made.push(visit.patient);
  await query(`UPDATE appointments SET doctor_name = $2 WHERE id = $1`, [
    visit.appointment,
    doctor.name,
  ]);
  const choice = doctor.id === CHIEF.id ? "chief" : "consultant";
  const steps = (await defaultPlan("NEW_APPT", db))
    .filter((s) => s.included && keepsForChoice(s, choice))
    .map((s) =>
      s.chainStatus === "with_doctor"
        ? { ...s, staffId: String(doctor.id), staffName: doctor.name }
        : s,
    );
  await checkInWithJourney(
    visit.visit,
    { visitTypeId: "NEW_APPT", steps, actorId: desk.actorId },
    db,
  );
  return visit;
}

const consultFor = (doctor) => ({
  item_id: doctor.id === CHIEF.id ? ids.consultDoctorNew : ids.consultNew,
  doctor_id: doctor.id,
});

async function draftFor(visit, ...doctors) {
  let bill = await bills.openDraft(visit, desk, db);
  for (const doctor of doctors) bill = await addBillLine(bill.id, consultFor(doctor), desk, db);
  return bill;
}

async function billed(visit, ...doctors) {
  const draft = await draftFor(visit, ...doctors);
  const { version } = await bills.readBill(draft.id, db);
  await bills.finaliseBill(draft.id, { version, pay_later: true }, desk, db);
  return draft;
}

async function takeVitals(visit) {
  await vitals.startVitals(visit, USERS.admin.id, db);
  await vitals.saveVitals(visit, { weight: 70, bp_sys: 120, bp_dia: 80 }, db);
}

const CHIEF_LISTS = ["withMe", "waitingForMe", "awaitingResults", "missingReports"];
const DOCTOR_LISTS = ["withMe", "resultsReady", "pipeline"];

const listed = (queue, lists, visit) =>
  lists.flatMap((key) => (queue.groups ?? queue)[key] ?? []).find((c) => c.visitId === visit);

async function seenBy(visit) {
  const chief = await getMoQueue(ids.day, null, null, new Date(), db, { chiefId: CHIEF.id });
  const other = await getDoctorQueue(ids.day, { doctorId: OTHER.id });
  const card = listed(other, DOCTOR_LISTS, visit);
  return {
    chief: Boolean(listed(chief, CHIEF_LISTS, visit)),
    other: Boolean(card && isOther(card)),
  };
}

const isOther = (card) => /rahul/i.test(card.doctorName ?? "");

const choiceOf = async (visit) => consultChoiceOf((await getJourney(visit, db)).steps);

const bookedWith = async (made) =>
  (await one(`SELECT doctor_name FROM appointments WHERE id = $1`, [made.appointment])).doctor_name;

const consultsOn = async (visit) =>
  (
    await query(
      `SELECT side, doctor_id, status FROM giniflow_visit_consults WHERE visit_id = $1 ORDER BY side`,
      [visit],
    )
  ).rows;

const BOTH_WAITING = [
  { side: "chief", doctor_id: CHIEF.id, status: "waiting" },
  { side: "sd", doctor_id: OTHER.id, status: "waiting" },
];

test.describe.serial("E11 a patient billed for two doctors shows to both", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    before = {
      chief: (await one(`SELECT is_chief FROM doctors WHERE id = $1`, [CHIEF.id])).is_chief,
      payLater: (await one(`SELECT allow_pay_later AS v FROM billing_settings`)).v,
    };
    await query(`UPDATE doctors SET is_chief = TRUE WHERE id = $1`, [CHIEF.id]);
    await query(`UPDATE billing_settings SET allow_pay_later = TRUE`);
  });

  test.afterAll(async () => {
    await query(`UPDATE doctors SET is_chief = $2 WHERE id = $1`, [CHIEF.id, before.chief]);
    await query(`UPDATE billing_settings SET allow_pay_later = $1`, [before.payLater]);
    await expect
      .poll(async () => {
        for (const table of ["vitals", "documents", "medications", "consultations"])
          await query(`DELETE FROM ${table} WHERE patient_id = ANY($1)`, [made]);
        return (
          await one(
            `SELECT (SELECT COUNT(*) FROM vitals WHERE patient_id = ANY($1))
                  + (SELECT COUNT(*) FROM documents WHERE patient_id = ANY($1)) AS n`,
            [made],
          )
        ).n;
      })
      .toBe("0");
    await tearDown(ids);
  });

  for (const [n, label, first, second] of [
    ["1", "the Chief first", CHIEF, OTHER],
    ["2", "the other consultant first", OTHER, CHIEF],
  ])
    test(`${n}. two separate bills, ${label}, show the patient to both`, async () => {
      const patient = await arrivedFor(`Two${n}`, first);
      await billed(patient.visit, first);
      expect(await consultsOn(patient.visit)).toEqual([]);

      const draft = await draftFor(patient.visit, second);
      expect(draft).toMatchObject({ visit_moved: false, visit_adds_doctor: true });
      expect(await bookedWith(patient)).toBe(first.name);
      expect(await consultsOn(patient.visit)).toEqual([]);

      const { version } = await bills.readBill(draft.id, db);
      await bills.finaliseBill(draft.id, { version, pay_later: true }, desk, db);
      expect(await bookedWith(patient)).toBe(first.name);
      expect(await consultsOn(patient.visit)).toEqual(BOTH_WAITING);
      expect(await choiceOf(patient.visit)).toBe("both");

      await takeVitals(patient.visit);
      expect(await seenBy(patient.visit)).toEqual({ chief: true, other: true });
    });

  test("3. one bill with both doctors shows the patient to both", async () => {
    const { visit } = await arrivedFor("OneBill", CHIEF);
    await billed(visit, CHIEF, OTHER);
    expect(await consultsOn(visit)).toEqual(BOTH_WAITING);
    await takeVitals(visit);
    expect(await seenBy(visit)).toEqual({ chief: true, other: true });
  });

  for (const [n, doctor, seen] of [
    ["4", CHIEF, { chief: true, other: false }],
    ["5", OTHER, { chief: false, other: true }],
  ])
    test(`${n}. billed for ${doctor.name} only, the patient shows to that doctor only`, async () => {
      const { visit } = await arrivedFor(`Only${n}`, doctor);
      await billed(visit, doctor);
      await takeVitals(visit);
      expect(await consultsOn(visit)).toEqual([]);
      expect(await seenBy(visit)).toEqual(seen);
    });

  test("6. cancelling the second bill leaves only the first doctor", async () => {
    const { visit } = await arrivedFor("Cancelled", CHIEF);
    await billed(visit, CHIEF);
    const second = await billed(visit, OTHER);
    expect(await consultsOn(visit)).toEqual(BOTH_WAITING);
    const { version } = await bills.readBill(second.id, db);
    await bills.cancelBill(second.id, { version, reason: "Added by mistake" }, desk, db);
    await syncConsults({ visitId: visit }, db);
    expect(await consultsOn(visit)).toEqual([]);
    expect(await choiceOf(visit)).toBe("chief");
  });

  test("7. the Chief billed after the other doctor finished brings the patient back", async () => {
    const { visit } = await arrivedFor("Late", OTHER);
    await billed(visit, OTHER);
    await takeVitals(visit);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role) VALUES ($1, 'with_doctor', 'doctor')`,
      [visit],
    );
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [visit]);
    await finalizeConsult(visit, OTHER.id, db);
    await billed(visit, CHIEF);

    const client = await db.connect();
    try {
      await bringBackForSecondDoctor(client, ids.day);
      await closeDroppedConsults(client, ids.day);
    } finally {
      client.release();
    }
    expect(await consultsOn(visit)).toEqual([
      { side: "chief", doctor_id: CHIEF.id, status: "waiting" },
      { side: "sd", doctor_id: OTHER.id, status: "done" },
    ]);
    expect((await seenBy(visit)).chief).toBe(true);
  });

  test("8. moving the patient on the floor after one bill does not add the first doctor back", async () => {
    const { visit } = await arrivedFor("Moved", CHIEF);
    await billed(visit, CHIEF);
    await reassignConsultant(visit, OTHER.id, desk, db);
    await syncConsults({ visitId: visit }, db);
    expect(await consultsOn(visit)).toEqual([]);
  });

  test("9. a doctor paid without a booking is not swapped on the floor", async () => {
    const { visit } = await arrivedFor("Swap", CHIEF);
    await billed(visit, CHIEF);
    await billed(visit, OTHER);
    await expect(reassignConsultant(visit, CONSULTANTS.beant.id, desk, db)).rejects.toMatchObject({
      status: 409,
    });
    expect(await consultsOn(visit)).toEqual(BOTH_WAITING);
  });
});
