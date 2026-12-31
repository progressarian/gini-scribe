import { extractFollowUpFromNote } from "../healthray/parser.js";
import { formatDate } from "../../../shared/dateFormat.js";

const NOISE_RE = /^(diploma\b.*|diabetologist|endocrinologist|\*\*online consultation.*)$/i;
const DATED_BLOCK_RE =
  /(?:FOLLOW\s*-?\s*UP|\b(?:F\/?U|VISIT|SEEN|LABS?|OBSERVATIONS?|RECORD))\b[^\d\n]{0,20}(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/i;
const NEXT_VISIT_RE = /\bNEXT\s+FOLLOW|\bSCHEDULED\b/i;
const TESTS_DUE_RE = /^\W*(?:FOLLOW\s*-?\s*UP|REVIEW)\s+WITH\s+(.+)$/i;
const SECTIONS = [
  ["previous", /^\W*(?:PREVIOUS|PAST)\s+(?:MEDICATIONS?|MEDICINES?|TREATMENT)\b\s*:?-?/i],
  [
    "treatment",
    /^\W*(?:CURRENT\s+)?(?:TREATMENT(?:\s+PLAN)?|MEDICATIONS?|PRESCRIPTION|RX)\s*:?-?\s*$/i,
  ],
  ["treatment", /^\W*TREATMENT\s*:/i],
  ["advice", /^\W*(?:ADVICE(?!\s*:?\s*(?:TAB|CAP|INJ|SYP)\b)|GOALS)\b\s*:?/i],
  ["history", /^\W*(?:MEDICAL|BRIEF|FAMILY|PAST)\s+HISTORY\b/i],
  ["vitals", /^\W*(?:VITAL SIGNS|VITALS|OBSERVATIONS?|EXAMINATION)\b/i],
  ["diagnosis", /^\W*DIAGNOS[IE]S\b/i],
];

const CONDITIONS = [
  ["Type 2 DM", /(?:TYPE\s*(?:2|II)\s*(?:DM|DIABETES(?:\s+MELLITUS)?)|T2\s*DM)/],
  ["Type 1 DM", /(?:TYPE\s*(?:1|I)\s*(?:DM|DIABETES(?:\s+MELLITUS)?)|T1\s*DM)/],
  ["Prediabetes", /PRE\s*-?\s*DIABETES/],
  ["Dual adiposity", /DUAL\s+ADIPOSITY/],
  ["Obesity", /OBESITY/],
  ["Neuropathy", /NEUROPATHY/, true],
  ["Nephropathy", /NEPHROPATHY/, true],
  ["Retinopathy", /RETINOPATHY/, true],
  ["CAD", /CAD/, true],
  ["CVD", /CV[DA]/, true],
  ["PVD", /PVD/, true],
  ["Dyslipidemia", /DYSLIPIDA?EMIA/],
  ["MASLD", /MASLD|NAFLD/],
  ["Hypertension", /HYPERTENSION|\bHTN\b/],
  ["Hypothyroidism", /HYPOTHYROIDISM/],
  ["Hyperthyroidism", /HYPERTHYROIDISM/],
  ["CKD", /\bCKD\b/],
  ["PCOS", /\bPCO[SD]\b/],
  ["Obstructive sleep apnea", /\bOSAS?\b/],
  ["Osteoporosis", /OSTEOPOROSIS/],
  ["Gout", /\bGOUT\b/],
];

const SEPARATOR = String.raw`\s*[:=-]*\s*`;
const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
const reading = (names) => new RegExp(`(?<![A-Z])(?:${names})${SEPARATOR}${NUMBER}`, "i");
const VITALS = [
  ["height", reading("HEIGHT|HT|H")],
  ["weight", reading("WEIGHT|WT|W")],
  ["bmi", reading("BMI")],
  ["waist", reading("W\\.?\\s*C\\.?|WAIST")],
  ["bodyFat", reading("BODY\\s*FAT|B\\.?F\\.?")],
];
const BP_RE = /(?<![A-Z])B\.?P\.?\s*[:=-]*\s*(\d{2,3})\s*\/\s*(\d{2,3})/i;

const LABS = [
  ["HbA1c", "HB\\s*A1C"],
  ["FBG", "FBG|FBS|FPG"],
  ["PPBG", "PPBG|PPBS|PPG|PP"],
  ["Non-HDL", "NON\\s*-?\\s*HDL|NHDL"],
  ["LDL", "LDL"],
  ["HDL", "HDL"],
  ["Triglycerides", "TRIGLYCERIDES|TGL?"],
  ["Total Cholesterol", "TOTAL\\s+CHOL(?:ESTEROL)?|T\\.?\\s*CHOL"],
  ["UACR", "UACR|URINE\\s+ACR"],
  ["Creatinine", "S\\.?\\s*CREAT(?:ININE)?|CREAT(?:ININE)?"],
  ["eGFR", "E\\s*-?\\s*GFR"],
  ["FPI", "FPI"],
  ["C-Peptide", "C\\s*-?\\s*PEPTIDE"],
  ["HOMA-IR", "HOM[AO]\\s*-?\\s*IR"],
  ["HOMA-Beta", "HOM[AO]\\s*-?\\s*BETA"],
  ["TSH", "TSH"],
  ["Free T3", "FT3|FREE\\s+T3"],
  ["Free T4", "FT4|FREE\\s+T4"],
  ["SGOT", "SGOT|AST"],
  ["SGPT", "SGPT|ALT"],
  ["Hemoglobin", "HB|HAEMOGLOBIN|HEMOGLOBIN"],
  ["Uric Acid", "URIC\\s+ACID"],
  ["Vitamin D", "VIT(?:AMIN)?\\.?\\s*D3?"],
  ["Vitamin B12", "VIT(?:AMIN)?\\.?\\s*B12|B12"],
  ["Ferritin", "FERRITIN"],
].map(([name, names]) => [
  name,
  new RegExp(
    `(?<![A-Z-]|NON\\s)(?:${names})(?![A-Z])${SEPARATOR}${NUMBER}\\s*(%|MG\\/DL|NG\\/ML|MMOL\\/L)?`,
    "i",
  ),
]);

const FORMS = [
  ["Tablet", "TAB(?:LET)?S?"],
  ["Capsule", "CAP(?:SULE)?S?"],
  ["Injection", "INJ(?:ECTION)?(?!\\s+SITE)"],
  ["Syrup", "SY(?:RU)?P"],
  ["Drops", "(?:EYE\\s+)?DROPS?"],
  ["Sachet", "SACHETS?"],
  ["Cream", "CREAM"],
  ["Ointment", "OINT(?:MENT)?"],
  ["Gel", "GEL"],
  ["Inhaler", "INHALER"],
  ["Powder", "POWDER"],
].map(([form, names]) => [form, new RegExp(`^[\\s•*-]*(?:${names})\\b\\.?\\s*`, "i")]);
const CONTINUES_RE =
  /^(?:\d+(?:\.\d+)?\s*(?:UNITS?|MG|ML|IU)|BEFORE|AFTER|WITH|AT|ONCE|TWICE|DAILY|SUBCUTANEOUS)\b/i;
const DOSE_RES = [
  /\(\s*(\d[^)]*)\)\s*(MG|MCG|ML|UNITS?|IU)?/i,
  /(\d[\d.,]*(?:\s*[+/]\s*\d[\d.,]*)*\s*(?:K\s*)?(?:UNITS?|MG|MCG|GMS?|G|ML|IU))\b/i,
];
const DOSE_AMOUNT_RE = /\d[\d.,]*\s*(?:K\s*)?(?:UNITS?|MG|MCG|GMS?|G|ML|IU)\b/gi;
const PART_DOSE_RE = /\bHALF\b|\bTHEN\b|\bFOR\s+\d+\s+(?:DAYS?|WEEKS?|MONTHS?)\b/i;
const FREQUENCY_RE =
  /\b(ONCE\s+IN\s+\d+\s+DAYS|ONCE\s+IN\s+(?:A\s+)?WEEK|(?:ONCES?|TWICE|THRICE)\s+(?:DAILY|A\s+DAY|A\s+WEEK|WEEKLY)|(?:THREE|FOUR)\s+TIMES\s+A\s+DAY|ALTERNATE\s+DAYS?|WEEKLY|DAILY|OD|BD|TDS|QID|HS|SOS)\b/i;
