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
  payRule,
  setUp,
  subCategory,
  tearDown,
} from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { checkInWithJourney } = await import("../../server/services/giniflow/journey.js");
const { cancelTest } = await import("../../server/services/giniflow/testCancel.js");
const { orderPaidLabTests } = await import("../../server/services/billing/billedLabOrders.js");
const { releaseTestOrders } = await import("../../server/services/billing/payments.js");
const { getMachineQueue } = await import("../../server/services/giniflow/machineStation.js");
const { clearMachineCache } = await import("../../server/services/giniflow/machineCatalog.js");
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

async function booked(label) {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE appointments SET doctor_id = NULL, doctor_name = $2 WHERE id = $1`, [
    made.appointment,
    CONSULTANTS.rahul.name,
  ]);
  await query(
    `UPDATE giniflow_visits SET current_status = 'booked', assigned_doctor_id = $2 WHERE id = $1`,
    [made.visit, CONSULTANTS.rahul.id],
  );
  return made.visit;
}

const checkIn = (visit) =>
  checkInWithJourney(visit, { visitTypeId: null, steps: PLAN, actorId: desk.actorId }, db);

async function arrived(label) {
  const visit = await booked(label);
  await checkIn(visit);
  return visit;
}

async function finalBill(visit, itemIds, { pay = true } = {}) {
  const draft = await bills.openDraft(visit, desk, db);
  let current = pay ? draft : await bills.setCategory(draft.id, { category: ids.later }, desk, db);
  for (const item_id of itemIds) current = await bills.addLine(draft.id, { item_id }, desk, db);
  if (pay)
    current = await payments.takePayments(
      draft.id,
      { version: current.version, mode: "cash", amount: current.totals.payable / 100 },
      desk,
      db,
    );
  return bills.finaliseBill(draft.id, { version: current.version, pay_later: !pay }, desk, db);
}

const ordersOf = async (visit) =>
  (
    await query(
      `SELECT o.id, o.payment_status, o.sample_status, o.amount_total::float AS total,
              o.amount_paid::float AS paid, o.internal_note AS note, t.test_name AS test
         FROM giniflow_lab_orders o JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1 AND o.kind = 'machine' ORDER BY t.test_name`,
      [visit],
    )
  ).rows;

const onStation = async (station, visit) =>
  JSON.stringify(await getMachineQueue(ids.day, null, db, { station })).includes(visit);

const PROCEDURES = {
  chest: ["RI035 X Ray Chest Lateral (one film)", 300],
  foot: ["X-RAY FOOT AP", 350],
  echo: ["RI001 2D echocardiography", 1500],
  vpt: ["VPT screening", 200],
  fundus: ["Fundus photo", 250],
  tmt: ["CI002 Treadmill Test (TMT)", 900],
  ecg: ["CI001 Electrocardiogram (ECG)", 150],
  combo: ["ABI,VPT,Fundus", 800],
};

test.describe.serial("G189 machine tests paid on a bill reach their station", () => {
  test.beforeAll(async () => {
    await query(
      `INSERT INTO flow_step_catalog
         (id, name, default_duration_min, station, assigned_role, display_order, machine, machine_station,
          machine_short_name, machine_full_name, order_test_name, bill_names, report_doc_types)
       VALUES ('x_ray', 'X-RAY', 15, 'Lab', 'lab_tech', 22, TRUE, 'xray', 'X-Ray', 'X-Ray', 'X-Ray',
               ARRAY['X-Ray', 'X-ray'], ARRAY['xray'])`,
    );
    clearMachineCache();
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
    ids.later = await subCategory(ids, "Later", { allow_pay_later: true });
    await payRule(ids, ids.later, { name: "later pays full", patient_pays: "full" });
    for (const [key, [name, price]] of Object.entries(PROCEDURES)) {
      items[key] = (
        await one(
          `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
           VALUES ($1, $2, $3, $4, 'procedure') RETURNING id`,
          [`P4-${key}-${tag}`, name, ids.subgroup, price],
        )
      ).id;
    }
    await closeOpenShifts();
    await shifts.openShift({ opening_cash: 0 }, desk, db);
  });

  test.afterAll(async () => {
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await tearDown(ids);
    await query(`DELETE FROM flow_step_catalog WHERE id = 'x_ray'`);
    clearMachineCache();
    await closeOpenShifts();
    await query(`DELETE FROM cash_shifts WHERE user_id = $1`, [USERS.reception.id]).catch(() => {});
  });

  test("1. a paid X-ray billed as a procedure shows on the X-ray station as paid", async () => {
    const visit = await arrived("Xray");
    await finalBill(visit, [items.chest]);
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      test: "X-Ray",
      payment_status: "paid",
      sample_status: "paid",
      total: 300,
      paid: 300,
    });
    expect(orders[0].note).toContain("RI035 X Ray Chest Lateral");
    expect(await onStation("xray", visit)).toBe(true);
    expect(await onStation("machine_room", visit)).toBe(false);
  });

  test("2. each machine test goes to its own station", async () => {
    const visit = await arrived("Every");
    await finalBill(visit, [
      ids.abi,
      items.vpt,
      items.fundus,
      items.tmt,
      items.ecg,
      items.echo,
      items.chest,
    ]);
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(7);
    expect(orders.every((o) => o.payment_status === "paid" && o.paid === o.total)).toBe(true);
    for (const station of ["machine_room", "echo", "xray"])
      expect(await onStation(station, visit)).toBe(true);
  });

  test("3. a combined item raises one order per machine and charges once", async () => {
    const visit = await arrived("Combo");
    await finalBill(visit, [items.combo]);
    const orders = await ordersOf(visit);
    expect(orders.map((o) => o.test).sort()).toEqual(["ABI", "Fundus", "VPT"]);
    expect(orders.every((o) => o.payment_status === "paid")).toBe(true);
    expect(orders.reduce((sum, o) => sum + o.paid, 0)).toBe(800);
  });

  test("4. two X-rays on one bill share one paid order naming both", async () => {
    const visit = await arrived("Two");
    await finalBill(visit, [items.chest, items.foot]);
    const orders = await ordersOf(visit);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ total: 650, paid: 650, payment_status: "paid" });
    expect(orders[0].note).toContain("X-RAY FOOT AP");
  });

  test("5. a second run raises nothing more", async () => {
    const visit = await arrived("Again");
    await finalBill(visit, [items.chest]);
    await orderPaidLabTests(visit, desk, db);
    expect(await ordersOf(visit)).toHaveLength(1);
  });

  test("6. an unpaid bill raises nothing", async () => {
    const visit = await arrived("Unpaid");
    await finalBill(visit, [items.chest], { pay: false });
    expect(await ordersOf(visit)).toHaveLength(0);
  });

  test("7. a bill paid before check-in is sent when the patient arrives", async () => {
    const visit = await booked("Early");
    await finalBill(visit, [items.chest]);
    expect(await ordersOf(visit)).toHaveLength(0);
    await checkIn(visit);
    expect((await ordersOf(visit)).map((o) => o.payment_status)).toEqual(["paid"]);
  });

  test("8. a test cancelled on the floor is not raised again", async () => {
    const visit = await arrived("Cancelled");
    await finalBill(visit, [items.chest]);
    const [order] = await ordersOf(visit);
    await cancelTest(
      {
        visitId: visit,
        target: { orderId: order.id },
        reason: "patient_declined",
        source: "reception",
        actorId: USERS.reception.id,
        actorRole: "reception",
      },
      db,
    );
    await orderPaidLabTests(visit, desk, db);
    expect(await ordersOf(visit)).toHaveLength(0);
  });

  test("9. releasing the bill's money closes the payment gate again", async () => {
    const visit = await arrived("Released");
    const bill = await finalBill(visit, [items.chest]);
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await releaseTestOrders(client, bill, desk);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    expect((await ordersOf(visit))[0]).toMatchObject({ payment_status: "pending", paid: 0 });
  });

  test("10. an ordinary procedure raises no machine order", async () => {
    const visit = await arrived("Brace");
    await finalBill(visit, [ids.brace]);
    expect(await ordersOf(visit)).toHaveLength(0);
  });

  test("11. bills from an earlier day are left alone", async () => {
    const visit = await arrived("Old");
    await finalBill(visit, [items.chest], { pay: false });
    await query(
      `UPDATE bills SET pay_later = FALSE, paid_amount = patient_payable
                  WHERE visit_id = $1`,
      [visit],
    );
    await query(`UPDATE giniflow_visits SET visit_date = visit_date - 1 WHERE id = $1`, [visit]);
    await orderPaidLabTests(visit, desk, db);
    expect(await ordersOf(visit)).toHaveLength(0);
  });
});
