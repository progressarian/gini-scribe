import "../loadEnv.js";
import { notesHash } from "../services/healthray/notesRead.js";
import { canonicalMedKey } from "../services/medication/normalize.js";
import { normalizeDiagnosisId } from "../services/healthray/db.js";
import pool from "../config/db.js";

const commit = process.argv.includes("--commit");
const FILE_NO = "P_182824";
const PHONE = "9779139141";
const VISIT_DATE = "2026-12-16";
const TIME_SLOT = "12:40 PM";
const FOLLOW_UP_DATE = "2026-12-19";
const DOCTOR_ID = 5;
const FOLLOW_UP_WITH =
  "Follow up within 3 days. Fasting sample after omission of antidiabetic medication for 24 hrs.";

const NOTE = `DIAGNOSIS
?TYPE 1 DM SINCE 2026 AOO 34
?DUAL ADIPOSITY
NEURO + ,NEPHOR G?A?,RETNOCAD-,CVA-,PVD
34 YR MALE DIAGNOSED CASE OF TYPE 1 DM SINCE 20 DAYS
INITIALLY HE HAD WEIGHT LOSS 20KG IN 1MONTH
VERTIGO
HOSPITALISED FOR THE SAME RBG 360
KETONE +
STARTED WITH INSULIN
NO PREVIOUS RECORD WAS SUBMITTED
PAST H/O NIL
FAMILY H/O S HAD HYPOTHYROIDISM
F HAD DM
COVID NO
VACCINATION DONE
PREVIOUS MEDICATION
INJ NOVORAPID 5 UNIT TDS
INJ LANTUS 25 UNIT OD
TAB ATCHOL 40MG OD
TAB LOSARTAN 25MG OD
FOLLOW UP WITH IN 3 DAYS
FASTING SAMPLE
AFTER OMISSION OF ANTIDIABETIC MEDICATION FOR 24 HRS
FBG ,FPI,C-PEPTIDE
HBA1C ,RFT ,URINE ACR ,LIPIDS
TSH ,T4 ,T3
GAD 65 ,IAA,IA-2
TTG IGA
NEXT FOLLOW UP SATURDAY 19/12/2026`;

const DIAGNOSES = [
  {
    name: "?Type 1 DM",
    key: "Type 1 DM",
    details: "Since 2026, age of onset 34",
    status: "Suspected",
  },
  { name: "?Dual adiposity", key: "Dual adiposity", details: null, status: "Suspected" },
  { name: "Neuropathy", key: "Neuropathy", details: "NEURO +", status: "Present" },
].map((d) => ({ ...d, id: normalizeDiagnosisId(d.key) }));

const MEDICINES = [
  { name: "NOVORAPID", form: "Injection", dose: "5 unit", frequency: "TDS", route: "SC" },
  { name: "LANTUS", form: "Injection", dose: "25 unit", frequency: "OD", route: "SC" },
  { name: "ATCHOL", form: "Tablet", dose: "40mg", frequency: "OD", route: "Oral" },
  { name: "LOSARTAN", form: "Tablet", dose: "25mg", frequency: "OD", route: "Oral" },
];

const TESTS = [
  "FBG",
  "FPI",
  "C-Peptide",
  "HbA1c",
  "RFT",
  "Urine ACR",
  "Lipid Profile",
  "TSH",
  "T4",
  "T3",
  "GAD 65",
  "IAA",
  "IA-2",
  "TTG IgA",
].map((name) => ({ name, urgency: "next_visit" }));