const TIMING_RE =
  /(?:\b\d+\s*(?:MIN(?:UTE)?S?|HOURS?|HRS?)\s+)?\b(?:BEFORE|AFTER|WITH)\s+(?:BREAKFAST|LUNCH|DINNER|MEALS?|FOOD|MILK)\b|\bAT\s+(?:\d{1,2}(?::\d{2})?\s*[AP]M(?:\s*(?:,|&|\bAND\b)\s*(?:AT\s+)?\d{1,2}(?::\d{2})?\s*[AP]M)*|BEDTIME|NIGHT)\b|\bEMPTY\s+STOMACH\b/gi;
const PILLS = [
  ["Before breakfast", /BEFORE\s+BREAKFAST/i],
  ["After breakfast", /AFTER\s+BREAKFAST/i],
  ["Before lunch", /BEFORE\s+LUNCH/i],
  ["After lunch", /AFTER\s+LUNCH/i],
  ["Before dinner", /BEFORE\s+DINNER/i],
  ["After dinner", /AFTER\s+DINNER/i],
  ["At bedtime", /BEDTIME|\bHS\b/i],
  ["With milk", /WITH\s+MILK/i],
  ["Fasting", /EMPTY\s+STOMACH/i],
  ["SOS only", /\bSOS\b/i],
];

