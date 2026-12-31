import pool from "../../config/db.js";
import { patientAgeSql } from "../patientAgeSql.js";
import { atSide, visitForAppointment } from "./consultScope.js";
import { buildCard } from "./medicineCard.js";
import { getChartMedicines, getDraft } from "./prescription.js";
import { generateMedicineCardPdf, renderMedicineCardPdf } from "./medicineCardPdf.js";

const refuse = (status, message) => Object.assign(new Error(message), { status });

async function ownConsult(db, consultId) {
  const { rows } = await db.query(
    `SELECT visit_id, side FROM giniflow_visit_consults WHERE id = $1`,
    [consultId],
  );
  return rows.length ? { visitId: rows[0].visit_id, side: rows[0].side } : null;
}

export async function floorVisitOf(db, patientId, { appointmentId, hidden }) {
  if (hidden?.today) return ownConsult(db, hidden.today.own_consult_id);
  if (!appointmentId || hidden?.appointmentIds.has(appointmentId)) return null;
  const { rows } = await db.query(`SELECT 1 FROM appointments WHERE id = $1 AND patient_id = $2`, [
    appointmentId,
    patientId,
  ]);
  if (!rows.length) throw refuse(404, "This appointment does not belong to this patient");
  const visit = await visitForAppointment(db, { appointmentId });
  return visit && { visitId: visit.visitId, side: visit.key?.side ?? null };
}

const cardOf = (db, patientId, floor) =>
  floor
    ? atSide(floor.side, () => buildCard(patientId, db, { visitId: floor.visitId }))
    : buildCard(patientId, db);

export async function patientMedicineCard(patientId, scope, db = pool) {
  return cardOf(db, patientId, await floorVisitOf(db, patientId, scope));
}

export async function patientPrescription(patientId, scope, db = pool) {
  const floor = await floorVisitOf(db, patientId, scope);
  if (floor) return atSide(floor.side, () => getDraft(floor.visitId, db));
  return { patientId, items: [], ...(await getChartMedicines(patientId, db)), started: false };
}

export async function patientMedicineCardPdf(patientId, scope, db = pool) {
  const floor = await floorVisitOf(db, patientId, scope);
  if (floor) return atSide(floor.side, () => generateMedicineCardPdf(floor.visitId, db));
  const { rows } = await db.query(
    `SELECT p.id, p.name, ${patientAgeSql("p")} AS age, p.sex, p.file_no, a.doctor_name
       FROM patients p
       LEFT JOIN appointments a ON a.id = $2::int AND a.patient_id = p.id
      WHERE p.id = $1`,
    [patientId, scope.hidden ? null : scope.appointmentId],
  );
  if (!rows.length) throw refuse(404, "Patient not found");
  return renderMedicineCardPdf(rows[0], await buildCard(patientId, db));
}
