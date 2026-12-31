import "../loadEnv.js";
import pool from "../config/db.js";
import { analyzeFollowUpDates } from "../services/healthray/notesParse.js";
import { SCRIBE_NOTES_SQL } from "../services/healthray/notesRead.js";
import { distance, plainName as plain } from "../services/pastedVisit/medicineNames.js";
import { parseNote } from "../services/pastedVisit/noteParser.js";
import { draftOf } from "../services/pastedVisit/draft.js";
import {
  insertDiagnoses,
  insertLabs,
  insertMedicines,
  insertVitals,
} from "../services/pastedVisit/save.js";
import { collectNoteDates } from "../utils/labDate.js";
import { invalidatePatientSummaries } from "../services/summaryCache.js";
import { normalizeDiagnosisId } from "../services/healthray/db.js";

const args = process.argv.slice(2);
const write = args.includes("--write");
const only = args.filter((a) => !a.startsWith("--")).map(Number);
const PAUSE_MS = 300;
const AUDIT_ACTION = "visit.note_details_filled";
const FILL_ACTIONS = ["visit.note_medicines_filled", AUDIT_ACTION];
const SINCE = "2026-06-01";

if (only.some((id) => !Number.isInteger(id)) || (write && !only.length)) {
  console.error("Name the reviewed visits: fill-missed-note-details.mjs --write <appointment id>…");
  process.exit(1);
}

const LIST_SIZE = (value) =>
  `(CASE WHEN jsonb_typeof(${value}) = 'array' THEN jsonb_array_length(${value}) ELSE 0 END)`;

const VISITS_SQL = `
  SELECT a.id, a.patient_id, a.consultation_id, a.appointment_date::text AS day, a.doctor_name,
         a.status, a.healthray_clinical_notes AS note, p.file_no,
         ${LIST_SIZE("a.healthray_medications")} AS saved_medicines,
         ${LIST_SIZE("a.healthray_diagnoses")} AS saved_diagnoses,
         ${LIST_SIZE("a.healthray_investigations")} AS saved_tests,
         a.healthray_follow_up->>'date' AS follow_up_day,
         a.healthray_follow_up->>'timing' AS follow_up_timing,
         a.follow_up_date::text, a.follow_up_with, a.healthray_advice AS advice,
         ${LIST_SIZE("c.con_data->'medications_confirmed'")} AS consult_medicines,
         EXISTS (SELECT 1 FROM diagnoses d WHERE d.patient_id = a.patient_id) AS has_diagnoses,
         EXISTS (SELECT 1 FROM vitals v WHERE v.patient_id = a.patient_id
                  AND (v.appointment_id = a.id OR v.consultation_id = a.consultation_id
                       OR (v.recorded_at AT TIME ZONE 'Asia/Kolkata')::date = a.appointment_date)
         ) AS has_vitals,
         EXISTS (SELECT 1 FROM giniflow_visits v WHERE v.patient_id = a.patient_id
                  AND v.visit_date > a.appointment_date) AS seen_on_floor_since,
         (SELECT jsonb_agg(l.result::float8) FROM lab_results l
           WHERE l.patient_id = a.patient_id AND l.test_date = a.appointment_date
             AND l.result IS NOT NULL) AS day_results,
         (SELECT jsonb_agg(jsonb_build_object(
                   'name', m.name, 'dose', m.dose,
                   'key', UPPER(COALESCE(m.pharmacy_match, m.name)),
                   'last', GREATEST(m.last_prescribed_date, m.started_date)::text))
            FROM medications m WHERE m.patient_id = a.patient_id AND m.is_active) AS current
    FROM appointments a
    JOIN patients p ON p.id = a.patient_id
    LEFT JOIN consultations c ON c.id = a.consultation_id
   WHERE a.appointment_date >= $1::date
     AND ($2::int[] IS NULL OR a.id = ANY ($2))
     AND a.status IN ('seen', 'completed', 'checkedin')
     AND a.healthray_clinical_notes ~* '\\m(TAB|CAP|INJ|SYP|SACHET)\\M'
     AND NOT ${SCRIBE_NOTES_SQL("a")}
     AND COALESCE(a.notes_read_status, '') NOT IN ('scribe', 'skipped_date_mismatch')
     AND (${LIST_SIZE("a.healthray_medications")} = 0
          OR EXISTS (SELECT 1 FROM audit_log l WHERE l.action = ANY ($3)
                      AND l.entity_id::text = a.patient_id::text
                      AND l.details->>'appointment_id' = a.id::text))
     AND NOT EXISTS (SELECT 1 FROM appointments other
                      WHERE other.patient_id = a.patient_id AND other.id <> a.id
                        AND other.status IN ('seen', 'completed', 'checkedin', 'in_visit', 'in-progress')
                        AND (other.appointment_date > a.appointment_date
                             OR (other.appointment_date = a.appointment_date
                                 AND a.status = 'checkedin' AND other.status = 'completed')))
     AND NOT EXISTS (SELECT 1 FROM documents d
                      WHERE d.patient_id = a.patient_id AND d.doc_type = 'prescription'
                        AND d.source IN ('visit', 'scribe') AND d.doc_date >= a.appointment_date)
     AND NOT EXISTS (SELECT 1 FROM giniflow_visit_events e
                       JOIN giniflow_visits v ON v.id = e.visit_id
                      WHERE v.patient_id = a.patient_id AND v.visit_date >= a.appointment_date
                        AND e.status = 'doctor_done' AND e.meta ? 'consultation_id')
   ORDER BY a.appointment_date, a.id`;