const client = await pool.connect();
const one = async (sql, params) => (await client.query(sql, params)).rows[0];
try {
  await client.query("BEGIN");
  const patient = await one(
    `SELECT id, name, age, sex, phone, file_no FROM patients
      WHERE file_no = $1 AND phone LIKE '%' || $2 FOR NO KEY UPDATE`,
    [FILE_NO, PHONE],
  );
  if (patient?.name.trim().toUpperCase() !== "GURPREET SINGH") throw new Error("Patient mismatch");
  const doctor = await one(`SELECT id, name, short_name FROM doctors WHERE id = $1`, [DOCTOR_ID]);
  if (doctor?.short_name !== "Dr. Beant Kaur") throw new Error("Doctor mismatch");
  const existing = await one(
    `SELECT id FROM appointments WHERE patient_id = $1 AND appointment_date = $2`,
    [patient.id, VISIT_DATE],
  );
  if (existing) throw new Error(`Already added: appointment ${existing.id}`);

  const consultation = await one(
    `INSERT INTO consultations
       (patient_id, visit_date, visit_type, con_name, con_doctor_id, status, con_transcript)
     VALUES ($1, $2, 'OPD', $3, $4, 'historical', $5) RETURNING id`,
    [patient.id, VISIT_DATE, doctor.name, doctor.id, NOTE],
  );
  const appointment = await one(
    `INSERT INTO appointments
       (patient_id, patient_name, file_no, phone, age, sex, doctor_name, doctor_id,
        appointment_date, time_slot, visit_type, status, consultation_id,
        healthray_clinical_notes, healthray_diagnoses, healthray_investigations,
        healthray_follow_up, follow_up_date, follow_up_with,
        notes_read_status, notes_read_hash, notes_read_at, opd_backfilled_at, patient_category)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'New Patient','completed',$11,$12,$13::jsonb,
             $14::jsonb,$15::jsonb,$16,$17,'read',$18,NOW(),NOW(),
             (SELECT scheme_code FROM patients WHERE id = $1))
     RETURNING id, appointment_date, time_slot, doctor_name, visit_type, status, follow_up_date`,
    [
      patient.id,
      patient.name,
      patient.file_no,
      patient.phone,
      patient.age,
      patient.sex,
      doctor.name,
      doctor.id,
      VISIT_DATE,
      TIME_SLOT,
      consultation.id,
      NOTE,
      JSON.stringify(
        DIAGNOSES.map(({ id, name, details, status }) => ({ id, name, details, status })),
      ),
      JSON.stringify(TESTS),
      JSON.stringify({ date: FOLLOW_UP_DATE, timing: "3 days", notes: FOLLOW_UP_WITH }),
      FOLLOW_UP_DATE,
      FOLLOW_UP_WITH,
      notesHash(NOTE),
    ],
  );
  for (const d of DIAGNOSES) {
    await client.query(
      `INSERT INTO diagnoses (patient_id, consultation_id, diagnosis_id, label, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (patient_id, diagnosis_id) DO NOTHING`,
      [patient.id, consultation.id, d.id, d.name, d.status, d.details],
    );
  }
  for (const m of MEDICINES) {
    await client.query(
      `INSERT INTO medications
         (patient_id, consultation_id, appointment_id, name, pharmacy_match, form, dose, frequency,
          route, is_active, visit_status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE,'previous',$10)
       ON CONFLICT (patient_id, UPPER(COALESCE(pharmacy_match, name))) WHERE is_active = true
       DO NOTHING`,
      [
        patient.id,
        consultation.id,
        appointment.id,
        m.name,
        canonicalMedKey(m.name),
        m.form,
        m.dose,
        m.frequency,
        m.route,
        "Listed as previous medication on 16/12/2026 prescription",
      ],
    );
  }
  await client.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
     VALUES (NULL, 'history.manual_import', 'patient', $1, $2)`,
    [
      patient.id,
      JSON.stringify({
        script: "add-visit-history-p182824",
        appointmentId: appointment.id,
        consultationId: consultation.id,
      }),
    ],
  );
  console.log({ patient: patient.id, consultation: consultation.id, appointment });
  const show = async (sql) => console.table((await client.query(sql, [patient.id])).rows);
  await show(`SELECT diagnosis_id, label, status, notes FROM diagnoses WHERE patient_id = $1`);
  await show(
    `SELECT name, form, dose, frequency, route, is_active, visit_status FROM medications WHERE patient_id = $1`,
  );
  await client.query(commit ? "COMMIT" : "ROLLBACK");
  console.log(commit ? "COMMITTED" : "DRY RUN — rolled back");
} catch (e) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Stopped:", e.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
