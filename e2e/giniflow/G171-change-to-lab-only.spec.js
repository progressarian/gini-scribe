import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { chooseOption } from "../helpers/pickers.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { LAB_ONLY_DOCTOR, labOnlyPredicate } =
  await import("../../server/services/giniflow/labOnlyVisits.js");
const { checkInWithJourney } = await import("../../server/services/giniflow/journey.js");
const { changeToLabOnly } = await import("../../server/services/giniflow/labOnlyChange.js");
const { getArrivals } = await import("../../server/services/giniflow/receptionStation.js");
const { getMoQueue } = await import("../../server/services/giniflow/moStation.js");
const { getVitalsQueue } = await import("../../server/services/giniflow/vitalsStation.js");
const { consultantOptions, hospitalAdmin } =
  await import("../../server/services/billing/billConsultant.js");

const { addLine, finaliseBill, openDraft, setBillDiscount } =
  await import("../../server/services/billing/bills.js");

const tag = newTag();
let ids;
let madeAdmin = null;

const step = (catalogId, extra = {}) => ({ catalogId, name: catalogId, minutes: 5, ...extra });
const LAB_PLAN = ["lab_billing", "check_in", "blood_sample", "lab_processing_2", "report_upload"];
const CONSULT_PLAN = [
  step("billing"),
  step("vitals"),
  step("sd_consult", {
    staffId: String(CONSULTANTS.rahul.id),
    staffName: CONSULTANTS.rahul.name,
  }),
  step("rx_explain"),
  step("pharmacy"),
];

const admin = { actorId: USERS.admin.id, ip: desk.ip, role: "admin" };

const refusal = (promise) => promise.then(() => null).catch((error) => error);