function isForThisVisit({ note, day, status }) {
  const dates = analyzeFollowUpDates(note, day);
  if (dates.hasAny && !dates.matchesApptDate) return false;
  return status !== "checkedin" || collectNoteDates(note).has(day);
}

const visitsToFill = async (db, ids) =>
  (await db.query(VISITS_SQL, [SINCE, ids?.length ? ids : null, FILL_ACTIONS])).rows.filter(
    isForThisVisit,
  );

const FINISHED_COURSE = /\bIV OVER\b|\bINFUSION\b|\bTHEN\s+(?:STOP|REPEAT)\b/i;
const WEEKLY_INJECTION = /MOUNJARO|SEMA|WEGOVY|OZEMPIC|WYNTIDE|SUNDAE|AW\w*L[IY]\b|TIRZE/i;
const SIGNED_FINDING = /^(?:Neuropathy|Nephropathy|Retinopathy|CAD|CVD|PVD)$/;
const DIABETES_IN_NOTE = /\bDIABETES\s+MELLITUS\b|\bT2\s*DM\b|\bTYPE\s*(?:1|2|I|II)\b/i;
const NOT_A_MEDICINE = /\/\s*TAB\b/i;
const FOLLOW_UP_LINE = /^\W*FOLLOW\s*-?\s*UP\b/i;
const DATED = /\d{1,2}[/.-]\d{1,2}[/.-]\d{2}|\d(?:ST|ND|RD|TH)\s+[A-Z]+/i;
const TIMING = /\b(?:AFTER|IN)\s+(\d{1,2})\s*(DAY|WEEK|MONT+H|YEAR)S?\b/i;
const PLAN_END =
  /^\W*(?:-{3,}|ON EXAMINATION|GENERAL EXAMINATION|HISTORY|PLAN|INSTRUCTION|QUIT)\b|^-{3,}/i;
