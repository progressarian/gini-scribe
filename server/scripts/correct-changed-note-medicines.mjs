import "../loadEnv.js";
import { existsSync, readFileSync } from "node:fs";
import pool from "../config/db.js";
import { analyzeFollowUpDates } from "../services/healthray/notesParse.js";
import { SCRIBE_NOTES_SQL } from "../services/healthray/notesRead.js";
import { distance, plainName } from "../services/pastedVisit/medicineNames.js";
import { draftOf } from "../services/pastedVisit/draft.js";
import { parseNote } from "../services/pastedVisit/noteParser.js";
import { insertMedicines } from "../services/pastedVisit/save.js";
import { invalidatePatientSummaries } from "../services/summaryCache.js";

const args = process.argv.slice(2);
const write = args.includes("--write");
const printedFolder = args.find((a) => a.startsWith("--printed="))?.split("=")[1];
const only = args.filter((a) => !a.startsWith("--")).map(Number);
const PAUSE_MS = 200;
const SINCE = "2026-06-01";
const AUDIT_ACTION = "visit.note_medicines_corrected";
const STOP_REASON = "Not in latest prescription";

if (!printedFolder || only.some((id) => !Number.isInteger(id)) || (write && !only.length)) {
  console.error(
    "Use: correct-changed-note-medicines.mjs --printed=<folder of <appointment id>.txt> [--write] [appointment id…]",
  );
  process.exit(1);
}

const VISITS_SQL = `
  SELECT a.id, a.patient_id, a.consultation_id, a.appointment_date::text AS day, a.doctor_name,
         a.status, a.healthray_clinical_notes AS note, a.healthray_medications AS visit_medicines,
         c.con_data->'medications_confirmed' AS consult_medicines, p.file_no,
         (SELECT jsonb_agg(jsonb_build_object(
                   'id', m.id, 'name', m.name, 'dose', m.dose, 'frequency', m.frequency,
                   'timing', m.timing, 'instructions', m.instructions, 'source', m.source,
                   'key', UPPER(COALESCE(m.pharmacy_match, m.name)), 'row', to_jsonb(m),
                   'stopped_before', EXISTS (
                     SELECT 1 FROM medications o
                      WHERE o.patient_id = m.patient_id AND o.is_active = FALSE
                        AND UPPER(COALESCE(o.pharmacy_match, o.name))
                            = UPPER(COALESCE(m.pharmacy_match, m.name))),
                   'last', GREATEST(m.last_prescribed_date, m.started_date)::text) ORDER BY m.id)
            FROM medications m WHERE m.patient_id = a.patient_id AND m.is_active
             AND m.external_doctor IS NULL) AS current
    FROM appointments a
    JOIN patients p ON p.id = a.patient_id
    LEFT JOIN consultations c ON c.id = a.consultation_id
   WHERE a.appointment_date >= $1::date
     AND ($2::int[] IS NULL OR a.id = ANY ($2))
     AND a.status IN ('seen', 'completed')
     AND LENGTH(COALESCE(a.healthray_clinical_notes, '')) > 20
     AND NOT ${SCRIBE_NOTES_SQL("a")}
     AND COALESCE(a.notes_read_status, '') NOT IN ('scribe', 'skipped_date_mismatch')
     AND NOT EXISTS (SELECT 1 FROM appointments other
                      WHERE other.patient_id = a.patient_id AND other.id <> a.id
                        AND other.status IN ('seen', 'completed', 'checkedin', 'in_visit', 'in-progress')
                        AND other.appointment_date >= a.appointment_date)
     AND NOT EXISTS (SELECT 1 FROM documents d
                      WHERE d.patient_id = a.patient_id AND d.doc_type = 'prescription'
                        AND d.source IN ('visit', 'scribe') AND d.doc_date >= a.appointment_date)
     AND NOT EXISTS (SELECT 1 FROM giniflow_visits v
                      WHERE v.patient_id = a.patient_id AND v.visit_date > a.appointment_date)
     AND NOT EXISTS (SELECT 1 FROM giniflow_visits v
                       LEFT JOIN giniflow_visit_events e ON e.visit_id = v.id
                       LEFT JOIN giniflow_rx_items i ON i.visit_id = v.id
                      WHERE v.patient_id = a.patient_id AND v.visit_date >= a.appointment_date
                        AND (i.visit_id IS NOT NULL
                             OR (e.status = 'doctor_done' AND e.meta ? 'consultation_id')))
   ORDER BY a.appointment_date, a.id`;

