import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import {
  autoConsultation,
  desk,
  extraVisit,
  newTag,
  setUp,
  tearDown,
} from "../billing/phase4/p4-bills-fixture.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";
import { consultChoiceOf, keepsForChoice } from "../../shared/directConsult.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const journey = await import("../../server/services/giniflow/journey.js");
const vitals = await import("../../server/services/giniflow/vitalsStation.js");
const { getMoQueue } = await import("../../server/services/giniflow/moStation.js");
const { reassignConsultant } = await import("../../server/services/giniflow/reassign.js");
const { LAB_ONLY_DOCTOR } = await import("../../server/services/giniflow/labOnlyVisits.js");
const { changeBillConsultant } =
  await import("../../server/services/billing/billConsultantVisit.js");
const { consultationForDesk } = await import("../../server/services/billing/visitLines.js");
const bills = await import("../../server/services/billing/bills.js");

const CHIEF = CONSULTANTS.banshali;
const OTHER = CONSULTANTS.rahul;
const tag = newTag();
const made = [];
let ids;
let autoBefore;

const planFor = async (type, choice, doctor, { without = [] } = {}) =>
  (await journey.defaultPlan(type, db))
    .filter((s) => s.included && keepsForChoice(s, choice) && !without.includes(s.catalogId))
    .map((s) =>
      s.chainStatus === "with_doctor"
        ? { ...s, staffId: String(doctor.id), staffName: doctor.name }
        : s,
    );

async function expected(label, { doctor = null, walkIn = false } = {}) {
  const visit = await extraVisit(ids, label, {
    healthray: false,
    doctorId: doctor?.id ?? null,
    ...(walkIn ? { visitType: null } : {}),
  });
  made.push(visit.patient);
  if (doctor)
    await query(`UPDATE appointments SET doctor_name = $2 WHERE id = $1`, [
      visit.appointment,
      doctor.name,
    ]);
  return visit;
}

const checkIn = async (visit, doctor, { choice = "consultant", type = "NEW_WALK", without } = {}) =>
  journey.checkInWithJourney(
    visit,
    {
      visitTypeId: type,
      steps: await planFor(type, choice, doctor, { without }),
      actorId: desk.actorId,
    },
    db,
  );

const stateOf = async (visit) => {
  const row = await one(
    `SELECT current_status, assigned_doctor_id FROM giniflow_visits WHERE id = $1`,
    [visit],
  );
  const { steps } = await journey.getJourney(visit, db);
  return {
    choice: consultChoiceOf(steps),
    status: row.current_status,
    doctor: row.assigned_doctor_id,
  };
};

async function takeVitals(visit) {
  await vitals.startVitals(visit, USERS.admin.id, db);
  await vitals.saveVitals(visit, { weight: 70, bp_sys: 120, bp_dia: 80 }, db);
}

const inChiefQueue = async (visit) => JSON.stringify(await getMoQueue(ids.day)).includes(visit);

const feeDoctors = async (visit) =>
  (
    await query(
      `SELECT l.doctor_id FROM bill_lines l JOIN service_items i ON i.id = l.service_item_id
        WHERE l.visit_id = $1 AND l.is_live AND i.kind = 'consultation'`,
      [visit],
    )
  ).rows.map((r) => r.doctor_id);

