import { one, query } from "../../helpers/db.mjs";
import { desk, discountCode, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  db,
  draftWith,
  dropShifts,
  openDeskShift,
  prepareCategory,
  refundApproved,
} from "../phase4b/p4b-refunds.mjs";

const bills = await import("../../../server/services/billing/bills.js");
const payments = await import("../../../server/services/billing/payments.js");

export const DAY1 = "2025-03-03";
export const DAY2 = "2025-03-04";
export const WINDOW = { from: DAY1, to: DAY2 };
const at = (day, time) => `${day} ${time}:00+05:30`;

async function addItem(ids, code, name, price, kind = "other") {
  const catalog =
    kind === "test"
      ? (
          await one(
            `INSERT INTO giniflow_test_catalog (test_name, price, category)
             VALUES ($1, $2, 'machine') RETURNING id`,
            [`P4 ${name} ${ids.tag}`, price],
          )
        ).id
      : null;
  return (
    await one(
      `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, test_catalog_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [`P4-${code}-${ids.tag}`, `${name} ${ids.tag}`, ids.subgroup, price, kind, catalog],
    )
  ).id;
}

async function moveTo(day, bill) {
  await query(`UPDATE bills SET bill_date = $2::date WHERE id = $1`, [bill.id, day]);
  await query(`UPDATE payments SET received_at = $2::timestamptz WHERE bill_id = $1`, [
    bill.id,
    at(day, "11:00"),
  ]);
}

async function settle(draft, pay, day) {
  let version = draft.version;
  if (pay.length) {
    version = (await payments.takePayments(draft.id, { version, payments: pay }, desk, db)).version;
  }
  const final = await bills.finaliseBill(draft.id, { version, pay_later: true }, desk, db);
  await moveTo(day, final);
  return bills.readBill(final.id, db);
}

export async function seedSheet() {
  const tag = newTag();
  const ids = await setUp(tag);
  await prepareCategory(ids);
  ids.code = `PS${tag}`.toUpperCase();
  await discountCode(ids, ids.code, { value: 10, service_item_ids: [ids.brace] });
  await openDeskShift(0);
  ids.vpt = await addItem(ids, "VPT", "VPT", 300, "test");
  ids.xray = await addItem(ids, "XR", "X-RAY CHEST", 350);
  ids.fee = await addItem(ids, "FEE", "Dr.Bhansali Additional Fees.", 500);
  ids.combo = await addItem(ids, "COMBO", "ABI/VPT/FUNDUS PACKAGE", 800);
  const lines = (...items) => items.map((item) => ({ item }));
  const made = {};

  const { bill: first } = await draftWith(
    ids,
    "SheetA",
    lines(ids.hba1c, ids.abi, ids.vpt, ids.xray, ids.fee, ids.brace),
    { codes: [ids.code] },
  );
  made.a = await settle(
    first,
    [
      { mode: "cash", amount: 1000 },
      { mode: "upi", upi_app: "bharatpe", amount: 520, reference: `U-${tag}` },
    ],
    DAY1,
  );
  const second = await bills.openDraft(first.visit_id, desk, db);
  const lined = await bills.addLine(second.id, { item_id: ids.combo }, desk, db);
  made.b = await settle(await bills.readBill(lined.id ?? second.id, db), [], DAY1);

  await query(
    `UPDATE giniflow_visits SET visit_date = $2::date, current_status = 'exited' WHERE id = $1`,
    [first.visit_id, DAY1],
  );
  for (const [status, time] of [
    ["checked_in", "09:10"],
    ["exited", "12:45"],
  ]) {
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, occurred_at) VALUES ($1, $2, $3)`,
      [first.visit_id, status, at(DAY1, time)],
    );
  }
  const order = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, sample_status, kind)
     VALUES ($1, 'reported', 'machine') RETURNING id`,
    [first.visit_id],
  );
  await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, 'ABI')`, [
    order.id,
  ]);
  await query(
    `INSERT INTO giniflow_tests_due_decisions (visit_id, patient_id, test_key, last_done, decision, station)
     VALUES ($1, $2, 'fundus', '2024-01-01', 'declined', 'doctor')`,
    [first.visit_id, first.patient_id],
  );

  const { bill: third } = await draftWith(ids, "SheetC", lines(ids.dressing));
  made.c = await settle(third, [{ mode: "cash", amount: 500 }], DAY1);
  made.note = (await refundApproved(made.c.id, "whole")).credit_note;
  await moveTo(DAY2, made.note);
  return { ids, made, tag };
}

export async function dropSheet({ ids }) {
  await tearDown(ids);
  await dropShifts();
}

export { db };
