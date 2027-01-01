import pool from "../../config/db.js";
import { billingVisitType } from "../../../shared/billingVisitType.js";
import { followUpWindowItem } from "./serviceItems.js";
import { collectiblePaise, paise } from "../../../shared/labPayment.js";
import { writeAudit } from "./audit.js";
import {
  addLineIn,
  billLabel,
  holdConsultation,
  openDraftIn,
  PAID_AT_RECEPTION_REASON,
  repriceBillIn,
  swapAutoConsultationIn,
} from "./bills.js";
import { addsConsultation, getSettings } from "./billingSettings.js";
import { linkLine, lockVisitOrders, SETTLED_AT_RECEPTION } from "./orderLinks.js";
import { EXTRA_TEST_SQL } from "./extraOrders.js";
import { settleTestOrders, UNCOVERED_SQL } from "./payments.js";
import { priceBill } from "./priceBill.js";
import { removedDoctor } from "./removedDoctors.js";
import { BOOKED_CHIEF_SQL } from "./billConsultant.js";
import { CONSULT_DONE_SQL } from "./consultDone.js";
import { catalogTestsFor, TEST_MATCHES_SQL } from "./testMatch.js";
import { httpError, inTransaction } from "./transaction.js";
import { lockVisit } from "../giniflow/visitGate.js";
import { masterRows } from "./masterCache.js";
import { auditFields } from "./common.js";
import { isLiveBillItem } from "../giniflow/patientBill.js";
import { announceRequest, raiseOrderRepeat } from "./billingRequests.js";

const ON_ANY_BILL = "bl.bill_id";

const FIRST_BILL_AT_SQL = (visitExpr) => `LEAST(
  (SELECT min(created_at) FROM bills WHERE visit_id = ${visitExpr}),
  (SELECT min((da.before ->> 'created_at')::timestamptz) FROM billing_audit da
    WHERE da.entity = 'bills' AND da.action = 'delete'
      AND da.before ->> 'visit_id' = ${visitExpr}::text))`;

const NOT_DISCARDED = (audit) =>
  `COALESCE((${audit}.after ->> 'discarded')::boolean, FALSE) = FALSE`;

const rupees = (amount) => (amount / 100).toFixed(2);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanUuid(value, label) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(text)) throw httpError(400, `Choose a valid ${label}`);
  return text.toLowerCase();
}

const nothing = (error) => ({
  ok: false,
  error: error.message,
  bill_id: null,
  added: [],
  not_priced: [],
  skipped: [],
});

function report(where, error) {
  console.error(`[billing] ${where}: ${error.message}`);
  return nothing(error);
}

export async function deskSettings(db = pool) {
  const settings = await getSettings(db);
  return {
    allow_pay_later: settings.allow_pay_later,
    max_codes_per_bill: settings.max_codes_per_bill,
    bill_footer: settings.bill_footer,
  };
}