const NAME_END =
  /\s+(?:\d+\s*K\b|ONCE|TWICE|THRICE|ONE|EVERY|WITH|FOR|TO|AT|ON|IM|THREE|EACH)\b.*$|\s+\d[\d.+/]*\s*\)?$/i;
const NOT_A_MEDICINE = /\/\s*TAB\b|\bEMSET\b.*\bRANTAC\b/i;
const FINISHED_COURSE = /\bIV OVER\b|\bINFUSION\b|\bTHEN\s+(?:STOP|REPEAT)\b|\bSTAT\b/i;
const NOT_A_DRUG = /DIET|KCAL|STEPS|WALK|EXERCISE|ACTIVITY|CANDY|COCONUT/i;
const TREATMENT_HEADING = /^\W*(?:TREATMENT|MEDICATIONS?)\s*:?\W*$/i;
const SAME_TREATMENT =
  /\bCONTINUE\s+(?:REST|SAME|ALL|OTHER|PREVIOUS)|\bREST\s+(?:ALL|SAME|OF)|\bSAME\s+(?:TREATMENT|MEDIC)|\bCST\b/i;
const DOSE = /^\d[\d.,/+\s]*(?:MG|GM|MCG|UNITS?|IU|ML|K)\b/i;
const CLASSES = [
  [
    "GLP-1",
    /MOUNJ[AE]RO|MONJAURO|TIRZE|S[EY]MBOLIC|YURPEAK|SEMA|WEGOVY|OZEMPIC|WYNTIDE|SUNDAE|RYBELSUS/i,
  ],
  ["basal insulin", /AW\w*L[IY]\b|LANTUS|TRESIBA|TOUJEO|RYZODEG|BASALOG/i],
  ["mealtime insulin", /FIASP|NOVORAPID|LISPRO|HUMALOG|ACTRAPID/i],
  ["SGLT2", /DAPLO|DAPANORM|OXRA|EMPH?A|COSPIAQ|LINAXA (?:D|E)|SITACIP D|IS\w+ D|GIBTULIO/i],
  ["DPP-4", /LINAXA|SITACIP|IS\w*TAMET|\bSM\b|GIBTULIO|TRIO FORTE/i],
  ["sulfonylurea", /GLIZID|DIAMICRON|RECLIMET|AZULIX|GLUCONORM/i],
  ["statin", /ATCHOL|ATORVA|ROSULESS|LIPIROS|ROSEDAY|ECOSPRIN GOLD|ECOSPRIN AV/i],
  ["ARB", /TELMA|TELVAS|TELMI|CTD T|CILACAR T|CONCOR (?:T|AM)|TSART|ARBITEL/i],
];

const flat = (text) =>
  String(text ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

const numbers = (dose) =>
  (
    String(dose ?? "")
      .toUpperCase()
      .replace(/,(?=\d{3})/g, "")
      .replace(/(\d+(?:\.\d+)?)\s*(?:GM|G|K)\b/g, (_, n) => String(n * 1000))
      .match(/\d+(?:\.\d+)?/g) ?? []
  ).map(Number);

const words = (name) => {
  const [brand = "", ...rest] = String(name)
    .toUpperCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/^(?:TAB|INJ|CAP|SYP|INJECTION|TABLET)\b\.?\s*/, "")
    .replace(/\s+\d[\d,./:+]*\s*(?:K|MG|GM|MCG|UNITS)?$/, "")
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  return { brand, rest: rest.join("") };
};

const closeBrand = (a, b) =>
  a === b ||
  (Math.min(a.length, b.length) >= 5 &&
    Math.abs(a.length - b.length) <= 1 &&
    distance(a, b) <= (Math.min(a.length, b.length) >= 7 ? 2 : 1));

const sameName = (a, b) => {
  if (plainName(a) === plainName(b)) return true;
  const [x, y] = [words(a), words(b)];
  return x.rest === y.rest && closeBrand(x.brand, y.brand);
};

function treatmentIn(note) {
  const lines = note.split("\n").map((line) => line.trim());
  const start = lines.findLastIndex((line) => TREATMENT_HEADING.test(line));
  return start < 0 ? null : lines.slice(start + 1).filter(Boolean);
}

const mentions = (lines, name) => {
  const { brand } = words(name);
  return lines.some((line) =>
    line
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .some((word) => closeBrand(word, brand)),
  );
};

function printedLines(lines, medicine, printed) {
  const { brand } = words(medicine.name);
  const at = lines.findIndex((line) => line.toUpperCase().includes(brand));
  if (at < 0) return false;
  const doses = lines.slice(at + 1, at + 4).filter((line) => /^\W*\d+\s*UNITS?\b/i.test(line));
  return [lines[at], ...doses].every((line) => printed.includes(flat(line)));
}

