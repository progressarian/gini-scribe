import { collectNoteDates, parseLabDateChecked } from "../../utils/labDate.js";
import { stripFormPrefix } from "../medication/normalize.js";
import { stripPlusSuffix, isAbsentFinding } from "../healthray/db.js";

const VITAL_KEYS = {
  height: "height",
  weight: "weight",
  bmi: "bmi",
  bpSys: "bp_sys",
  bpDia: "bp_dia",
  waist: "waist",
  bodyFat: "body_fat",
};

const text = (value) => {
  const trimmed = String(value ?? "").trim();
  return trimmed.toLowerCase() === "null" ? "" : trimmed;
};

function vitalsOf(entries, visitDate) {
  const undated = entries.filter((v) => !text(v.date));
  const today = entries.filter((v) => text(v.date) === visitDate);
  const vitals = {};
  for (const entry of [...undated, ...today]) {
    for (const [from, to] of Object.entries(VITAL_KEYS)) {
      if (Number(entry[from]) > 0) vitals[to] = Number(entry[from]);
    }
  }
  return vitals;
}

function labDateOf(raw, visitDate, noteDates) {
  if (/\btoday\b/i.test(text(raw))) return visitDate;
  const { date } = parseLabDateChecked(raw, null);
  return date && (date === visitDate || noteDates.has(date)) ? date : null;
}

export function draftOf(parsed, note, visitDate) {
  const noteDates = collectNoteDates(note);
  return {
    vitals: vitalsOf(parsed?.vitals ?? [], visitDate),
    diagnoses: (parsed?.diagnoses ?? [])
      .filter((d) => text(d.name))
      .map((d) => ({
        name: stripPlusSuffix(d.name).replace(/\s*-+$/, ""),
        details: [text(d.details), text(d.since) && `Since ${text(d.since)}`]
          .filter(Boolean)
          .join(", "),
        status: isAbsentFinding(d) ? "Absent" : "Present",
      })),
    labs: (parsed?.labs ?? [])
      .filter((l) => text(l.test) && text(l.value))
      .map((l) => ({
        test: text(l.test),
        value: text(l.value),
        unit: text(l.unit),
        date: labDateOf(l.date, visitDate, noteDates),
      })),
    medications: (parsed?.medications ?? [])
      .filter((m) => text(m.name))
      .map((m) => {
        const { name, form } = stripFormPrefix(text(m.name));
        return {
          name: name || text(m.name),
          form: form || text(m.form),
          dose: text(m.dose),
          frequency: text(m.frequency),
          timing: text(m.timing),
          when_to_take: m.when_to_take ?? [],
          days_of_week: m.days_of_week ?? [],
          route: text(m.route),
          instructions: text(m.instructions),
        };
      }),
    previous_medications: (parsed?.previous_medications ?? [])
      .filter((m) => text(m.name))
      .map((m) => ({
        name: text(m.name),
        dose: text(m.dose),
        frequency: text(m.frequency),
        status: text(m.status),
        reason: text(m.reason),
      })),
    tests: [
      ...new Set((parsed?.investigations_to_order ?? []).map((t) => text(t.name)).filter(Boolean)),
    ],
    follow_up_date: parsed?.follow_up?.date ?? null,
    follow_up_with: text(parsed?.follow_up_with) || text(parsed?.follow_up?.notes),
    advice: text(parsed?.advice),
  };
}