async function visitFor(client, visitId) {
  const { rows } = await client.query(
    `SELECT v.id, v.patient_id, v.appointment_id, v.assigned_doctor_id,
            ${CONSULT_DONE_SQL("v")} AS consult_done,
            v.visit_date::text AS visit_date,
            a.visit_type,
            COALESCE(a.doctor_id,
                     (SELECT d.id FROM doctors d
                       WHERE lower(btrim(d.name)) = lower(btrim(a.doctor_name))
                       ORDER BY d.is_active IS NOT FALSE DESC, d.id LIMIT 1)) AS appointment_doctor_id,
            COALESCE(
              ${BOOKED_CHIEF_SQL("v")},
              (SELECT d.id FROM giniflow_visit_steps s
                 JOIN doctors d ON d.id::text = s.assigned_staff_id
                WHERE s.visit_id = v.id AND s.chain_status = 'with_doctor'
                  AND s.status NOT IN ('skipped', 'cancelled')
                ORDER BY COALESCE(d.is_chief, FALSE) DESC, s.step_catalog_id = 'sd_consult' DESC,
                         s.step_order
                LIMIT 1),
              (SELECT d.id FROM doctors d
                WHERE d.id = v.assigned_doctor_id AND d.chief_step
                  AND v.appointment_id IS NULL
                  AND EXISTS (SELECT 1 FROM giniflow_visit_steps s
                               WHERE s.visit_id = v.id AND s.chain_status = 'with_sd'
                                 AND s.status NOT IN ('skipped', 'cancelled')))
            ) AS journey_doctor_id,
            CASE WHEN vt.id IS NULL THEN NULL
                 WHEN vt.for_followup THEN 'Follow Up' ELSE 'New' END AS journey_visit_type,
            EXISTS (SELECT 1 FROM bills cb
                     WHERE cb.visit_id = v.id AND cb.status = 'draft'
                       AND cb.consultant_id IS NOT NULL) AS consultant_chosen
       FROM giniflow_visits v
       LEFT JOIN appointments a ON a.id = v.appointment_id
       LEFT JOIN flow_visit_types vt ON vt.id = v.visit_type_id
      WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) throw httpError(404, "That visit no longer exists");
  return rows[0];
}

const consultationVisitType = (visit) =>
  visit.appointment_id ? billingVisitType(visit.visit_type) : visit.journey_visit_type;

export async function consultationItem(client, visit) {
  const visitType = consultationVisitType(visit);
  if (!visitType || (!visit.appointment_id && !visit.journey_doctor_id)) return null;
  const doctorId =
    visit.journey_doctor_id ?? visit.appointment_doctor_id ?? visit.assigned_doctor_id ?? null;
  if (!doctorId) return null;
  const removed = await removedDoctor(doctorId, client);
  if (removed) return { removed };
  const window = await followUpWindowItem(
    { patientId: visit.patient_id, visitDate: visit.visit_date, doctorId },
    client,
  );
  if (window) return { ...window, chosen_doctor_id: doctorId };
  const rows = await masterRows(
    client,
    `SELECT id, name, doctor_id FROM service_items
      WHERE kind = 'consultation' AND is_active AND visit_type = $1 AND doctor_id = $2
        AND follow_up_within_days IS NULL
      ORDER BY id
      LIMIT 1`,
    [visitType, doctorId],
  );
  return rows[0] ? { ...rows[0], visit_type: visitType, chosen_doctor_id: doctorId } : null;
}

async function alreadyOnVisit(client, visitId, serviceItemId) {
  const { rows } = await client.query(
    `SELECT id FROM bill_lines WHERE visit_id = $1 AND service_item_id = $2 AND is_live LIMIT 1`,
    [visitId, serviceItemId],
  );
  return rows.length > 0;
}

export async function draftAtCheckIn(visitId, ctx, db = pool) {
  try {
    return await inTransaction(async (client) => {
      const visit = await visitFor(client, visitId);
      await holdConsultation(client, visit.id);
      const adds = await addsConsultation(client);
      const candidate = adds ? await consultationItem(client, visit) : null;
      const automatic =
        adds &&
        (candidate?.follow_up_within_days != null || (await consultationDue(client, visit)));
      const settled = automatic && (await consultationSettled(client, visit.id));
      const bill = await openDraftIn(client, visitId, ctx);
      const item = automatic ? candidate : null;
      if (item?.removed) {
        return {
          ok: true,
          bill_id: bill.id,
          consultation: null,
          added: [],
          not_priced: [],
          removed_doctor: item.removed,
        };
      }
      if (!item || settled || (await alreadyOnVisit(client, visitId, item.id))) {
        return { ok: true, bill_id: bill.id, consultation: null, added: [], not_priced: [] };
      }
      await addLineIn(
        client,
        bill,
        {
          item_id: item.id,
          source: "visit",
          doctor_id: item.doctor_id ?? item.chosen_doctor_id,
        },
        ctx,
      );
      return {
        ok: true,
        bill_id: bill.id,
        consultation: { item_id: item.id, name: item.name, visit_type: item.visit_type },
        added: [item.name],
        not_priced: [],
      };
    }, db);
  } catch (error) {
    return report(`no draft bill at check-in for visit ${visitId}`, error);
  }
}

export async function arrivalConsultationIn(client, visitId, ctx, journey = null) {
  const found = await visitFor(client, visitId);
  const visit = {
    ...found,
    ...(journey?.doctorId ? { journey_doctor_id: journey.doctorId } : {}),
    ...(journey?.visitType ? { journey_visit_type: journey.visitType } : {}),
  };
  await holdConsultation(client, visit.id);
  const item = await consultationItem(client, visit);
  if (!item || item.removed || (await consultationOnVisit(client, visit.id))) return null;
  const bill = await openDraftIn(client, visit.id, ctx);
  await addLineIn(
    client,
    bill,
    { item_id: item.id, source: "visit", doctor_id: item.doctor_id ?? item.chosen_doctor_id },
    ctx,
  );
  return { item_id: item.id, name: item.name };
}

async function consultationSettled(client, visitId) {
  const { rows } = await client.query(
    `SELECT 1 FROM bill_lines l
       JOIN service_items i ON i.id = l.service_item_id
       JOIN bills b ON b.id = l.bill_id
      WHERE l.visit_id = $1 AND l.is_live AND i.kind = 'consultation' AND b.status <> 'cancelled'
     UNION ALL
     SELECT 1 FROM bill_lines l JOIN bills b ON b.id = l.bill_id
      WHERE l.visit_id = $1 AND l.source = 'visit' AND b.status <> 'cancelled'
     UNION ALL
     SELECT 1 FROM billing_audit
      WHERE entity = 'bill_lines' AND action = 'delete'
        AND at >= ${FIRST_BILL_AT_SQL("$1")}
        AND before ->> 'visit_id' = $1::text AND before ->> 'source' = 'visit'
        AND ${NOT_DISCARDED("billing_audit")}
        AND NOT ${WITH_DELETED_DRAFT("billing_audit")}
        AND NOT EXISTS (SELECT 1 FROM bills b
                         WHERE b.id::text = before ->> 'bill_id' AND b.status = 'cancelled')
     LIMIT 1`,
    [visitId],
  );
  return rows.length > 0;
}

export async function consultationForDesk(visitId, ctx, db = pool) {
  try {
    return await inTransaction(async (client) => {
      const visit = await visitFor(client, cleanUuid(visitId, "visit"));
      if (!(await addsConsultation(client))) return { ok: true, added: [] };
      if (visit.consultant_chosen) return { ok: true, added: [] };
      await holdConsultation(client, visit.id);
      const item = await consultationItem(client, visit);
      if (item?.removed) return { ok: true, added: [], removed_doctor: item.removed };
      if (item?.doctor_id) {
        const swapped = await swapAutoConsultationIn(client, visit.id, item, ctx);
        if (swapped)
          return { ok: true, bill_id: swapped.bill.id, added: [item.name], replaced: true };
      }
      if (
        visit.appointment_id &&
        item?.follow_up_within_days == null &&
        !(await consultationDue(client, visit))
      ) {
        return { ok: true, added: [], waiting_for_consult: true };
      }
      if (
        !item ||
        (await consultationSettled(client, visit.id)) ||
        (await alreadyOnVisit(client, visit.id, item.id))
      ) {
        return { ok: true, added: [] };
      }
      const bill = await openDraftIn(client, visit.id, ctx);
      await addLineIn(
        client,
        bill,
        { item_id: item.id, source: "visit", doctor_id: item.doctor_id ?? item.chosen_doctor_id },
        ctx,
      );
      return { ok: true, bill_id: bill.id, added: [item.name] };
    }, db);
  } catch (error) {
    return report(`no consultation line at the counter for visit ${visitId}`, error);
  }
}

const NO_SUGGESTION = {
  shown: false,
  visit_type: null,
  suggested: null,
  choices: [],
  removed_doctor: null,
};

async function consultationDue(db, visit) {
  return visit.consult_done || (await healthrayBilledConsultation(db, visit));
}

async function healthrayBilledConsultation(db, visit) {
  const { rows } = await db.query(
    `SELECT items FROM giniflow_patient_bills
      WHERE patient_id = $1 AND bill_date = $2::date AND status = 'billed'`,
    [visit.patient_id, visit.visit_date],
  );
  return rows.some((row) =>
    (row.items || []).some((line) => line.category === "consultation" && isLiveBillItem(line)),
  );
}

async function consultationOnVisit(db, visitId) {
  const { rows } = await db.query(
    `SELECT 1 FROM bill_lines l
       JOIN service_items i ON i.id = l.service_item_id
       JOIN bills b ON b.id = l.bill_id
      WHERE l.visit_id = $1 AND l.is_live AND i.kind = 'consultation' AND b.status <> 'cancelled'
      LIMIT 1`,
    [visitId],
  );
  return rows.length > 0;
}

async function doctorConsultations(db, visitType) {
  const { rows } = await db.query(
    `SELECT i.id, i.name, i.doctor_id, d.name AS doctor_name
       FROM service_items i JOIN doctors d ON d.id = i.doctor_id
      WHERE i.kind = 'consultation' AND i.is_active AND i.visit_type = $1
        AND i.follow_up_within_days IS NULL AND d.is_active IS NOT FALSE
      ORDER BY d.name, i.id`,
    [visitType],
  );
  return rows;
}

async function doctorName(db, doctorId) {
  if (!doctorId) return null;
  const { rows } = await db.query(`SELECT name FROM doctors WHERE id = $1`, [doctorId]);
  return rows[0]?.name ?? null;
}

export async function suggestionPrice(db, bill, choice, role) {
  try {
    const priced = await priceBill(
      {
        patientId: bill.patient_id,
        ...(bill.appointment_id ? { appointmentId: bill.appointment_id } : {}),
        category: bill.scheme_code,
        date: bill.bill_date,
        role,
        lines: [{ item: choice.item_id, quantity: 1, doctorId: choice.doctor_id }],
      },
      db,
    );
    return priced.lines[0].patient_payable;
  } catch (error) {
    if (!error.status) throw error;
    return null;
  }
}

export async function consultationSuggestion(billId, ctx, db = pool) {
  const { rows } = await db.query(
    `SELECT id, visit_id, patient_id, appointment_id, scheme_code, bill_date, status, bill_type,
            consultant_id
       FROM bills WHERE id = $1`,
    [cleanUuid(billId, "bill")],
  );
  if (!rows.length) throw httpError(404, "That bill no longer exists");
  const bill = rows[0];
  if (
    bill.status !== "draft" ||
    bill.bill_type !== "invoice" ||
    !bill.visit_id ||
    bill.consultant_id
  ) {
    return NO_SUGGESTION;
  }
  const [visit, onVisit] = await Promise.all([
    visitFor(db, bill.visit_id),
    consultationOnVisit(db, bill.visit_id),
  ]);
  const visitType = consultationVisitType(visit);
  if (!visitType || onVisit) return NO_SUGGESTION;
  if (visit.appointment_id && !(await consultationDue(db, visit))) {
    return NO_SUGGESTION;
  }
  const booked = await consultationItem(db, visit);
  const suggested =
    booked && !booked.removed
      ? {
          item_id: booked.id,
          name: booked.name,
          doctor_id: booked.doctor_id ?? booked.chosen_doctor_id,
          doctor_name: await doctorName(db, booked.doctor_id ?? booked.chosen_doctor_id),
        }
      : null;
  const others = (await doctorConsultations(db, visitType))
    .filter((row) => row.id !== suggested?.item_id)
    .map((row) => ({
      item_id: row.id,
      name: row.name,
      doctor_id: row.doctor_id,
      doctor_name: row.doctor_name,
    }));
  const choices = [];
  for (const choice of suggested ? [suggested, ...others] : others) {
    choices.push({ ...choice, price: await suggestionPrice(db, bill, choice, ctx?.role) });
  }
  return {
    shown: true,
    visit_type: visitType,
    suggested: suggested ? choices[0] : null,
    choices,
    removed_doctor: booked?.removed ?? null,
  };
}

async function itemsForTests(client, testNames) {
  const { rows } = await client.query(
    `SELECT m.test_name, i.id, i.name
       FROM (${TEST_MATCHES_SQL("$1::text[]")}) m
       JOIN service_items i ON i.test_catalog_id = m.catalog_id AND i.is_active`,
    [testNames],
  );
  return new Map(rows.map((row) => [row.test_name, row]));
}

async function adoptUnlinkedLine(client, bill, itemId, labOrderId, ctx) {
  if (!labOrderId) return false;
  const { rows: found } = await client.query(
    `SELECT id, source FROM bill_lines
      WHERE bill_id = $1 AND service_item_id = $2 AND is_live AND lab_order_id IS NULL
        AND source IN ('lab_case', 'added')
      ORDER BY source = 'added', line_no
      LIMIT 1 FOR UPDATE`,
    [bill.id, itemId],
  );
  if (!found.length) return false;
  return linkLine(client, bill, found[0], labOrderId, ctx);
}

async function adoptPaidFinalLine(client, visitId, itemId, labOrderId, ctx) {
  if (!labOrderId) return null;
  const { rows: found } = await client.query(
    `SELECT l.id, l.source, b.id AS bill_id, b.bill_no, b.visit_id, b.status
       FROM bill_lines l JOIN bills b ON b.id = l.bill_id
      WHERE b.visit_id = $1 AND b.bill_type = 'invoice' AND b.status = 'final'
        AND (b.pay_later OR b.paid_amount >= b.patient_payable)
        AND l.service_item_id = $2 AND l.is_live AND l.lab_order_id IS NULL
        AND l.source IN ('lab_case', 'added')
        AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id)
        AND (l.source = 'added'
             OR b.finalised_at >= (SELECT o.created_at FROM giniflow_lab_orders o
                                    WHERE o.id::text = $3::text))
      ORDER BY b.finalised_at, l.line_no
      LIMIT 1 FOR UPDATE OF l, b`,
    [visitId, itemId, labOrderId],
  );
  if (!found.length) return null;
  const [line] = found;
  const bill = {
    id: line.bill_id,
    bill_no: line.bill_no,
    visit_id: line.visit_id,
    status: line.status,
  };
  return (await linkLine(client, bill, line, labOrderId, ctx)) ? bill : null;
}

async function paidBeforeOrder(client, visitId, itemId, labOrderId) {
  const { rows } = await client.query(
    `SELECT b.id AS bill_id, b.bill_no, d.name AS ordered_by,
            to_char(o.created_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS ordered_at
       FROM giniflow_lab_orders o
       JOIN bill_lines l ON l.visit_id = $1 AND l.service_item_id = $2 AND l.is_live
       JOIN bills b ON b.id = l.bill_id
       LEFT JOIN doctors d ON d.id = o.ordered_by
      WHERE o.id::text = $3::text AND b.bill_type = 'invoice' AND b.status = 'final'
        AND b.finalised_at < o.created_at
        AND l.lab_order_id IS DISTINCT FROM o.id
        AND NOT (l.lab_order_id IS NULL AND l.source = 'added')
        AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM bill_lines own
                         WHERE own.lab_order_id = o.id AND own.service_item_id = $2
                           AND own.is_live)
      ORDER BY b.finalised_at, l.line_no
      LIMIT 1`,
    [visitId, itemId, labOrderId],
  );
  return rows[0] ?? null;
}

const repeatReason = ({ ordered_by: by, ordered_at: at, bill_no: billNo }) =>
  `Ordered again${by ? ` by ${by}` : ""} at ${at} — already billed today on ${billNo}`;

async function orderIsForToday(client, labOrderId) {
  const { rows } = await client.query(
    `SELECT urgency FROM giniflow_lab_orders WHERE id::text = $1::text`,
    [labOrderId],
  );
  return !rows.length || rows[0].urgency === "today";
}

export async function linesForOrder(visitId, { labOrderId, testNames = [] } = {}, ctx, db = pool) {
  try {
    const asked = Array.isArray(testNames) ? testNames : [];
    const wanted = [...new Set(asked.filter((name) => typeof name === "string" && name.trim()))];
    if (!wanted.length) {
      return { ok: true, bill_id: null, added: [], not_priced: [], skipped: [], repeats: [] };
    }
    const raised = [];
    const result = await inTransaction(async (outer) => {
      if (labOrderId && !(await orderIsForToday(outer, labOrderId))) {
        return {
          ok: true,
          bill_id: null,
          added: [],
          not_priced: [],
          skipped: [],
          repeats: [],
          later: true,
        };
      }
      const items = await itemsForTests(outer, wanted);
      const added = [];
      const notPriced = [];
      const skipped = [];
      const repeats = [];
      let billId = null;
      const paidBills = new Map();
      for (const name of wanted) {
        const item = items.get(name);
        if (!item) {
          notPriced.push(name);
          continue;
        }
        const earlier = labOrderId
          ? await paidBeforeOrder(outer, visitId, item.id, labOrderId)
          : null;
        if (earlier) {
          const request = await raiseOrderRepeat(
            outer,
            {
              visitId,
              serviceItemId: item.id,
              labOrderId,
              billId: earlier.bill_id,
              reason: repeatReason(earlier),
            },
            ctx,
          );
          if (request) raised.push(request.id);
          repeats.push(name);
          continue;
        }
        try {
          const onDraft = await inTransaction(async (client) => {
            const paid = await adoptPaidFinalLine(client, visitId, item.id, labOrderId, ctx);
            if (paid) {
              paidBills.set(paid.id, paid);
              return false;
            }
            const bill = await openDraftIn(client, visitId, ctx);
            billId = bill.id;
            if (await adoptUnlinkedLine(client, bill, item.id, labOrderId, ctx)) return true;
            await addLineIn(
              client,
              bill,
              { item_id: item.id, source: "lab_order", lab_order_id: labOrderId },
              ctx,
            );
            return true;
          }, outer);
          if (onDraft) added.push(name);
        } catch (error) {
          if (error.code === "40P01") throw error;
          skipped.push({ test: name, message: error.message });
        }
      }
      for (const bill of paidBills.values()) await settleTestOrders(outer, bill, ctx);
      if (notPriced.length) {
        console.warn(`[billing] not priced on visit ${visitId}: ${notPriced.join(", ")}`);
      }
      if (skipped.length) {
        const why = skipped.map((entry) => `${entry.test} (${entry.message})`).join("; ");
        console.warn(`[billing] ordered tests not billed on visit ${visitId}: ${why}`);
      }
      return { ok: true, bill_id: billId, added, not_priced: notPriced, skipped, repeats };
    }, db);
    for (const id of raised) await announceRequest("created", id, db);
    return result;
  } catch (error) {
    if (error.code === "40P01") throw error;
    return report(`no bill lines for the tests ordered on visit ${visitId}`, error);
  }
}

const PENDING_ORDER_TESTS_SQL = `
  SELECT o.id AS order_id, array_agg(t.test_name ORDER BY t.test_name) AS tests
    FROM giniflow_lab_orders o
    JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
   WHERE o.visit_id = $1 AND o.urgency = 'today' AND t.status <> 'cancelled'
     AND NOT ${SETTLED_AT_RECEPTION} AND NOT ${EXTRA_TEST_SQL("t.id", "bl.visit_id = o.visit_id")}
     AND EXISTS (SELECT 1 FROM bills b
                  WHERE b.visit_id = o.visit_id AND b.bill_type = 'invoice' AND b.status = 'final'
                    AND (b.pay_later OR b.paid_amount >= b.patient_payable))
   GROUP BY o.id
   ORDER BY o.id`;

async function hasPendingOrderTests(db, visitId) {
  const { rows } = await db.query(`SELECT EXISTS (${PENDING_ORDER_TESTS_SQL}) AS pending`, [
    visitId,
  ]);
  return rows[0].pending;
}

export async function settleOrdersOnPaidBills(visitId, ctx, db = pool) {
  const raised = [];
  try {
    const id = cleanUuid(visitId, "visit");
    if (!(await hasPendingOrderTests(db, id))) return { ok: true, linked: [] };
    const result = await inTransaction(async (client) => {
      await lockVisitOrders(client, id);
      const { rows: orders } = await client.query(PENDING_ORDER_TESTS_SQL, [id]);
      if (!orders.length) return { ok: true, linked: [] };
      const items = await itemsForTests(client, [...new Set(orders.flatMap((o) => o.tests))]);
      const paidBills = new Map();
      const linked = [];
      for (const order of orders) {
        for (const name of order.tests) {
          const item = items.get(name);
          if (!item) continue;
          const earlier = await paidBeforeOrder(client, id, item.id, order.order_id);
          if (earlier) {
            const request = await raiseOrderRepeat(
              client,
              {
                visitId: id,
                serviceItemId: item.id,
                labOrderId: order.order_id,
                billId: earlier.bill_id,
                reason: repeatReason(earlier),
              },
              ctx,
            );
            if (request) raised.push(request.id);
            continue;
          }
          const paid = await adoptPaidFinalLine(client, id, item.id, order.order_id, ctx);
          if (!paid) continue;
          paidBills.set(paid.id, paid);
          linked.push({ order_id: order.order_id, test: name, bill_no: paid.bill_no });
        }
      }
      for (const bill of paidBills.values()) await settleTestOrders(client, bill, ctx);
      return { ok: true, linked };
    }, db);
    for (const requestId of raised) await announceRequest("created", requestId, db);
    return result;
  } catch (error) {
    if (error.code === "40P01") throw error;
    return report(`no paid-bill check for the orders on visit ${visitId}`, error);
  }
}

export async function orderedNotBilledForVisit(visitId, db = pool) {
  const { rows } = await db.query(
    `WITH ordered AS (
       SELECT DISTINCT t.test_name
         FROM giniflow_lab_orders o
         JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1 AND o.urgency = 'today' AND t.status <> 'cancelled'
          AND NOT ${SETTLED_AT_RECEPTION})
     SELECT DISTINCT ON (d.test_name) d.test_name, fb.bill_no, fb.due
       FROM ordered d
       JOIN (${TEST_MATCHES_SQL("ARRAY(SELECT test_name FROM ordered)")}) m
         ON m.test_name = d.test_name
       JOIN service_items i ON i.test_catalog_id = m.catalog_id AND i.is_active
       LEFT JOIN LATERAL (
         SELECT b.bill_no, GREATEST(b.patient_payable - b.paid_amount, 0) AS due
           FROM bill_lines l JOIN bills b ON b.id = l.bill_id
          WHERE l.visit_id = $1 AND l.service_item_id = i.id AND l.is_live
            AND b.status = 'final' AND b.bill_type = 'invoice'
          ORDER BY b.finalised_at
          LIMIT 1
       ) fb ON TRUE
      WHERE NOT EXISTS (SELECT 1 FROM bill_lines l JOIN bills b ON b.id = l.bill_id
                         WHERE l.visit_id = $1 AND l.service_item_id = i.id AND l.is_live
                           AND b.status = 'draft')
      ORDER BY d.test_name, fb.bill_no NULLS LAST`,
    [cleanUuid(visitId, "visit")],
  );
  return rows.map((row) => ({
    test: row.test_name,
    bill_no: row.bill_no ?? null,
    due: row.due === null || row.due === undefined ? null : Number(row.due),
  }));
}

export async function orderedTestsForVisit(visitId, db = pool) {
  const { rows } = await db.query(
    `SELECT o.id AS order_id, t.id AS test_id, t.test_name, o.kind, o.payment_status,
            o.sample_status, d.name AS ordered_by,
            to_char(o.created_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS ordered_at
       FROM giniflow_lab_orders o
       JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
       LEFT JOIN doctors d ON d.id = o.ordered_by
      WHERE o.visit_id = $1 AND o.urgency = 'today'
        AND o.sample_status <> 'cancelled' AND t.status <> 'cancelled'
      ORDER BY o.created_at, t.test_name`,
    [cleanUuid(visitId, "visit")],
  );
  return rows.map((row) => ({
    orderId: row.order_id,
    testId: row.test_id,
    name: row.test_name,
    kind: row.kind,
    paymentStatus: row.payment_status,
    sampleStatus: row.sample_status,
    orderedBy: row.ordered_by ?? null,
    orderedAt: row.ordered_at,
  }));
}

const onVisitBillOrRemovedSql = () => `
  EXISTS (SELECT 1 FROM bill_lines l JOIN bills b ON b.id = l.bill_id
           WHERE l.visit_id = $1 AND l.service_item_id = $2 AND l.is_live
             AND b.status <> 'cancelled')
  OR ${REMOVED_BY_DESK_SQL("$1::uuid", "$2::int")}`;

export async function linesForNurseTests(visitId, testNames = [], ctx, db = pool) {
  try {
    const wanted = [
      ...new Set(testNames.filter((name) => typeof name === "string" && name.trim())),
    ];
    if (!wanted.length) return { ok: true, added: [], not_priced: [] };
    return await inTransaction(async (outer) => {
      const items = await itemsForTests(outer, wanted);
      const added = [];
      const notPriced = wanted.filter((name) => !items.has(name));
      for (const name of wanted) {
        const item = items.get(name);
        if (!item) continue;
        const { rows } = await outer.query(`SELECT ${onVisitBillOrRemovedSql()} AS there`, [
          visitId,
          item.id,
        ]);
        if (rows[0].there) continue;
        await inTransaction(async (client) => {
          const bill = await openDraftIn(client, visitId, ctx);
          await addLineIn(client, bill, { item_id: item.id, source: "added" }, ctx);
        }, outer);
        added.push(name);
      }
      if (notPriced.length) {
        console.warn(`[billing] not priced on visit ${visitId}: ${notPriced.join(", ")}`);
      }
      return { ok: true, added, not_priced: notPriced };
    }, db);
  } catch (error) {
    if (error.code === "40P01") throw error;
    return report(`no bill lines for the nurse tests on visit ${visitId}`, error);
  }
}

const WITH_DELETED_DRAFT = (audit) => `EXISTS (
  SELECT 1 FROM billing_audit da
   WHERE da.entity = 'bills' AND da.action = 'delete'
     AND da.entity_id = ${audit}.before ->> 'bill_id' AND da.at = ${audit}.at)`;

export const REMOVED_BY_DESK_SQL = (visitExpr, itemExpr) => `EXISTS (
  SELECT 1 FROM billing_audit ra
   WHERE ra.entity = 'bill_lines' AND ra.action = 'delete'
     AND NOT ${WITH_DELETED_DRAFT("ra")}
     AND ra.at >= ${FIRST_BILL_AT_SQL(visitExpr)}
     AND ra.before ->> 'visit_id' = ${visitExpr}::text
     AND ra.before ->> 'service_item_id' = ${itemExpr}::text
     AND ${NOT_DISCARDED("ra")}
     AND ra.after ->> 'reason' IS DISTINCT FROM '${PAID_AT_RECEPTION_REASON}'
     AND NOT EXISTS (SELECT 1 FROM giniflow_test_cancellations rc
                      WHERE rc.order_id::text = ra.before ->> 'lab_order_id'
                        AND rc.restored_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM bills rb
                      WHERE rb.id::text = ra.before ->> 'bill_id' AND rb.status = 'cancelled'))`;

async function testsToPrefill(client, visitId) {
  const { rows } = await client.query(
    `WITH ordered AS (
       SELECT o.id AS order_id, t.test_name
         FROM giniflow_lab_orders o
         JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1 AND o.urgency = 'today' AND t.status <> 'cancelled'
          AND NOT ${SETTLED_AT_RECEPTION})
     SELECT DISTINCT ON (i.id) d.order_id, d.test_name, i.id AS item_id
       FROM ordered d
       JOIN (${TEST_MATCHES_SQL("ARRAY(SELECT test_name FROM ordered)")}) m
         ON m.test_name = d.test_name
       JOIN service_items i ON i.test_catalog_id = m.catalog_id AND i.is_active
      WHERE NOT EXISTS (SELECT 1 FROM bill_lines l JOIN bills lb ON lb.id = l.bill_id
                         WHERE l.visit_id = $1 AND l.service_item_id = i.id AND l.is_live
                           AND NOT (l.source = 'lab_case' AND lb.status = 'draft'))
        AND NOT ${REMOVED_BY_DESK_SQL("$1", "i.id")}
      ORDER BY i.id, d.order_id, d.test_name`,
    [visitId],
  );
  return rows;
}

const byOrder = (rows) =>
  rows.reduce((orders, row) => {
    orders.set(row.order_id, [...(orders.get(row.order_id) ?? []), row.test_name]);
    return orders;
  }, new Map());

export async function testsForDesk(visitId, ctx, db = pool) {
  try {
    return await inTransaction(async (client) => {
      const id = cleanUuid(visitId, "visit");
      await lockVisit(client, id);
      if (!(await testsToPrefill(client, id)).length) return { ok: true, added: [] };
      await openDraftIn(client, id, ctx);
      await client.query(
        `SELECT id FROM giniflow_lab_orders WHERE visit_id = $1 ORDER BY id FOR UPDATE`,
        [id],
      );
      const added = [];
      const skipped = [];
      for (const [labOrderId, testNames] of byOrder(await testsToPrefill(client, id))) {
        const result = await linesForOrder(id, { labOrderId, testNames }, ctx, client);
        added.push(...result.added);
        skipped.push(...(result.skipped ?? []));
      }
      return { ok: true, added, skipped };
    }, db);
  } catch (error) {
    return report(`no test lines at the counter for visit ${visitId}`, error);
  }
}

export async function notPricedForVisit(visitId, db = pool) {
  const { rows } = await db.query(
    `WITH ordered AS (
       SELECT DISTINCT t.test_name
         FROM giniflow_lab_orders o
         JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1)
     SELECT o.test_name
       FROM ordered o
       LEFT JOIN (${TEST_MATCHES_SQL("ARRAY(SELECT test_name FROM ordered)")}) m
         ON m.test_name = o.test_name
       LEFT JOIN service_items i ON i.test_catalog_id = m.catalog_id AND i.is_active
      WHERE i.id IS NULL
      ORDER BY 1`,
    [cleanUuid(visitId, "visit")],
  );
  return rows.map((row) => row.test_name);
}

export async function refuseOrderOnBill(client, labOrderId) {
  const { rows } = await client.query(
    `SELECT l.bill_id, l.bill_name, l.patient_payable, b.bill_no, b.status, o.amount_total,
            o.amount_paid, o.amount_claimed, o.claim_state,
            ${UNCOVERED_SQL(ON_ANY_BILL, "$1")} AS uncovered
       FROM bill_lines l
       JOIN bills b ON b.id = l.bill_id
       JOIN giniflow_lab_orders o ON o.id = l.lab_order_id
      WHERE l.lab_order_id = $1 AND l.is_live
      ORDER BY l.line_no
      LIMIT 1`,
    [labOrderId],
  );
  if (!rows.length) return;
  const uncovered = paise(rows[0].uncovered);
  if (uncovered > 0 && collectiblePaise(rows[0]) <= uncovered) return;
  const settlesAtFinalise = rows[0].status === "draft" && !paise(rows[0].patient_payable);
  const first = settlesAtFinalise
    ? `Finalise ${billLabel(rows[0])} for ${rows[0].bill_name} first`
    : `Pay ${rows[0].bill_name} on ${billLabel(rows[0])} first`;
  const message = uncovered
    ? `${first}; reception then collects ₹${rupees(uncovered)} for the tests the bill doesn't charge for`
    : `${rows[0].bill_name} is on ${billLabel(rows[0])}, take the payment there`;
  throw httpError(409, message, {
    code: "on_bill",
    bill_id: rows[0].bill_id,
    bill_no: rows[0].bill_no,
    uncovered,
  });
}

async function detachFinalLines(client, billed, ctx) {
  await client.query(
    `UPDATE bill_lines SET lab_order_id = NULL, source = 'added', updated_at = NOW(),
            updated_by = $2
      WHERE id = ANY($1::uuid[])`,
    [billed.map((row) => row.id), ctx?.actorId ?? null],
  );
  for (const row of billed) {
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: row.id,
      action: "update",
      before: row,
      after: { lab_order_id: null, source: "added", reason: "The test was cancelled on the floor" },
      ...auditFields(ctx),
    });
  }
  return billed.map((row) => ({
    line_id: row.id,
    bill_id: row.bill_id,
    bill_no: row.bill_no,
    bill_name: row.bill_name,
  }));
}

