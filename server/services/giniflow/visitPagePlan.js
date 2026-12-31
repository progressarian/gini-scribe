import pool from "../../config/db.js";
import { atSide } from "./consultScope.js";
import { floorVisitOf } from "./patientMedicineCard.js";
import { getVisitFollowUpNote, saveVisitFollowUpNote } from "./patientFollowUpNote.js";
import { saveVisitDates } from "./visitDates.js";
import { appointmentNextVisit } from "./visitNextVisit.js";
import { appointmentOrderedTests } from "./visitOrderedTests.js";

export async function visitPagePlan(patientId, scope, db = pool) {
  const floor = await floorVisitOf(db, patientId, scope);
  if (!floor) return null;
  return atSide(floor.side, async () => {
    const visit = { visitId: floor.visitId };
    const [next, ordered, note] = await Promise.all([
      appointmentNextVisit(visit, db),
      appointmentOrderedTests(visit, db),
      getVisitFollowUpNote(floor.visitId, db),
    ]);
    return {
      tests: [...ordered, ...(next?.tests ?? [])],
      follow_up: next?.followUp?.date
        ? {
            ...next.followUp,
            lab_at_gini: next.labAtGini,
            tests_due_date: next.labTestDate,
          }
        : null,
      follow_up_with: note.updated_at ? note.text : null,
    };
  });
}

const consultationOfVisit = `
  SELECT c.id FROM consultations c
    JOIN giniflow_visits v ON v.patient_id = c.patient_id AND v.visit_date = c.visit_date::date
   WHERE v.id = $2
   ORDER BY c.created_at DESC LIMIT 1`;

const mirrorToConsultation = (db, visitId, fields) =>
  db.query(
    `UPDATE consultations
        SET con_data = COALESCE(con_data, '{}'::jsonb) || $1::jsonb, updated_at = NOW()
      WHERE id = (${consultationOfVisit})`,
    [JSON.stringify(fields), visitId],
  );

export async function saveVisitPageFollowUp(patientId, scope, followUp, actorId, db = pool) {
  const floor = await floorVisitOf(db, patientId, scope);
  if (!floor) return null;
  const saved = await atSide(floor.side, () =>
    saveVisitDates(
      floor.visitId,
      {
        nextVisitDate: followUp.date,
        labAtGini: followUp.labAtGini,
        labTestDate: followUp.labTestDate,
      },
      { actorId },
      db,
    ),
  );
  const next = {
    date: saved.nextVisitDate,
    notes: followUp.notes || null,
    lab_at_gini: saved.labAtGini,
    ...(saved.labAtGini ? { tests_due_date: saved.labTestDate } : {}),
  };
  await db.query(
    `UPDATE consultations
        SET con_data = jsonb_set(COALESCE(con_data, '{}'::jsonb), '{follow_up}',
                                 COALESCE(con_data->'follow_up', '{}'::jsonb) || $1::jsonb),
            updated_at = NOW()
      WHERE id = (${consultationOfVisit})`,
    [JSON.stringify(next), floor.visitId],
  );
  return next;
}

export async function saveVisitPageFollowUpNote(patientId, scope, text, actorId, db = pool) {
  const floor = await floorVisitOf(db, patientId, scope);
  if (!floor) return null;
  const saved = await atSide(floor.side, () =>
    saveVisitFollowUpNote(floor.visitId, text, actorId, db),
  );
  await mirrorToConsultation(db, floor.visitId, { follow_up_with: saved.text });
  return saved;
}
