import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";
import {
  autoConsultation,
  desk,
  extraVisit,
  newTag,
  setUp,
  tearDown,
} from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { checkInWithJourney, getJourney } =
  await import("../../server/services/giniflow/journey.js");
const bills = await import("../../server/services/billing/bills.js");
const payments = await import("../../server/services/billing/payments.js");
const shifts = await import("../../server/services/billing/cashShifts.js");

const tag = newTag();
const items = {};
let ids;
let autoBefore;

const PLAN = ["billing", "vitals", "sd_consult", "rx_explain", "pharmacy"].map((catalogId) => ({
  catalogId,
  name: catalogId,
  minutes: 5,
  ...(catalogId === "sd_consult"
    ? { staffId: String(CONSULTANTS.rahul.id), staffName: CONSULTANTS.rahul.name }
    : {}),
}));

const closeOpenShifts = () =>
  query(
    `UPDATE cash_shifts
        SET closed_at = NOW(), expected_cash = opening_cash, counted_cash = opening_cash,
            difference = 0
      WHERE closed_at IS NULL AND user_id = $1`,
    [USERS.reception.id],
  );

async function arrived(label, { seenDoctor = true } = {}) {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE appointments SET doctor_id = NULL, doctor_name = $2 WHERE id = $1`, [
    made.appointment,
    CONSULTANTS.rahul.name,
  ]);
  await query(
    `UPDATE giniflow_visits SET current_status = 'booked', assigned_doctor_id = $2 WHERE id = $1`,
    [made.visit, CONSULTANTS.rahul.id],
  );
  await checkInWithJourney(
    made.visit,
    { visitTypeId: null, steps: PLAN, actorId: desk.actorId },
    db,
  );
  if (seenDoctor) {
    await query(`UPDATE giniflow_visits SET current_status = 'pharmacy_pending' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `UPDATE giniflow_visit_steps SET status = 'done', completed_at = NOW()
        WHERE visit_id = $1 AND step_catalog_id <> 'pharmacy'`,
      [made.visit],
    );
  }
  return made.visit;
}

async function payFor(visit, itemIds) {
  const draft = await bills.openDraft(visit, desk, db);
  let current = draft;
  for (const item_id of itemIds) current = await bills.addLine(draft.id, { item_id }, desk, db);
  current = await payments.takePayments(
    draft.id,
    { version: current.version, mode: "cash", amount: current.totals.payable / 100 },
    desk,
    db,
  );
  return bills.finaliseBill(draft.id, { version: current.version }, desk, db);
}

const stops = async (visit) =>
  (await getJourney(visit, db)).steps.map((s) => `${s.catalogId}:${s.status}`);

const SEEN = ["billing:done", "vitals:done", "sd_consult:done", "rx_explain:done"];

test.describe.serial("G191 tests the patient agrees to later join the journey", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
    items.vpt = (
      await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
         VALUES ($1, 'VPT screening', $2, 200, 'procedure') RETURNING id`,
        [`P4-VPT-${tag}`, ids.subgroup],
      )
    ).id;
    const lab = await one(
      `SELECT t.id FROM giniflow_test_catalog t
        WHERE t.category = 'lab' AND t.is_active
          AND NOT EXISTS (SELECT 1 FROM service_items i WHERE i.test_catalog_id = t.id)
        ORDER BY t.test_name LIMIT 1`,
    );
    items.blood = (
      await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, test_catalog_id)
         VALUES ($1, $2, $3, 300, 'test', $4) RETURNING id`,
        [`P4-LAB-${tag}`, `Blood ${tag}`, ids.subgroup, lab.id],
      )
    ).id;
    await closeOpenShifts();
    await shifts.openShift({ opening_cash: 0 }, desk, db);
  });

  test.afterAll(async () => {
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await tearDown(ids);
    await closeOpenShifts();
    await query(`DELETE FROM cash_shifts WHERE user_id = $1`, [USERS.reception.id]).catch(() => {});
  });

  test("1. paid machine tests go after the finished steps, before the pharmacy", async () => {
    const visit = await arrived("Machines");
    await payFor(visit, [ids.abi, items.vpt]);
    expect(await stops(visit)).toEqual([...SEEN, "abi:pending", "vpt:pending", "pharmacy:pending"]);
  });

  test("2. a paid blood test adds its billing and sample steps there too", async () => {
    const visit = await arrived("Blood");
    await payFor(visit, [items.blood]);
    expect(await stops(visit)).toEqual([
      ...SEEN,
      "lab_billing:done",
      "blood_sample:pending",
      "pharmacy:pending",
    ]);
  });

  test("3. a skipped step reopens and moves after the finished steps", async () => {
    const visit = await arrived("Skipped");
    await query(
      `UPDATE giniflow_visit_steps SET step_order = step_order + 1
        WHERE visit_id = $1 AND step_catalog_id = 'pharmacy'`,
      [visit],
    );
    await query(
      `INSERT INTO giniflow_visit_steps (visit_id, step_order, step_catalog_id, step_name, status)
       VALUES ($1, 0, 'abi', 'ABI Test', 'skipped')`,
      [visit],
    );
    await payFor(visit, [ids.abi]);
    expect(await stops(visit)).toEqual([...SEEN, "abi:pending", "pharmacy:pending"]);
  });

  test("4. before the doctor, a paid test is still done before the consultation", async () => {
    const visit = await arrived("Early", { seenDoctor: false });
    await payFor(visit, [ids.abi]);
    const names = (await stops(visit)).map((s) => s.split(":")[0]);
    expect(names.indexOf("abi")).toBeLessThan(names.indexOf("sd_consult"));
    expect(names.filter((n) => n === "abi")).toHaveLength(1);
  });

  test("5. settling the same bill again adds nothing more", async () => {
    const visit = await arrived("Twice");
    await payFor(visit, [ids.abi]);
    const before = await stops(visit);
    const { orderPaidLabTests } = await import("../../server/services/billing/billedLabOrders.js");
    await orderPaidLabTests(visit, desk, db);
    expect(await stops(visit)).toEqual(before);
  });
});
