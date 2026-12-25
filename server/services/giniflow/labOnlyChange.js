import pool from "../../config/db.js";
import { logFieldChanges } from "../appointmentHistory.js";
import { hospitalAdmin } from "../billing/billConsultant.js";
import { setConsultant } from "../billing/bills.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { addLabOnlyStops } from "./journey.js";
import {
  canBecomeLabOnlySql,
  dropConsultPlan,
  LAB_ONLY_DOCTOR,
  labOnlyPredicate,
} from "./labOnlyVisits.js";
import { syncConsultsSafely } from "./visitConsults.js";

const REFUSED =
  "This visit can't be changed to lab only — a station is already seeing the patient, they have seen a doctor, or they are booked with another doctor today";

const isLabOnly = async (client, visitId) => {
  const { rows } = await client.query(
    `SELECT ${labOnlyPredicate("v", "$2")} AS lab_only FROM giniflow_visits v WHERE v.id = $1`,
    [visitId, LAB_ONLY_DOCTOR],
  );
  return rows[0].lab_only;
};

async function bookWithHospitalAdmin(client, visit, ctx) {
  const admin = await hospitalAdmin(client);
  if (!admin) throw httpError(409, `${LAB_ONLY_DOCTOR} is missing from the doctors list`);
  await client.query(
    `UPDATE appointments
        SET doctor_id = $2, doctor_name = $3, doctor_set_manually_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [visit.appointment_id, admin.id, admin.name],
  );
  const { rows } = await client.query(
    `SELECT COALESCE(short_name, name) AS name FROM doctors WHERE id = $1`,
    [ctx.actorId],
  );
  await logFieldChanges(
    client,
    visit.appointment_id,
    { doctor_name: visit.booked_doctor },
    { doctor_name: admin.name },
    { doctor_name: "Consultant" },
    { id: ctx.actorId, name: rows[0]?.name ?? null },
  );
  return admin;
}

async function makeDraftsTestsOnly(client, visitId, adminId, ctx) {
  const { rows } = await client.query(
    `SELECT id FROM bills
      WHERE visit_id = $1 AND bill_type = 'invoice' AND status = 'draft'
        AND consultant_id IS DISTINCT FROM $2
      ORDER BY created_at`,
    [visitId, adminId],
  );
  for (const bill of rows) await setConsultant(bill.id, { consultant_id: adminId }, ctx, client);
}

async function finalConsultationBills(client, visitId) {
  const { rows } = await client.query(
    `SELECT DISTINCT b.bill_no FROM bills b
       JOIN bill_lines l ON l.bill_id = b.id AND l.is_live
       JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'consultation'
      WHERE b.visit_id = $1 AND b.bill_type = 'invoice' AND b.status = 'final'
        AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id)
      ORDER BY b.bill_no`,
    [visitId],
  );
  return rows.map((row) => row.bill_no);
}

export async function canBecomeLabOnly(client, visitId) {
  const { rows } = await client.query(
    `SELECT ${canBecomeLabOnlySql("v", "$2")} AS allowed FROM giniflow_visits v WHERE v.id = $1`,
    [visitId, LAB_ONLY_DOCTOR],
  );
  return Boolean(rows[0]?.allowed);
}

export async function changeToLabOnly(visitId, ctx, db = pool) {
  const changed = await inTransaction((client) => changeToLabOnlyIn(client, visitId, ctx), db);
  await syncConsultsSafely({ visitId }, db);
  return { visitId, ...changed };
}

export async function changeToLabOnlyIn(client, visitId, ctx) {
  await client.query(`SELECT id FROM giniflow_visits WHERE id = $1 FOR UPDATE`, [visitId]);
  const { rows } = await client.query(
    `SELECT v.appointment_id, a.doctor_name AS booked_doctor,
            ${canBecomeLabOnlySql("v", "$2")} AS allowed
       FROM giniflow_visits v
       LEFT JOIN appointments a ON a.id = v.appointment_id
      WHERE v.id = $1`,
    [visitId, LAB_ONLY_DOCTOR],
  );
  const visit = rows[0];
  if (!visit) throw httpError(404, "Visit not found");
  if (await isLabOnly(client, visitId)) return { alreadyLabOnly: true, consultationBills: [] };
  if (!visit.allowed) throw httpError(409, REFUSED);

  const admin = await bookWithHospitalAdmin(client, visit, ctx);
  await dropConsultPlan(client, visitId);
  await makeDraftsTestsOnly(client, visitId, admin.id, ctx);
  await addLabOnlyStops(client, visitId, ctx);
  if (!(await isLabOnly(client, visitId))) throw httpError(409, REFUSED);
  return {
    alreadyLabOnly: false,
    consultationBills: await finalConsultationBills(client, visitId),
  };
}