export async function releaseCaseTestLines(
  client,
  visitId,
  testName,
  ctx = null,
  { skipCredited = false, excludeLineIds = [] } = {},
) {
  const { rows } = await client.query(
    `WITH m AS (${TEST_MATCHES_SQL("ARRAY[$2::text]")})
     SELECT l.id, l.bill_id, l.bill_name, l.is_live, l.source, b.status, b.bill_no
       FROM bill_lines l
       JOIN bills b ON b.id = l.bill_id AND b.bill_type = 'invoice' AND b.status IN ('draft', 'final')
       JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'test'
      WHERE l.visit_id = $1 AND l.is_live AND l.lab_order_id IS NULL
        AND i.test_catalog_id IN (SELECT m.catalog_id FROM m WHERE m.catalog_id IS NOT NULL)
        AND l.id <> ALL($4::uuid[])
        AND NOT ($3::boolean
                 AND EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id))
      ORDER BY l.line_no
      FOR UPDATE OF l`,
    [visitId, testName, skipCredited, excludeLineIds],
  );
  const finals = rows.filter((row) => row.status === "final");
  const onFinal = finals.length ? await detachFinalLines(client, finals, ctx) : [];
  const drafts = rows.filter((row) => row.status === "draft");
  if (!drafts.length) return { removed: [], onFinal };
  const ids = drafts.map((row) => row.id);
  await client.query(`DELETE FROM bill_line_discounts WHERE bill_line_id = ANY($1::uuid[])`, [ids]);
  await client.query(`DELETE FROM bill_lines WHERE id = ANY($1::uuid[])`, [ids]);
  for (const row of drafts) {
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: row.id,
      action: "delete",
      before: row,
      after: { removed: true, reason: "The test was cancelled on the floor" },
      ...auditFields(ctx),
    });
  }
  for (const billId of [...new Set(drafts.map((row) => row.bill_id))]) {
    await repriceBillIn(client, billId, ctx);
  }
  return { removed: drafts.map((row) => row.bill_name), onFinal };
}

