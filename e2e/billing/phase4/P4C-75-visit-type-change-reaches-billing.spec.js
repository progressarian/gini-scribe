import { test, expect } from "@playwright/test";
import { one, query } from "../../helpers/db.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { checkInWithJourney, defaultPlan, ensurePlan } =
  await import("../../../server/services/giniflow/journey.js");
const { changeVisitType } = await import("../../../server/services/giniflow/journeyEdit.js");
const { visitConsultationType } = await import("../../../server/services/billing/serviceItems.js");

const tag = newTag();
const actorId = USERS.reception.id;
let ids;

const bookedType = async (appointment) =>
  (await one(`SELECT visit_type FROM appointments WHERE id = $1`, [appointment])).visit_type;
const changes = async (appointment) =>
  (
    await query(
      `SELECT old_value, new_value, changed_by_id FROM appointment_change_log
        WHERE appointment_id = $1 AND field = 'visit_type' ORDER BY id`,
      [appointment],
    )
  ).rows;

async function onFloor(label, visitType, typeId) {
  const made = await extraVisit(ids, label, { visitType, healthray: false });
  await query(
    `UPDATE giniflow_visits SET current_status = 'checked_in', visit_type_id = $2 WHERE id = $1`,
    [made.visit, typeId],
  );
  await ensurePlan(made.visit);
  return made;
}

test.describe("P4C-75 the visit type reception picks reaches billing", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });
  test.afterAll(() => tearDown(ids));

  test("1. Follow Up changed to New and back updates the booking and its history", async () => {
    const { visit, appointment } = await onFloor("C75Change", "Follow-Up", "FU_APPT");
    await changeVisitType(visit, { visitTypeId: "NEW_APPT", actorId });
    expect(await bookedType(appointment)).toBe("New Patient");
    expect(await visitConsultationType(visit)).toBe("New");
    await changeVisitType(visit, { visitTypeId: "FU_APPT", actorId });
    expect(await bookedType(appointment)).toBe("Follow-Up");
    expect(await visitConsultationType(visit)).toBe("Follow Up");
    expect(await changes(appointment)).toEqual([
      { old_value: "Follow-Up", new_value: "New Patient", changed_by_id: actorId },
      { old_value: "New Patient", new_value: "Follow-Up", changed_by_id: actorId },
    ]);
  });

  test("2. a change that keeps the billing type leaves the booking alone", async () => {
    const { visit, appointment } = await onFloor("C75Same", "OPD", "FU_APPT");
    await changeVisitType(visit, { visitTypeId: "FU_APPT_TESTS", actorId });
    expect(await bookedType(appointment)).toBe("OPD");
    expect(await changes(appointment)).toEqual([]);
  });

  test("3. a tests type keeps an Investigation booking as it is", async () => {
    const { visit, appointment } = await onFloor("C75Tests", "Investigation", "FU_APPT");
    await changeVisitType(visit, { visitTypeId: "FU_APPT_TESTS", actorId });
    expect(await bookedType(appointment)).toBe("Investigation");
  });

  test("4. the type picked at check-in updates the booking", async () => {
    const { visit, appointment } = await extraVisit(ids, "C75CheckIn", {
      visitType: "Follow-Up",
      healthray: false,
    });
    await query(`UPDATE giniflow_visits SET current_status = 'booked' WHERE id = $1`, [visit]);
    const steps = (await defaultPlan("NEW_APPT")).filter((s) => s.included);
    await checkInWithJourney(visit, { visitTypeId: "NEW_APPT", steps, actorId });
    expect(await bookedType(appointment)).toBe("New Patient");
    expect(await visitConsultationType(visit)).toBe("New");
  });
});