const NOT_ADVICE = /^\W*(?:BEDTIME|INFUSE|NOTHING TO BE TAKEN|TV|LL|UL)\b/i;
const TESTS = [
  ["FBG", /\bF(?:BG|PG|BS)\b|FASTING\s+(?:PLASMA\s+)?GLUCOS+E/i],
  ["PPBG", /\bPP(?:BG|BS|G)?\b/i],
  ["Fasting Insulin", /\bFPI\b|\bINSULIN\b/i],
  ["C-Peptide", /\bC\s*-?\s*PEPTIDE\b/i],
  ["HbA1c", /\bHBA1C\b/i],
  ["Creatinine", /\bCREAT(?:ININE)?\b|\bCRT\b/i],
  ["RFT", /\bRFT\b/i],
  ["UACR", /\bUACR\b|\bURINE\s+ACR\b/i],
  ["Lipid Profile", /\bLIPIDS?\b/i],
  ["TSH", /\bTSH\b/i],
  ["T3", /\bT3\b/i],
  ["T4", /\bT4\b/i],
  ["TFT", /\bTFT\b/i],
  ["SMBG", /\bSMBG\b/i],
  ["AMH", /\bAMH\b/i],
  ["Iron", /\bIRON\b/i],
  ["Ferritin", /\bFERRITIN\b/i],
  ["Calcium", /\bCALCIUM\b/i],
  ["Phosphorus", /\bPHOSPHORUS\b/i],
  ["Albumin", /\bALBUMIN\b/i],
  ["Potassium", /\bPOTASSIUM\b/i],
  ["CBC", /\bCBC\b/i],
  ["USG Pelvis", /\bUSG\s+PELVIS\b/i],
];

function nextVisitIn(lines) {
  const starts = lines.flatMap((line, i) =>
    FOLLOW_UP_LINE.test(line) && !DATED.test(line) ? [i] : [],
  );
  if (!starts.length) return { timing: null, with: null, tests: [] };
  const first = starts.find((i) => TIMING.test(lines[i])) ?? starts[0];
  const rest = lines.slice(first);
  const end = rest.findIndex((line, i) => i > 0 && (PLAN_END.test(line) || i > 7));
  const block = end < 0 ? rest : rest.slice(0, end);
  const timing = TIMING.exec(block[0]);
  const text = block.join("\n");
  return {
    timing: timing ? `${timing[1]} ${timing[2].toLowerCase().replace(/^mont+h/, "month")}s` : null,
    with: text,
    tests: TESTS.filter(([, re]) => re.test(text)).map(([name]) => ({
      name,
      urgency: "next_visit",
    })),
  };
}

function adviceIn(lines, advice) {
  const end = lines.findIndex((line) => /^-{3,}|^\W*ON EXAMINATION/i.test(line));
  const kept = new Set(end < 0 ? lines : lines.slice(0, end));
  const followUp = lines.findLastIndex((line) => FOLLOW_UP_LINE.test(line) && !DATED.test(line));
  const after = new Set(followUp < 0 ? [] : lines.slice(followUp, followUp + 8));
  return advice
    .split("\n")
    .filter(
      (line) =>
        kept.has(line) && !after.has(line) && !FOLLOW_UP_LINE.test(line) && !NOT_ADVICE.test(line),
    )
    .join("\n");
}

const sameMedicine = (current, name) =>
  current.find((m) => plain(m.key) === plain(name)) ??
  current.find(
    (m) =>
      plain(name).length >= 6 &&
      plain(m.key).length === plain(name).length &&
      distance(plain(m.key), plain(name)) <= 2,
  );