const MORE_READINGS_RE = /^(?:\s*,\s*\d+(?:\.\d+)?(?![\d.]*\s*[A-Z/]))+/i;

const pad = (n) => String(n).padStart(2, "0");
const isoOf = ([, day, month, year]) =>
  `${year.length === 2 ? `20${year}` : year}-${pad(month)}-${pad(day)}`;

const UNIT_DOSE_RE = /(?<!\bBY\s+)\b\d+(?:\.\d+)?\s*UNITS?\b/gi;

function doseOf(text) {
  const unitDoses = text.match(UNIT_DOSE_RE) ?? [];
  if (unitDoses.length > 1) {
    return { index: text.indexOf(unitDoses[0]), dose: unitDoses.join(" + ") };
  }
  const bracketed = DOSE_RES[0].exec(text);
  const afterBracket =
    bracketed && DOSE_RES[1].exec(text.slice(bracketed.index + bracketed[0].length));
  if (afterBracket?.index <= 1) return { index: bracketed.index, dose: afterBracket[1] };
  if (bracketed) {
    return { index: bracketed.index, dose: [bracketed[1], bracketed[2]].filter(Boolean).join(" ") };
  }
  const plain = DOSE_RES[1].exec(text);
  return plain ? { index: plain.index, dose: plain[1] } : { index: text.length, dose: "" };
}

const hasUnreadWords = (text, parts) =>
  /[A-Z]{3}/i.test(parts.filter(Boolean).reduce((left, part) => left.replace(part, " "), text));

const needsFullLine = (text, parts) =>
  PART_DOSE_RE.test(text) ||
  (text.match(DOSE_AMOUNT_RE) ?? []).length > 1 ||
  hasUnreadWords(text, parts);

function medicineOf(form, text) {
  const { index, dose } = doseOf(text);
  const frequency = FREQUENCY_RE.exec(text);
  const timings = [...text.matchAll(TIMING_RE)];
  const nameEnd = Math.min(
    index,
    frequency?.index ?? text.length,
    timings[0]?.index ?? text.length,
  );
  const name = text
    .slice(0, nameEnd)
    .replace(/[\s,.:(-]+$/, "")
    .replace(/\s+S\/?C$/i, "");
  if (!/[A-Z]{3}/i.test(name)) return null;
  return {
    name,
    form,
    dose,
    frequency: frequency?.[0] ?? "",
    timing: timings.map((t) => t[0]).join(", "),
    when_to_take: PILLS.filter(([, re]) => re.test(text)).map(([pill]) => pill),
    days_of_week: [],
    route: /\bS\/?C\b/i.test(text) ? "SC" : "",
    instructions: needsFullLine(text, [name, dose, frequency?.[0], ...timings.map((t) => t[0])])
      ? text.trim()
      : "",
  };
}

function readTreatment(lines) {
  const medicines = [];
  const rest = [];
  for (const line of lines) {
    const form = FORMS.find(([, re]) => re.test(line));
    const last = medicines.at(-1);
    if (form) medicines.push({ form: form[0], text: line.replace(form[1], ""), open: true });
    else if (last?.open && CONTINUES_RE.test(line)) last.text += ` ${line}`;
    else {
      if (last) last.open = false;
      rest.push(line);
    }
  }
  return {
    medications: medicines.map((m) => medicineOf(m.form, m.text)).filter(Boolean),
    rest,
  };
}

function readDiagnoses(lines) {
  const text = lines.join("\n").toUpperCase();
  const diagnoses = [];
  const unclear = [];
  for (const [name, re, needsSign] of CONDITIONS) {
    const match = new RegExp(`(?:${re.source})\\s*(\\([^()\\n]*\\))?\\s*([+-](?!\\d))?`).exec(text);
    if (!match) continue;
    const details = match[1]?.slice(1, -1).trim() ?? "";
    if (needsSign && !match[2]) {
      unclear.push(
        `${name}${details ? ` (${details})` : ""} has no + or −, so it was left out of the diagnoses.`,
      );
      continue;
    }
    diagnoses.push({
      name,
      details,
      since: "",
      status: match[2] === "-" ? "Absent" : "Present",
    });
  }
  return { diagnoses, unclear };
}

function readPrevious(lines) {
  return lines
    .join(",")
    .split(",")
    .map((entry) => FORMS.reduce((text, [, re]) => text.replace(re, ""), entry).trim())
    .filter((entry) => /[A-Z]{3}/i.test(entry) && !/^NIL$/i.test(entry))
    .map((entry) => {
      const match =
        /^(.*?[A-Z)])\s*[-:]?\s*(\d[\d.+/]*\s*[A-Z]*)?(?:\s+(OD|BD|TDS|QID|HS|SOS))?$/i.exec(entry);
      return {
        name: (match?.[1] ?? entry).trim(),
        dose: match?.[2]?.trim() ?? "",
        frequency: match?.[3] ?? "",
        status: "stopped",
        reason: "",
      };
    });
}

