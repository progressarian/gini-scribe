import pool from "../../config/db.js";
import { canBecomeLabOnly, changeToLabOnlyIn } from "../giniflow/labOnlyChange.js";
import { seeBothIn } from "../giniflow/consultChoice.js";
import { moveVisitToConsultantIn } from "../giniflow/reassign.js";
import { paidForOtherSide, syncConsultsSafely } from "../giniflow/visitConsults.js";
import { hospitalAdmin } from "./billConsultant.js";
import { showToPaidDoctors } from "./billedConsult.js";
import { saveEdit } from "./billEdit.js";
import { announceRequest } from "./billingRequests.js";
import {
  addLine,
  consultantFromLines,
  consultantsOnBill,
  removeLine,
  setConsultant,
} from "./bills.js";
import { closeChangeBilledIn } from "./consultantChange.js";
import { inTransaction } from "./transaction.js";

async function lockVisitOfBill(client, billId) {
  await client.query(
    `SELECT v.id FROM giniflow_visits v JOIN bills b ON b.visit_id = v.id
      WHERE b.id::text = $1 FOR NO KEY UPDATE OF v`,
    [String(billId)],
  );
}

async function visitFollowsBill(client, bill, consultantId, ctx) {
  const visitId = bill.visit_id;
  if (consultantId !== (await hospitalAdmin(client))?.id) {
    if (await paidForOtherSide(client, { visitId, doctorId: consultantId, billId: bill.id }))
      return { visit_moved: false, visit_lab_only: false, visit_adds_doctor: true };
    const moved = await moveVisitToConsultantIn(client, visitId, consultantId, ctx);
    await closeChangeBilledIn(client, visitId, consultantId, ctx);
    return { visit_moved: moved, visit_lab_only: false };
  }
  const labOnly = await canBecomeLabOnly(client, visitId);
  if (labOnly) await changeToLabOnlyIn(client, visitId, ctx);
  return { visit_moved: false, visit_lab_only: labOnly };
}

const STAYS = { visit_moved: false, visit_lab_only: false, visit_both: false };

async function visitSeesBoth(client, bill, ctx) {
  const [first, ...others] = await consultantsOnBill(client, bill.id);
  const second = first?.is_chief && others.find((doctor) => !doctor.is_chief);
  if (!second || bill.consultant?.id !== first.id) return false;
  return seeBothIn(client, bill.visit_id, second, { actorId: ctx?.actorId ?? null });
}

async function changeLines(billId, ctx, db, change) {
  const bill = await inTransaction(async (client) => {
    await lockVisitOfBill(client, billId);
    const doctors = async () =>
      (await consultantsOnBill(client, billId)).map((doctor) => doctor.id).join();
    const before = await doctors();
    const changed = await change(client);
    if ((await doctors()) === before) return changed;
    const picked = (await consultantFromLines(client, billId, ctx)) ?? changed;
    if (!picked.visit_id || picked.editing || !picked.consultant || picked.consultant.tests_only)
      return { ...changed, ...picked };
    const visit = await visitFollowsBill(client, picked, picked.consultant.id, {
      ...ctx,
      feesOnBill: true,
    });
    const both = await visitSeesBoth(client, picked, ctx);
    return { ...changed, ...picked, ...visit, visit_both: both };
  }, db);
  return syncMoved(bill, db);
}

const isConsultationItem = async (db, itemId) => {
  const { rows } = await db.query(
    `SELECT 1 FROM service_items WHERE id::text = $1 AND kind = 'consultation'`,
    [String(itemId ?? "")],
  );
  return rows.length > 0;
};

const isConsultationLine = async (db, lineId) => {
  const { rows } = await db.query(
    `SELECT 1 FROM bill_lines l JOIN service_items i ON i.id = l.service_item_id
      WHERE l.id::text = $1 AND i.kind = 'consultation'`,
    [String(lineId ?? "")],
  );
  return rows.length > 0;
};

export async function addBillLine(billId, input, ctx, db = pool) {
  const add = (on) => addLine(billId, input, ctx, on);
  return (await isConsultationItem(db, input?.item_id))
    ? changeLines(billId, ctx, db, add)
    : add(db);
}

export async function removeBillLine(billId, lineId, input, ctx, db = pool) {
  const remove = (on) => removeLine(billId, lineId, input, ctx, on);
  return (await isConsultationLine(db, lineId)) ? changeLines(billId, ctx, db, remove) : remove(db);
}

async function syncMoved(bill, db) {
  if (bill.visit_moved || bill.visit_lab_only || bill.visit_both)
    await syncConsultsSafely({ visitId: bill.visit_id }, db);
  return bill;
}

export async function changeBillConsultant(billId, input, ctx, db = pool) {
  const bill = await inTransaction(async (client) => {
    await lockVisitOfBill(client, billId);
    const changed = await setConsultant(billId, input, ctx, client);
    const follows = changed.visit_id && !changed.editing && !changed.consultant?.tests_only;
    const visit = follows
      ? await visitFollowsBill(client, changed, Number(input.consultant_id), ctx)
      : STAYS;
    return { ...changed, ...visit };
  }, db);
  return syncMoved(bill, db);
}

export async function saveBillEdit(billId, input, ctx, db = pool) {
  const bill = await inTransaction(async (client) => {
    await lockVisitOfBill(client, billId);
    const { consultant_changed_to: consultantId, ...saved } = await saveEdit(
      billId,
      input,
      ctx,
      client,
    );
    const feesOnBill = (await consultantsOnBill(client, billId)).length > 1;
    const visit =
      consultantId && saved.visit_id
        ? await visitFollowsBill(client, saved, consultantId, { ...ctx, feesOnBill })
        : STAYS;
    const sentToBoth = saved.visit_id ? await visitSeesBoth(client, saved, ctx) : false;
    const both = (await showToPaidDoctors(client, saved, ctx)) || sentToBoth;
    return { ...saved, ...visit, visit_both: both };
  }, db);
  await announceRequest("created", bill.refund_request?.id, db);
  return syncMoved(bill, db);
}