function planFor(visit) {
  const note = visit.note.replace(/\r/g, "");
  const lines = note
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const parsed = parseNote(note, visit.day, visit.doctor_name);
  const draft = draftOf(parsed, note, visit.day);
  const medicines = draft.medications.filter((m) => !NOT_A_MEDICINE.test(m.name));
  const next = nextVisitIn(lines);
  const diagnoses = diagnosesIn(draft, note);
  const current = visit.current ?? [];
  const chartIsOlder = current.every((m) => !m.last || m.last < visit.day);
  const touchChart = !visit.seen_on_floor_since && !visit.saved_medicines && chartIsOlder;
  const matched = touchChart
    ? medicines
        .filter((m) => !FINISHED_COURSE.test(m.instructions))
        .map((m) => ({ medicine: m, was: sameMedicine(current, m.name) }))
    : [];
  const chart = matched.some(weeklyNotStated) ? [] : matched;
  const statedVitals = parsed.vitals.some((v) => v.date === visit.day);
  const hasFollowUp = visit.follow_up_date || visit.follow_up_day || visit.follow_up_timing;
  return {
    visitMedicines:
      visit.saved_medicines || (visit.consult_medicines && chart.length < 2) ? [] : medicines,
    chart,
    held: matched.filter(weeklyNotStated).map(({ medicine }) => medicine.name),
    kept: touchChart ? current.filter((m) => !chart.some(({ was }) => was === m)) : [],
    diagnoses: visit.saved_diagnoses ? [] : diagnoses,
    chartDiagnoses: visit.has_diagnoses ? [] : diagnoses.filter((d) => d.status === "Present"),
    tests: visit.saved_tests ? [] : next.tests,
    timing: hasFollowUp ? null : next.timing,
    followUpWith: visit.follow_up_with ? null : next.with,
    advice: visit.advice ? null : adviceIn(lines, draft.advice) || null,
    vitals: !visit.has_vitals && statedVitals ? draft.vitals : {},
    labs: draft.labs.filter(
      (l) => l.date === visit.day && !(visit.day_results ?? []).includes(Number(l.value)),
    ),
  };
}

function diagnosesIn(draft, note) {
  const found = draft.diagnoses.filter(
    (d) => d.status === "Present" || SIGNED_FINDING.test(d.name),
  );
  const diabetes = found.some((d) => d.status === "Present" && /DM$|diabetes/i.test(d.name));
  return DIABETES_IN_NOTE.test(note) && !diabetes ? [] : found;
}

const weeklyNotStated = ({ medicine, was }) =>
  !was && WEEKLY_INJECTION.test(medicine.name) && !/WEEK(?:LY)?$/i.test(medicine.frequency);

const show = (m) =>
  [m.name, m.dose, m.frequency, m.timing, m.instructions].map((v) => v || "-").join(" | ");

function print(visit, plan) {
  console.log(
    `\n${visit.file_no} · visit ${visit.day} · appointment ${visit.id} · ${visit.status}`,
  );
  const line = (label, value) => value && console.log(`  ${label}: ${value}`);
  line("visit medicines", plan.visitMedicines.map((m) => m.name).join(", "));
  for (const { medicine, was } of plan.chart) {
    line(
      "current",
      `${show(medicine)}${was ? `   (was ${was.name} ${was.dose || "-"}, ${was.last})` : "   (new)"}`,
    );
  }
  line("not added, note does not say weekly", plan.held.join(", "));
  line("left as is", plan.kept.map((m) => `${m.name} ${m.dose || ""}`.trim()).join(", "));
  line("visit diagnoses", plan.diagnoses.map((d) => `${d.name} ${d.status}`).join(", "));
  line("profile diagnoses", plan.chartDiagnoses.map((d) => d.name).join(", "));
  line(
    "follow-up",
    [plan.timing, plan.tests.map((t) => t.name).join(", ")].filter(Boolean).join(" · "),
  );
  line("follow-up text", plan.followUpWith?.replace(/\n/g, " // "));
  line("advice", plan.advice?.replace(/\n/g, " // ").slice(0, 260));
  line(
    "vitals",
    Object.entries(plan.vitals)
      .map(([k, v]) => `${k} ${v}`)
      .join(", "),
  );
  line("dated labs", plan.labs.map((l) => `${l.test} ${l.value} (${l.date})`).join(", "));
}

const NO_VITALS = {
  height: null,
  weight: null,
  bmi: null,
  bp_sys: null,
  bp_dia: null,
  pulse: null,
  waist: null,
  body_fat: null,
};