function readMeasurements(lines) {
  const vitals = new Map();
  const labs = new Map();
  const unclear = [];
  for (const { text, date } of lines) {
    const entry = vitals.get(date) ?? { date };
    for (const [key, re] of VITALS) {
      const match = re.exec(text);
      if (match) entry[key] ??= Number(match[1]);
    }
    const bp = BP_RE.exec(text);
    if (bp) {
      entry.bpSys ??= Number(bp[1]);
      entry.bpDia ??= Number(bp[2]);
    }
    vitals.set(date, entry);
    for (const [test, re] of LABS) {
      const match = re.exec(text);
      const key = `${test}|${date}`;
      if (match && !labs.has(key)) {
        labs.set(key, { test, value: match[1], unit: match[2] ?? "", date });
        const more = MORE_READINGS_RE.exec(text.slice(match.index + match[0].length));
        if (more) {
          unclear.push(
            `${test}${date ? ` on ${formatDate(date)}` : ""} has several readings (${match[1]}${more[0].replace(/\s*,\s*/g, ", ")}). Only the first was used.`,
          );
        }
      }
    }
  }
  return { vitals: [...vitals.values()], labs: [...labs.values()], unclear };
}

const plainName = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

export function parseNote(note, visitDate, doctorName) {
  const signature = plainName(doctorName);
  const sections = { diagnosis: [], previous: [], treatment: [], advice: [] };
  const measured = [];
  let section = null;
  let date = "";
  let testsDue = "";

  for (const raw of note.split("\n")) {
    const line = raw.trim();
    if (!line || NOISE_RE.test(line) || (signature && plainName(line) === signature)) continue;
    const due = TESTS_DUE_RE.exec(line);
    if (due && !/\d{1,2}[/.-]\d{1,2}[/.-]\d{2}/.test(line)) {
      testsDue = due[1].replace(/[\s).]+$/, "");
      continue;
    }
    if (NEXT_VISIT_RE.test(line)) continue;
    const block = DATED_BLOCK_RE.exec(line);
    if (block) {
      if (section === "diagnosis") sections.diagnosis.push(line.slice(0, block.index));
      section = null;
      date = isoOf(block);
      measured.push({ text: line.slice(block.index + block[0].length), date });
      continue;
    }
    const heading = SECTIONS.find(([, re]) => re.test(line));
    const content = heading ? line.replace(heading[1], "").trim() : line;
    if (heading) [section] = heading;
    if (!content) continue;
    if (sections[section]) sections[section].push(content);
    else if (section !== "history") measured.push({ text: content, date });
  }

  const treatment = readTreatment(sections.treatment);
  const { diagnoses, unclear } = readDiagnoses(sections.diagnosis);
  const measurements = readMeasurements(measured);
  return {
    diagnoses,
    vitals: measurements.vitals,
    labs: measurements.labs,
    unclear: [...unclear, ...measurements.unclear],
    medications: treatment.medications,
    previous_medications: readPrevious(sections.previous),
    investigations_to_order: testsDue
      .split(",")
      .map((name) => ({ name: name.trim() }))
      .filter((t) => t.name),
    follow_up: extractFollowUpFromNote(note, visitDate),
    follow_up_with: testsDue,
    advice: [...treatment.rest, ...sections.advice].join("\n"),
  };
}