const TWO_ON_ONE_LINE =
  /^(\W*(?:TAB|CAP|INJ)\b.*\b(?:BED ?TIME|\d\s*[AP]M))\s+(?=(?:TAB|CAP|INJ)\b)/gim;
const NAME_WITH_STRENGTH =
  /^(.*?[A-Z)])\s+(\d[\d.]*(?:\s*[/+]\s*\d[\d.]*)*)(?![\d.]*D\b)\)?\s*(M?MG|MCG|TAB)?.*$/i;
const PREMIX = /\b(?:30[/:]70|50[/:]50)\b/;

const cleaned = (medicine) => {
  const base = medicine.name.replace(NAME_END, "").trim();
  const split = PREMIX.test(medicine.name) ? null : NAME_WITH_STRENGTH.exec(medicine.name);
  const name = split && split[1].length <= base.length ? split[1].trim() : base;
  const unit = /^MM?G$/i.test(split?.[3] ?? "") ? "MG" : (split?.[3] ?? "");
  const strength = split && (unit || /[/+]/.test(split[2])) ? split[2].replace(/\s/g, "") : null;
  return {
    ...medicine,
    name,
    dose: medicine.dose?.replace(/,G$/i, " MG") || (strength ? `${strength} ${unit}`.trim() : null),
    instructions: medicine.instructions || (name === medicine.name ? null : medicine.name),
  };
};

const GLP1 = CLASSES[0][1];
const WEEKLY = /WEEK/i;
const PEN_SIZE = /\bPEN\b/i;
const classesOf = (name) => CLASSES.filter(([, re]) => re.test(name)).map(([label]) => label);
const sharesClass = (a, b) => classesOf(a).some((label) => classesOf(b).includes(label));
const nameIsClear = ({ name }) =>
  /^[A-Z]/i.test(name) && (!/\d/.test(name.replace(/\([^)]*\)/g, "")) || PREMIX.test(name));

function isFinished({ instructions }, day) {
  const days = /\bFOR\s+(\d+)\s*DAYS?\b/i.exec(instructions ?? "");
  if (!days || /\bTHEN\b/i.test(instructions)) return false;
  return Date.parse(day) + Number(days[1]) * 86400000 < Date.now();
}

function sameDose(medicine, was) {
  if (PEN_SIZE.test(medicine.dose ?? "")) return true;
  const next = numbers(medicine.dose);
  const now = numbers(was.dose);
  if (!next.length) return true;
  const cutShort = /\bFOR\s*$/i.test(medicine.instructions ?? "");
  if (cutShort && next[0] === now[0]) return true;
  const line = [...numbers(medicine.instructions), ...next];
  if (next.every((n) => now.includes(n)) && now.every((n) => line.includes(n))) return true;
  return (
    /\bHALF\b/i.test(medicine.instructions ?? "") && now.length === 1 && now[0] * 2 === next[0]
  );
}

const TIMES = { 1: "OD", 2: "BD", 3: "TDS" };

function withFrequency(medicine, was) {
  const line = medicine.instructions ?? "";
  const doses = String(medicine.dose ?? "").split(" + ").length;
  if (doses > 1) return { ...medicine, frequency: TIMES[doses] };
  const interval = /\bONCE\s+(?:IN\s+)?(?:EVERY\s+)?(\d+)\s*(?:TH)?\s*DAYS?\b/i.exec(line);
  if (interval) return { ...medicine, frequency: `Once in ${interval[1]} days` };
  if (medicine.frequency || WEEKLY.test(was?.frequency ?? "")) return medicine;
  const timed = String(medicine.timing ?? "")
    .split(/,|\bAND\b/i)
    .filter((part) => /\d|BEFORE|AFTER|BED|STOMACH/i.test(part)).length;
  const count = Math.max(timed, line.match(/\bBEFORE\b/gi)?.length ?? 0);
  return { ...medicine, frequency: TIMES[count] ?? null };
}

const withLine = (medicine, was) =>
  was?.instructions && !medicine.instructions
    ? {
        ...medicine,
        instructions: [medicine.name, medicine.dose, medicine.frequency, medicine.timing]
          .filter(Boolean)
          .join(" "),
      }
    : medicine;