async function fill(db, id) {
  const [visit] = await visitsToFill(db, [id]);
  if (!visit) return null;
  await db.query("SELECT 1 FROM patients WHERE id = $1 FOR NO KEY UPDATE", [visit.patient_id]);
  const plan = planFor(visit);
  const ids = {
    patientId: visit.patient_id,
    consultationId: visit.consultation_id,
    appointmentId: visit.id,
  };
  const json = (list) => (list.length ? JSON.stringify(list) : null);
  const diagnoses = plan.diagnoses.map((d) => ({ id: normalizeDiagnosisId(d.name), ...d }));
  await db.query(
    `UPDATE appointments
        SET healthray_medications = COALESCE($2::jsonb, healthray_medications),
            healthray_diagnoses = COALESCE($3::jsonb, healthray_diagnoses),
            healthray_investigations = COALESCE($4::jsonb, healthray_investigations),
            healthray_follow_up = CASE WHEN $5::text IS NULL THEN healthray_follow_up
              ELSE jsonb_build_object('date', NULL, 'timing', $5::text, 'notes', NULL) END,
            follow_up_with = COALESCE($6, follow_up_with),
            healthray_advice = COALESCE($7, healthray_advice),
            updated_at = NOW()
      WHERE id = $1`,
    [
      visit.id,
      json(plan.visitMedicines),
      json(diagnoses),
      json(plan.tests),
      plan.timing,
      plan.followUpWith,
      plan.advice,
    ],
  );
  if (visit.consultation_id && !visit.consult_medicines && plan.visitMedicines.length) {
    await db.query(
      `UPDATE consultations
          SET con_data = COALESCE(con_data, '{}'::jsonb)
                         || jsonb_build_object('medications_confirmed', $2::jsonb)
        WHERE id = $1`,
      [visit.consultation_id, JSON.stringify(plan.visitMedicines)],
    );
  }
  const medications = plan.chart.map(({ medicine, was }) =>
    was ? { ...medicine, name: was.key } : medicine,
  );
  if (medications.length) await insertMedicines(db, ids, { visit_date: visit.day, medications });
  if (plan.chartDiagnoses.length) {
    await insertDiagnoses(db, ids, { diagnoses: plan.chartDiagnoses }, false);
  }
  await insertVitals(db, ids, { visit_date: visit.day, vitals: { ...NO_VITALS, ...plan.vitals } });
  const labs = await insertLabs(db, ids, { labs: plan.labs });
  await db.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
     VALUES (NULL, $1, 'patient', $2, $3)`,
    [
      AUDIT_ACTION,
      visit.patient_id,
      JSON.stringify({
        appointment_id: visit.id,
        visit_date: visit.day,
        labs_saved: labs,
        visit_medicines: plan.visitMedicines.length,
        visit_diagnoses: plan.diagnoses.length,
        profile_diagnoses: plan.chartDiagnoses.length,
        vitals: Object.keys(plan.vitals).length,
        tests: plan.tests.length,
        follow_up_timing: plan.timing,
        previous_medicines: plan.chart.map(({ medicine, was }) => ({
          name: medicine.name,
          was: was ?? null,
        })),
      }),
    ],
  );
  return { patientId: visit.patient_id, medicines: medications.length, labs };
}

async function run(id) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const done = await fill(db, id);
    await db.query(write ? "COMMIT" : "ROLLBACK");
    if (!done) return "skipped, the record changed";
    if (write) await invalidatePatientSummaries(done.patientId).catch(() => {});
    return `${write ? "saved" : "rehearsed and rolled back"}: ${done.medicines} current medicine(s), ${done.labs} lab value(s)`;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

try {
  const visits = await visitsToFill(pool, only);
  console.log(`${visits.length} visit(s)`);
  for (const visit of visits) {
    print(visit, planFor(visit));
    if (only.length) {
      console.log(`  → ${await run(visit.id)}`);
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
  if (!write) console.log("\nNothing was written.");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
  process.exit();
}