async function arrived(label, doctorName, steps) {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE appointments SET doctor_id = NULL, doctor_name = $2 WHERE id = $1`, [
    made.appointment,
    doctorName,
  ]);
  await query(
    `UPDATE giniflow_visits SET current_status = 'booked', assigned_doctor_id = $2 WHERE id = $1`,
    [made.visit, doctorName === CONSULTANTS.rahul.name ? CONSULTANTS.rahul.id : null],
  );
  await checkInWithJourney(made.visit, { visitTypeId: null, steps, actorId: desk.actorId }, db);
  return made;
}

const labOnlyNow = async (visit) =>
  (
    await one(
      `SELECT ${labOnlyPredicate("v", "$2")} AS yes FROM giniflow_visits v WHERE v.id = $1`,
      [visit, LAB_ONLY_DOCTOR],
    )
  ).yes;

const moQueue = () => getMoQueue(ids.day);
const vitalsQueue = () => getVitalsQueue(ids.day);
const inQueue = async (queue, visit) => JSON.stringify(await queue()).includes(visit);

const onReception = async (visit) =>
  (await getArrivals(ids.day, "", new Date(), db)).onFloor.find((a) => a.visitId === visit);

const planOf = async (visit) =>
  (
    await query(
      `SELECT step_catalog_id AS id, status FROM giniflow_visit_steps
        WHERE visit_id = $1 ORDER BY step_order`,
      [visit],
    )
  ).rows;

test.describe.serial("G171 lab-only check-in and changing a consult visit to lab only", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    if (!(await hospitalAdmin(db)))
      madeAdmin = (
        await one(
          `INSERT INTO doctors (name, role, pin, is_active) VALUES ($1, 'consultant', 'x', TRUE)
           RETURNING id`,
          [LAB_ONLY_DOCTOR],
        )
      ).id;
  });

  test.afterAll(async () => {
    await tearDown(ids);
    if (madeAdmin) await query(`DELETE FROM doctors WHERE id = $1`, [madeAdmin]);
  });

  for (const [label, doctor] of [
    ["NoDoctor", null],
    ["Booked", CONSULTANTS.rahul.name],
  ])
    test(`1. Lab only at check-in stays out of the consult queues (${label})`, async () => {
      const { visit } = await arrived(
        label,
        doctor,
        LAB_PLAN.map((id) => step(id)),
      );
      expect(await labOnlyNow(visit)).toBe(true);
      expect(await inQueue(moQueue, visit)).toBe(false);
      expect(await inQueue(vitalsQueue, visit)).toBe(false);
      expect(await onReception(visit)).toMatchObject({
        samplesOnly: true,
        canBecomeLabOnly: false,
      });
      await query(
        `UPDATE giniflow_visit_steps SET status = 'done'
          WHERE visit_id = $1 AND step_catalog_id = 'blood_sample'`,
        [visit],
      );
      expect(await labOnlyNow(visit)).toBe(true);
    });

  test("2. an ordinary consult check-in is untouched and can be changed", async () => {
    const { visit } = await arrived("Consult", CONSULTANTS.rahul.name, CONSULT_PLAN);
    expect(await labOnlyNow(visit)).toBe(false);
    expect(await inQueue(moQueue, visit)).toBe(true);
    expect(await onReception(visit)).toMatchObject({ samplesOnly: false, canBecomeLabOnly: true });
  });

  test("3. changing after vitals moves the visit, its booking, its stops and its draft bill", async () => {
    const { visit, appointment } = await arrived("Mistake", CONSULTANTS.rahul.name, CONSULT_PLAN);
    await query(
      `UPDATE giniflow_visit_steps SET status = 'done'
        WHERE visit_id = $1 AND step_catalog_id = 'vitals'`,
      [visit],
    );
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [visit]);
    expect(await inQueue(moQueue, visit)).toBe(true);

    const changed = await changeToLabOnly(visit, desk, db);
    expect(changed).toMatchObject({ alreadyLabOnly: false, consultationBills: [] });

    expect(await labOnlyNow(visit)).toBe(true);
    expect(await inQueue(moQueue, visit)).toBe(false);
    expect(await planOf(visit)).toEqual([
      { id: "vitals", status: "done" },
      { id: "lab_billing", status: "pending" },
      { id: "check_in", status: "done" },
      { id: "blood_sample", status: "pending" },
      { id: "lab_processing_2", status: "pending" },
      { id: "report_upload", status: "pending" },
    ]);
    const booking = await one(
      `SELECT doctor_name, doctor_set_manually_at IS NOT NULL AS kept FROM appointments WHERE id = $1`,
      [appointment],
    );
    expect(booking).toEqual({ doctor_name: LAB_ONLY_DOCTOR, kept: true });
    const log = await one(
      `SELECT new_value, changed_by_id FROM appointment_change_log
        WHERE appointment_id = $1 AND field = 'doctor_name'`,
      [appointment],
    );
    expect(log).toEqual({ new_value: LAB_ONLY_DOCTOR, changed_by_id: desk.actorId });
    const samples = await hospitalAdmin(db);
    const { rows: drafts } = await query(
      `SELECT consultant_id FROM bills WHERE visit_id = $1 AND status = 'draft'`,
      [visit],
    );
    for (const draft of drafts) expect(draft.consultant_id).toBe(samples.id);

    expect(await changeToLabOnly(visit, desk, db)).toMatchObject({ alreadyLabOnly: true });
    expect(await planOf(visit)).toHaveLength(6);
  });

  test("4. refused once a doctor has seen them, or while a second doctor is booked", async () => {
    const seen = await arrived("Seen", CONSULTANTS.rahul.name, CONSULT_PLAN);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role) VALUES ($1, 'with_sd', 'mo_sd')`,
      [seen.visit],
    );
    await query(`UPDATE giniflow_visits SET current_status = 'rx_pending' WHERE id = $1`, [
      seen.visit,
    ]);
    const before = await planOf(seen.visit);
    expect((await refusal(changeToLabOnly(seen.visit, desk, db)))?.status).toBe(409);
    expect(await planOf(seen.visit)).toEqual(before);
    expect(await labOnlyNow(seen.visit)).toBe(false);

    const two = await arrived("TwoDoctors", CONSULTANTS.rahul.name, CONSULT_PLAN);
    const { rows } = await query(
      `INSERT INTO appointments (patient_id, appointment_date, doctor_name, status)
       SELECT patient_id, appointment_date, $2, 'scheduled' FROM appointments WHERE id = $1
       RETURNING id`,
      [two.appointment, CONSULTANTS.banshali.name],
    );
    expect((await refusal(changeToLabOnly(two.visit, desk, db)))?.status).toBe(409);
    await query(`DELETE FROM appointments WHERE id = $1`, [rows[0].id]);
  });

  test("5. reception changes the visit from the arrivals list", async ({ page }) => {
    const { visit } = await arrived("Button", CONSULTANTS.rahul.name, CONSULT_PLAN);
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    const row = page.locator(".ar-row").filter({ hasText: `P4 Button ${tag}` });
    await row.getByRole("button", { name: "Change to lab only" }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Change this visit to lab only?" });
    await expect(dialog).toContainText(`P4 Button ${tag}`);
    await dialog.getByRole("button", { name: "Change to lab only" }).click();
    await expect(dialog).toBeHidden();
    await expect(row.getByRole("button", { name: "Change to lab only" })).toHaveCount(0);
    expect(await labOnlyNow(visit)).toBe(true);
  });

  test("6. choosing Hospital Admin on the bill moves the visit too", async ({ page }) => {
    const { visit } = await arrived("Bill", CONSULTANTS.rahul.name, CONSULT_PLAN);
    const bill = await openDraft(visit, desk, db);
    expect((await consultantOptions(bill.id, db)).can_become_lab_only).toBe(true);

    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/billing", () =>
      page.getByRole("searchbox", { name: "Search today's patients" }),
    );
    await page.getByRole("searchbox", { name: "Search today's patients" }).fill(`Bill ${tag}`);
    await page
      .getByRole("complementary", { name: "Today's patients" })
      .getByRole("button", { name: `P4 Bill ${tag}` })
      .click();
    await chooseOption(
      page.getByRole("button", { name: /^Consultant/ }),
      "Hospital Admin (tests only)",
    );
    await expect(
      page.getByRole("checkbox", { name: /Also change today's visit to lab only/ }),
    ).toBeChecked();
    await page.getByRole("button", { name: "Change consultant" }).click();
    await expect.poll(() => labOnlyNow(visit)).toBe(true);
    await expect(page.getByRole("checkbox", { name: /Also change today's visit/ })).toHaveCount(0);

    expect((await consultantOptions(bill.id, db)).can_become_lab_only).toBe(false);
    const samples = await hospitalAdmin(db);
    const saved = await one(`SELECT consultant_id FROM bills WHERE id = $1`, [bill.id]);
    expect(saved.consultant_id).toBe(samples.id);
  });

  test("7. a test already paid for is at the lab once, before and after the visit is changed", async () => {
    const { visit } = await arrived("Paid", CONSULTANTS.rahul.name, CONSULT_PLAN);
    const bill = await openDraft(visit, desk, db);
    const item = await one(
      `SELECT i.id FROM service_items i JOIN giniflow_test_catalog t ON t.id = i.test_catalog_id
        WHERE i.is_active AND t.category = 'lab' AND NOT i.is_outsourced ORDER BY i.id LIMIT 1`,
    );
    await addLine(bill.id, { item_id: item.id }, desk, db);
    const waived = await setBillDiscount(
      bill.id,
      { kind: "percent", value: 100, reason: "staff" },
      admin,
      db,
    );
    const final = await finaliseBill(bill.id, { version: waived.version }, admin, db);
    expect(final).toMatchObject({ status: "final" });
    const orders = () =>
      query(`SELECT payment_status, sample_status FROM giniflow_lab_orders WHERE visit_id = $1`, [
        visit,
      ]);
    expect((await orders()).rows).toHaveLength(1);
    await changeToLabOnly(visit, desk, db);
    const { rows } = await orders();
    expect(rows).toHaveLength(1);
    expect(rows[0].payment_status).toBe("paid");
  });
});