export async function releaseOrderLines(
  client,
  labOrderId,
  testNames = null,
  ctx = null,
  { keepFinal = false } = {},
) {
  const { rows } = await client.query(
    `SELECT l.id, l.bill_id, l.bill_name, l.is_live, l.lab_order_id, l.source, b.status,
            b.bill_no, c.test_name, i.test_catalog_id
       FROM bill_lines l
       JOIN bills b ON b.id = l.bill_id
       JOIN service_items i ON i.id = l.service_item_id
       LEFT JOIN giniflow_test_catalog c ON c.id = i.test_catalog_id
      WHERE l.lab_order_id = $1`,
    [labOrderId],
  );
  const matched = testNames
    ? new Set([...(await catalogTestsFor(client, testNames)).values()].filter(Boolean))
    : null;
  const going = testNames
    ? rows.filter((row) => testNames.includes(row.test_name) || matched.has(row.test_catalog_id))
    : rows;
  const live = going.filter((row) => row.is_live);
  const billed = live.filter((row) => row.status !== "draft");
  if (billed.length && !keepFinal) {
    throw httpError(
      409,
      `${billed[0].bill_name} is on bill ${billed[0].bill_no}, so it can't be cancelled here — cancel that bill first`,
      { bill_id: billed[0].bill_id, bill_no: billed[0].bill_no },
    );
  }
  const dropped = going.filter((row) => !row.is_live);
  if (dropped.length) {
    await client.query(
      `UPDATE bill_lines SET lab_order_id = NULL, source = 'added', updated_at = NOW()
        WHERE id = ANY($1::uuid[])`,
      [dropped.map((row) => row.id)],
    );
  }
  const onFinal = billed.length ? await detachFinalLines(client, billed, ctx) : [];
  const drafts = live.filter((row) => row.status === "draft");
  if (!drafts.length) return { removed: [], onFinal };
  const ids = drafts.map((row) => row.id);
  await client.query(`DELETE FROM bill_line_discounts WHERE bill_line_id = ANY($1::uuid[])`, [ids]);
  await client.query(`DELETE FROM bill_lines WHERE id = ANY($1::uuid[])`, [ids]);
  for (const row of drafts) {
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: row.id,
      action: "delete",
      before: row,
      after: { removed: true, reason: "The test was cancelled on the floor" },
      ...auditFields(ctx),
    });
  }
  for (const billId of [...new Set(drafts.map((row) => row.bill_id))]) {
    await repriceBillIn(client, billId, ctx);
  }
  return { removed: drafts.map((row) => row.bill_name), onFinal };
}
