import pool from "../../config/db.js";
import { IST_TODAY, ownFu } from "../ghmDayWindow.js";
import { consultsOf, consultsReady } from "../giniflow/visitConsults.js";
import { visitPrescriptions } from "../giniflow/visitPrescriptions.js";

const LATEST_VISIT_SQL = `
  SELECT v.id, v.visit_date::text AS visit_date
    FROM giniflow_visits v
   WHERE v.patient_id = $1
     AND v.merged_into_visit_id IS NULL
     AND v.current_status NOT IN ('cancelled', 'no_show')
     AND EXISTS (SELECT 1 FROM giniflow_visit_consults c
                  WHERE c.visit_id = v.id AND c.status = 'done')
     AND NOT EXISTS (SELECT 1 FROM consultations later
                      WHERE later.patient_id = v.patient_id
                        AND later.visit_date > v.visit_date
                        AND later.visit_date <= ${IST_TODAY})
   ORDER BY v.visit_date DESC LIMIT 1`;

async function latestPair(patientId, db) {
  if (!(await consultsReady(db))) return null;
  const { rows } = await db.query(LATEST_VISIT_SQL, [patientId]);
  const pair = rows[0] && (await consultsOf(db, rows[0].id));
  return pair ? { visitId: rows[0].id, visitDate: rows[0].visit_date, pair } : null;
}

const medicineView = (m) => ({
  medication_id: m.medicationId ?? null,
  name: m.name,
  composition: m.composition ?? null,
  dose: m.dose ?? null,
  previous_dose: m.previousDose ?? null,
  frequency: m.frequency ?? null,
  timing: m.timing ?? null,
  when_to_take: m.whenToTake ?? null,
  time_of_day: m.timeOfDay ?? null,
  form: m.form ?? null,
  route: m.route ?? null,
  instructions: m.instruction ?? null,
  change_type: m.changeType ?? null,
  also_prescribed_by: m.alsoBy?.doctorName ?? null,
  differs_from_other_doctor: m.alsoBy?.differs ?? false,
});

const stoppedView = (m) => ({
  medication_id: m.medicationId ?? null,
  name: m.name,
  reason: m.stopReason ?? null,
  still_prescribed_by: m.stillGivenBy ?? null,
});

async function followUpOf(appointmentId, db) {
  if (!appointmentId) return null;
  const { rows } = await db.query(
    `SELECT ${ownFu("a")}::text AS date FROM appointments a WHERE a.id = $1`,
    [appointmentId],
  );
  return rows[0]?.date ?? null;
}

async function nextVisitView({ visitDates }, consult, db) {
  return {
    date: visitDates.nextVisitDate || (await followUpOf(consult.appointment_id, db)),
    interval: visitDates.nextVisitInterval || null,
    lab_at_gini: visitDates.labAtGini,
    lab_test_date: visitDates.labAtGini ? visitDates.labTestDate || null : null,
    online_consult_date: visitDates.onlineConsult.date || null,
  };
}

export async function doctorPrescriptions(patientId, db = pool) {
  const latest = await latestPair(patientId, db);
  if (!latest) return [];
  const finished = (await visitPrescriptions({ visitId: latest.visitId, patientId }, db)).filter(
    (p) => p.done,
  );
  return Promise.all(
    finished.map(async (p) => {
      const consult = latest.pair[p.side];
      return {
        doctor: { id: consult.doctor_id, name: consult.doctor_full_name },
        appointment_id: consult.appointment_id,
        date: latest.visitDate,
        medicines: p.card.groups
          .flatMap((g) => g.medicines)
          .filter((m) => !m.external)
          .map(medicineView),
        stopped: p.stopped.map(stoppedView),
        next_visit: await nextVisitView(p, consult, db),
        document_id: p.canPrint && !p.rxDraft ? p.documentId : null,
      };
    }),
  );
}

export function withPrescribers(medications, prescriptions) {
  if (!prescriptions.length) return medications;
  return medications.map((medication) => ({
    ...medication,
    prescribed_by: prescriptions.flatMap((p) =>
      p.medicines
        .filter((m) => m.medication_id === medication.id)
        .map(({ dose, frequency, timing }) => ({ doctor: p.doctor.name, dose, frequency, timing })),
    ),
  }));
}

export const nextVisitsOf = (prescriptions) =>
  prescriptions.map((p) => ({
    doctor: p.doctor,
    appointment_id: p.appointment_id,
    visit_date: p.date,
    ...p.next_visit,
  }));

export function soonestNextVisit(nextVisits, today) {
  const dated = nextVisits.filter((v) => v.date).sort((a, b) => a.date.localeCompare(b.date));
  return dated.find((v) => v.date >= today) ?? dated.at(-1) ?? null;
}