function planFor(visit) {
  const held = (reason) => ({ held: reason, update: [], add: [], stop: [], review: [] });
  const note = visit.note.replace(/\r/g, "").replace(TWO_ON_ONE_LINE, "$1\n- ");
  const dates = analyzeFollowUpDates(note, visit.day);
  if (dates.hasAny && !dates.matchesApptDate) return held("note is for another date");
  const lines = treatmentIn(note);
  if (!lines) return held("no treatment heading");
  const file = `${printedFolder}/${visit.id}.txt`;
  if (!existsSync(file)) return held("no printed prescription");
  const printed = flat(readFileSync(file, "utf8").replace(/^.*Page \| \d+.*$/gm, ""));
  const all = draftOf(parseNote(note, visit.day, visit.doctor_name), note, visit.day)
    .medications.filter((m) => !NOT_A_MEDICINE.test(m.name))
    .map(cleaned);
  if (!all.length) return held("no medicines read from the note");
  const unprinted = all.filter((m) => !printedLines(lines, m, printed));
  if (unprinted.length) {
    return held(`printed prescription differs: ${unprinted.map((m) => m.name).join(", ")}`);
  }
  const current = visit.current ?? [];
  const ongoing = all.filter(
    (m) => !FINISHED_COURSE.test(`${m.instructions} ${m.frequency}`) && !isFinished(m, visit.day),
  );
  const pairs = ongoing.map((medicine) => ({
    medicine,
    was:
      current.find((m) => plainName(m.key) === plainName(medicine.name)) ??
      current.find((m) => sameName(m.key, medicine.name) || sameName(m.name, medicine.name)),
  }));
  const sparse = all.length * 2 < current.length;
  const othersContinue = SAME_TREATMENT.test(lines.join("\n"));
  const absent = current.filter(
    (m) =>
      m.source === "healthray" &&
      m.last === visit.day &&
      !NOT_A_DRUG.test(m.name) &&
      !pairs.some(({ was }) => was === m) &&
      !all.some((x) => sameName(m.name, x.name)) &&
      (!mentions(lines, m.name) ||
        pairs.some(
          ({ medicine, was }) =>
            !was && closeBrand(words(medicine.name).brand, words(m.name).brand),
        )),
  );
  const candidates = pairs
    .filter(({ medicine, was }) => !was || !sameDose(medicine, was))
    .map(({ medicine, was }) => {
      const replaced = was ?? absent.find((m) => GLP1.test(m.name) && GLP1.test(medicine.name));
      const weekly = GLP1.test(medicine.name) && WEEKLY.test(replaced?.frequency ?? "");
      const next =
        weekly && !medicine.frequency ? { ...medicine, frequency: "Once weekly" } : medicine;
      return { medicine: withLine(withFrequency(next, was), was), was, stated: next.frequency };
    });
  const unclear = candidates.filter(
    ({ medicine, stated }) =>
      !nameIsClear(medicine) ||
      /\d\s+AND\s+\d+\s*(?:MG|MCG)/i.test(medicine.instructions ?? "") ||
      (GLP1.test(medicine.name) && !WEEKLY.test(stated ?? "")),
  );
  const sure = candidates.filter((c) => !unclear.includes(c));
  const update = sure.filter(({ was }) => was);
  const add = sure.filter(({ was }) => !was);
  const toStop = absent.filter(
    (m) =>
      !unclear.some((c) => sharesClass(m.name, c.medicine.name)) &&
      (!(sparse || othersContinue) ||
        add.some(({ medicine }) => sharesClass(m.name, medicine.name))),
  );
  const stop = toStop.filter((m) => !m.stopped_before);
  const written = lines.filter((line) => /^\W*(?:TAB|CAP|INJ|SYP)\b/i.test(line)).length;
  if (written > all.length + 2) {
    return held(`only ${all.length} of ${written} medicine lines were read`);
  }
  const review = toStop
    .filter((m) => m.stopped_before)
    .map((m) => `not in note, stop by hand: ${m.name}`);
  for (const { medicine } of unclear) review.push(`not saved, unclear: ${show(medicine)}`);
  if (sparse) {
    const kept = absent.filter((m) => !stop.includes(m)).map((m) => m.name);
    review.push(`few medicines in note, kept: ${kept.join(", ") || "-"}`);
  }
  if (othersContinue) review.push("note says to continue other treatment");
  for (const { medicine } of [...update, ...add]) {
    if (medicine.dose && !DOSE.test(medicine.dose)) {
      review.push(`dose unclear: ${medicine.name} ${medicine.dose}`);
    }
  }
  const after = [
    ...current.filter((m) => !stop.includes(m)).map((m) => m.name),
    ...add.map(({ medicine }) => medicine.name),
  ];
  const changed = [...update, ...add].length || stop.length;
  for (const [label, re] of changed ? CLASSES : []) {
    const same = after.filter((name) => re.test(name));
    if (same.length > 1) review.push(`two of ${label}: ${same.join(", ")}`);
  }
  return { all, update, add, stop, review, after };
}

