// The patient app's clinical chart for a hospital patient — conditions,
// medicines, vitals and labs — read exactly the way the staff website reads
// them (Gini Flow MO / doctor stations), one source per section:
//
//   conditions  — `diagnoses`, the MO station's chart query (getMoPatient):
//                 active and not removed, primary first, then chart order.
//   medications — `medications`, the prescription chart (prescription.js
//                 getDraft): active rows, our own in chart order
//                 (CHART_ORDER_SQL + orderChartMedicines), then other doctors'
//                 prescriptions; plus the recently stopped list.
//   vitals      — `vitals`, the full history. Station readings are promoted
//                 into it on save (giniflow/promote.js), which is why
//                 previousVitals reads only this table.
//   labs        — `lab_results`.
//   card        — the medicine card (giniflow/medicineCard.js buildCard): the
//                 same groups the doctor, Rx and pharmacy stations render and
//                 print — one slot per medicine, in the card's order.
//   parameters  — the "Vitals & biomarkers table" (rxParameterTable.js
//                 buildRxParameterTable): last 5 reading dates + today, with
//                 the values doctors typed into the table (rx_parameter_
//                 overrides) and the calculated HOMA rows. Those typed values
//                 are in no lab table, so without this the app showed an older
//                 lab number where the doctor's sheet shows a newer one.
//
// The app used to stitch in patient_vitals_log, patient_medications_genie and
// appointment biomarker JSON on top of these, so its numbers drifted from
// what the doctor sees. Keep this file's predicates in step with the station
// queries it names — that is the whole point of it.
import pool from "../../config/db.js";
import { CHART_ORDER_SQL, orderChartMedicines } from "../medication/rxOrder.js";
import { LAST_HOLD_JOIN } from "../giniflow/prescription.js";
import { doctorPrescriptions, withPrescribers } from "./doctorPrescriptions.js";
import { buildCard } from "../giniflow/medicineCard.js";
import { buildRxParameterTable, getRxParameterDefaults } from "../rxParameterTable.js";

const VITALS_LIMIT = 500;

const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

// The table as of today. Not tied to a visit: the patient's latest visit's
// typed values are earlier than today, so they arrive as typed history
// (typedHistory), exactly as the next visit's doctor sees them. Each row
// carries the lab / vital it reads so the app can file the numbers under the
// markers it already knows.
async function parameterTable(patientId, db) {
  const [table, defaults] = await Promise.all([
    buildRxParameterTable(db, { patientId, visitDate: istToday() }),
    getRxParameterDefaults(db),
  ]);
  if (!table) return null;
  const sourceOf = new Map(defaults.map((p) => [p.key, p.source || {}]));
  return {
    columns: table.columns.map((c) => c.date),
    rows: table.rows.map((r) => ({
      key: r.key,
      label: r.label,
      unit: r.unit,
      lab: sourceOf.get(r.key)?.labs?.[0] || null,
      vital: sourceOf.get(r.key)?.vital || null,
      values: r.values,
    })),
  };
}

export async function patientClinicalChart(patientId, db = pool) {
  const [
    { rows: diagnoses },
    { rows: active },
    { rows: external },
    { rows: stopped },
    { rows: vitals },
    { rows: labs },
    card,
    parameters,
    prescriptions,
  ] = await Promise.all([
    db.query(
      `SELECT * FROM diagnoses
        WHERE patient_id = $1 AND is_active AND removed_at IS NULL
        ORDER BY CASE category WHEN 'primary' THEN 0 ELSE 1 END, sort_order, id`,
      [patientId],
    ),
    db.query(
      `SELECT m.*, hold.hold_until, hold.resume_on::text AS resume_on, hold.hold_reason
         FROM medications m
         ${LAST_HOLD_JOIN}
        WHERE m.patient_id = $1 AND m.is_active = true AND m.external_doctor IS NULL
        ORDER BY ${CHART_ORDER_SQL}`,
      [patientId],
    ),
    db.query(
      `SELECT * FROM medications
        WHERE patient_id = $1 AND is_active = true AND external_doctor IS NOT NULL
        ORDER BY name`,
      [patientId],
    ),
    db.query(
      `SELECT id, name, dose, frequency, stopped_date::text AS stopped_on, stop_reason, prescriber
         FROM medications
        WHERE patient_id = $1 AND is_active = false
        ORDER BY stopped_date DESC NULLS LAST LIMIT 12`,
      [patientId],
    ),
    db.query(
      `SELECT * FROM vitals WHERE patient_id = $1
        ORDER BY recorded_at DESC, id DESC LIMIT ${VITALS_LIMIT}`,
      [patientId],
    ),
    db.query(
      `SELECT * FROM lab_results WHERE patient_id = $1
        ORDER BY test_date DESC NULLS LAST, id DESC`,
      [patientId],
    ),
    buildCard(patientId, db),
    parameterTable(patientId, db),
    doctorPrescriptions(patientId, db),
  ]);

  const ordered = await orderChartMedicines(active.map((m) => ({ ...m, medicine_name: m.name })));
  return {
    patientId: Number(patientId),
    conditions: diagnoses,
    medications: withPrescribers([...ordered, ...external], prescriptions),
    prescriptions,
    stoppedMedications: stopped,
    vitals,
    labs,
    card,
    parameters,
  };
}