test.describe("G187 a patient of the Chief always gets the Chief journey", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    autoBefore = await autoConsultation(true);
  });

  test.afterAll(async () => {
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await expect
      .poll(async () => {
        await query(`DELETE FROM vitals WHERE patient_id = ANY($1)`, [made]);
        return (
          await one(`SELECT COUNT(*)::int AS n FROM vitals WHERE patient_id = ANY($1)`, [made])
        ).n;
      })
      .toBe(0);
    await tearDown(ids);
  });

  test("1. a walk-in with the Chief picked on the consultant step goes to the Chief after vitals", async () => {
    const { visit } = await expected("Walk", { walkIn: true });
    await checkIn(visit, CHIEF);
    expect(await stateOf(visit)).toEqual({
      choice: "chief",
      status: "checked_in",
      doctor: CHIEF.id,
    });
    await takeVitals(visit);
    expect((await stateOf(visit)).status).toBe("vitals_done");
    expect(await inChiefQueue(visit)).toBe(true);
  });

  test("2. the walk-in is still charged the Chief's consultation", async () => {
    const { visit } = await expected("WalkFee", { walkIn: true });
    await checkIn(visit, CHIEF);
    await consultationForDesk(visit, desk, db);
    expect(await feeDoctors(visit)).toEqual([CHIEF.id]);
  });

  test("3. a walk-in for another consultant keeps the consultant journey", async () => {
    const { visit } = await expected("WalkOther", { walkIn: true });
    await checkIn(visit, OTHER);
    expect(await stateOf(visit)).toMatchObject({ choice: "consultant", doctor: OTHER.id });
    await takeVitals(visit);
    expect((await stateOf(visit)).status).toBe("ready_for_doctor");
  });

  test("4. booked with the Chief, a screen that sent only the consultant stop is corrected", async () => {
    const { visit } = await expected("Booked", { doctor: CHIEF });
    await checkIn(visit, CHIEF, { type: "NEW_APPT" });
    expect(await stateOf(visit)).toMatchObject({ choice: "chief", doctor: CHIEF.id });
  });

  test("5. booked with another consultant, picking the Chief moves the booking and the journey", async () => {
    const { visit, appointment } = await expected("Switched", { doctor: OTHER });
    await checkIn(visit, CHIEF, { type: "NEW_APPT" });
    expect(await stateOf(visit)).toMatchObject({ choice: "chief", doctor: CHIEF.id });
    const booked = await one(`SELECT doctor_id, doctor_name FROM appointments WHERE id = $1`, [
      appointment,
    ]);
    expect(booked).toEqual({ doctor_id: CHIEF.id, doctor_name: CHIEF.name });
  });

  test("6. a journey with no vitals is in the Chief's queue from check-in", async () => {
    const { visit } = await expected("NoVitals", { walkIn: true });
    await checkIn(visit, CHIEF, { without: ["vitals"] });
    expect(await stateOf(visit)).toMatchObject({ choice: "chief", doctor: CHIEF.id });
    expect(await inChiefQueue(visit)).toBe(true);
  });

  test("7. Chief and consultant both chosen at the desk stays both", async () => {
    const { visit } = await expected("Both", { doctor: CHIEF });
    await checkIn(visit, OTHER, { choice: "both", type: "NEW_APPT" });
    expect(await stateOf(visit)).toMatchObject({ choice: "both", doctor: CHIEF.id });
  });

  test("8. a lab-only patient who then arrives for the Chief gets the Chief stop", async () => {
    const { visit, appointment } = await expected("LabFirst");
    await query(
      `UPDATE appointments SET doctor_name = $2, visit_type = 'Investigation' WHERE id = $1`,
      [appointment, LAB_ONLY_DOCTOR],
    );
    await journey.checkInWithJourney(
      visit,
      {
        visitTypeId: null,
        steps: [{ catalogId: "blood_sample", name: "Lab Collection", minutes: 5 }],
      },
      db,
    );
    await query(`UPDATE giniflow_visit_steps SET status = 'done' WHERE visit_id = $1`, [visit]);
    await query(
      `UPDATE appointments SET doctor_id = $2, doctor_name = $3, visit_type = 'Follow-Up'
        WHERE id = $1`,
      [appointment, CHIEF.id, CHIEF.name],
    );
    await journey.arriveForAppointment(
      visit,
      { visitTypeId: "NEW_APPT", steps: await planFor("NEW_APPT", "consultant", CHIEF) },
      db,
    );
    expect(await stateOf(visit)).toMatchObject({ choice: "chief", doctor: CHIEF.id });
  });

  for (const [n, label, prepare] of [
    ["9", "before check-in", async () => {}],
    ["10", "after check-in", (visit) => checkIn(visit, OTHER, { type: "NEW_APPT" })],
    [
      "11",
      "after vitals",
      async (visit) => {
        await checkIn(visit, OTHER, { type: "NEW_APPT" });
        await takeVitals(visit);
        expect((await stateOf(visit)).status).toBe("ready_for_doctor");
      },
    ],
  ])
    test(`${n}. choosing the Chief on the bill ${label} moves the visit too`, async () => {
      const { visit } = await expected(`Bill${n}`, { doctor: OTHER });
      await prepare(visit);
      const draft = await bills.openDraft(visit, desk, db);
      const bill = await changeBillConsultant(draft.id, { consultant_id: CHIEF.id }, desk, db);
      expect(bill.visit_moved).toBe(true);
      expect(await feeDoctors(visit)).toEqual([CHIEF.id]);
      if (n === "9") await checkIn(visit, CHIEF, { type: "NEW_APPT" });
      const now = await stateOf(visit);
      expect(now).toMatchObject({ choice: "chief", doctor: CHIEF.id });
      if (n === "11") {
        expect(now.status).toBe("vitals_done");
        expect(await inChiefQueue(visit)).toBe(true);
      }
    });

  test("12. the bill does not move a patient whose consultation has started", async () => {
    const { visit } = await expected("Started", { doctor: OTHER });
    await checkIn(visit, OTHER, { type: "NEW_APPT" });
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [visit]);
    const draft = await bills.openDraft(visit, desk, db);
    const bill = await changeBillConsultant(draft.id, { consultant_id: CHIEF.id }, desk, db);
    expect(bill.visit_moved).toBe(false);
    expect(await stateOf(visit)).toEqual({
      choice: "consultant",
      status: "with_doctor",
      doctor: OTHER.id,
    });
  });

  test("13. another consultant on the bill moves the visit to them", async () => {
    const { visit } = await expected("BillOther", { doctor: OTHER });
    await checkIn(visit, OTHER, { type: "NEW_APPT" });
    const draft = await bills.openDraft(visit, desk, db);
    await changeBillConsultant(draft.id, { consultant_id: CONSULTANTS.beant.id }, desk, db);
    expect(await stateOf(visit)).toMatchObject({
      choice: "consultant",
      doctor: CONSULTANTS.beant.id,
    });
  });

  test("14. a floor reassign to the Chief changes the journey", async () => {
    const { visit } = await expected("Reassign", { doctor: OTHER });
    await checkIn(visit, OTHER, { type: "NEW_APPT" });
    await reassignConsultant(visit, CHIEF.id, desk, db);
    expect(await stateOf(visit)).toMatchObject({ choice: "chief", doctor: CHIEF.id });
  });

  test("15. on the check-in screen, picking the Chief says so and checks in to the Chief", async ({
    page,
  }) => {
    const { visit } = await expected("Screen", { walkIn: true });
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    await page
      .locator(".ar-row")
      .filter({ hasText: `P4 Screen ${tag}` })
      .getByRole("button", { name: "Arrived", exact: true })
      .click();
    const panel = page.getByRole("dialog", { name: "Check in" });
    await panel.getByRole("button", { name: /^Walk-in New/ }).click();
    const consultant = panel.getByRole("combobox", { name: "Consultant", exact: true });
    const note = panel.getByText("Chief Endocrinologist station");
    await consultant.selectOption(String(OTHER.id));
    await expect(note).toHaveCount(0);
    await consultant.selectOption(String(CHIEF.id));
    await expect(note).toBeVisible();
    await panel.getByRole("button", { name: /^Check in( only — bill later)?$/ }).click();
    await expect
      .poll(() => stateOf(visit))
      .toEqual({ choice: "chief", status: "checked_in", doctor: CHIEF.id });
  });

  for (const [n, pick, choice] of [
    ["16", null, "chief"],
    ["17", "Both", "both"],
  ])
    test(`${n}. a walk-in given to the Chief starts on Chief only and checks in as ${choice}`, async ({
      page,
    }) => {
      const { visit } = await expected(`Pick${n}`, { walkIn: true });
      await loginAs(page, "reception");
      await gotoReady(page, "/giniflow/station/reception", () =>
        page.getByRole("tab", { name: /^Arrivals/ }),
      );
      await page
        .locator(".ar-row")
        .filter({ hasText: `P4 Pick${n} ${tag}` })
        .getByRole("button", { name: "Arrived", exact: true })
        .click();
      const panel = page.getByRole("dialog", { name: "Check in" });
      await panel.getByRole("button", { name: /^Walk-in New/ }).click();
      const consultant = panel.getByRole("combobox", { name: "Consultant", exact: true });
      const chiefOnly = panel.getByRole("radio", { name: "Chief Consultant Only" });
      const both = panel.getByRole("radio", { name: "Both", exact: true });
      await consultant.selectOption(String(OTHER.id));
      await expect(chiefOnly).toHaveCount(0);
      await consultant.selectOption(String(CHIEF.id));
      await expect(chiefOnly).toBeChecked();
      await expect(both).not.toBeChecked();
      if (pick) {
        await both.click();
        await page.getByRole("button", { name: `Change to ${pick}` }).click();
        await expect(both).toBeChecked();
        await expect(consultant.first()).toHaveValue(String(CHIEF.id));
      }
      await panel.getByRole("button", { name: /^Check in( only — bill later)?$/ }).click();
      await expect
        .poll(() => stateOf(visit))
        .toEqual({ choice, status: "checked_in", doctor: CHIEF.id });
    });
});