const show = (m) =>
  [m.name, m.dose, m.frequency, m.timing, m.instructions].map((v) => v || "-").join(" | ");

function print(visit, plan) {
  console.log(`\n${visit.file_no} · visit ${visit.day} · appointment ${visit.id}`);
  if (plan.held) return console.log(`  HELD ${plan.held}`);
  for (const { medicine, was } of plan.update) {
    console.log(
      `  change: ${was.name} ${was.dose || "-"} ${was.frequency || ""} → ${show(medicine)}`,
    );
  }
  for (const { medicine } of plan.add) console.log(`  add: ${show(medicine)}`);
  for (const m of plan.stop) console.log(`  stop: ${m.name} ${m.dose || ""}`);
  for (const reason of plan.review) console.log(`  REVIEW ${reason}`);
}

const visitsToCorrect = async (db, ids) =>
  (await db.query(VISITS_SQL, [SINCE, ids.length ? ids : null])).rows;

async function correct(db, id) {
  const [visit] = await visitsToCorrect(db, [id]);
  if (!visit) return null;
  await db.query("SELECT 1 FROM patients WHERE id = $1 FOR NO KEY UPDATE", [visit.patient_id]);
  const plan = planFor(visit);
  const changes = plan.update.length + plan.add.length + plan.stop.length;
  if (plan.held || !changes) return null;
  if (plan.stop.length) {
    const { rowCount } = await db.query(
      `UPDATE medications
          SET is_active = FALSE, stopped_date = CURRENT_DATE, stop_reason = $3, updated_at = NOW()
        WHERE patient_id = $1 AND id = ANY ($2::int[]) AND is_active`,
      [visit.patient_id, plan.stop.map((m) => m.id), STOP_REASON],
    );
    if (rowCount !== plan.stop.length) throw new Error(`${visit.file_no}: a medicine changed`);
  }
  await insertMedicines(
    db,
    {
      patientId: visit.patient_id,
      consultationId: visit.consultation_id,
      appointmentId: visit.id,
    },
    {
      visit_date: visit.day,
      medications: [...plan.update, ...plan.add].map(({ medicine, was }) =>
        was ? { ...medicine, name: was.key } : medicine,
      ),
    },
  );
  await db.query(
    `UPDATE appointments SET healthray_medications = $2::jsonb, updated_at = NOW() WHERE id = $1`,
    [visit.id, JSON.stringify(plan.all)],
  );
  if (visit.consultation_id) {
    await db.query(
      `UPDATE consultations
          SET con_data = COALESCE(con_data, '{}'::jsonb)
                         || jsonb_build_object('medications_confirmed', $2::jsonb)
        WHERE id = $1`,
      [visit.consultation_id, JSON.stringify(plan.all)],
    );
  }
  await db.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
     VALUES (NULL, $1, 'patient', $2, $3)`,
    [
      AUDIT_ACTION,
      visit.patient_id,
      JSON.stringify({
        appointment_id: visit.id,
        visit_date: visit.day,
        changed: plan.update.map(({ medicine, was }) => ({ was, dose: medicine.dose })),
        added: plan.add.map(({ medicine }) => medicine.name),
        stopped: plan.stop,
        previous_visit_medicines: visit.visit_medicines,
        previous_consult_medicines: visit.consult_medicines,
      }),
    ],
  );
  return { patientId: visit.patient_id, plan };
}

async function run(id) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const done = await correct(db, id);
    await db.query(write ? "COMMIT" : "ROLLBACK");
    if (!done) return "skipped, nothing to correct or held";
    if (write) await invalidatePatientSummaries(done.patientId).catch(() => {});
    const { update, add, stop } = done.plan;
    return `${write ? "saved" : "rehearsed and rolled back"}: ${update.length} changed, ${add.length} added, ${stop.length} stopped`;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

try {
  const visits = await visitsToCorrect(pool, only);
  const planned = visits.map((visit) => [visit, planFor(visit)]);
  const wrong = planned.filter(
    ([, p]) => p.held || p.review.length || p.update.length || p.add.length || p.stop.length,
  );
  console.log(`${visits.length} visit(s) checked, ${wrong.length} listed`);
  for (const [visit, plan] of wrong) {
    print(visit, plan);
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
