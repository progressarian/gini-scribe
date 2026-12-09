const DEFAULT_DX_STATUSES = new Set(["present", "active", "new", ""]);

const FORM_PREFIX = [
  [/^(tab|tablet)/i, "TAB"],
  [/^(cap|capsule)/i, "CAP"],
  [/^(inj|injection|insulin)/i, "INJ"],
  [/^(syp|syrup)/i, "SYP"],
];

const clean = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

const upper = (value) => clean(value).toUpperCase();

export const dayOf = (value) => (value ? String(value).slice(0, 10) : "");

export const noteDate = (day) => {
  const [y, m, d] = dayOf(day).split("-").map(Number);
  return y && m && d ? `${d}/${m}/${y}` : "";
};

const section = (title, rows) => {
  const body = rows.filter(Boolean);
  return body.length ? [title, ...body].join("\n") : null;
};

export function diagnosisLine(dx) {
  const label = upper(dx?.label);
  if (!label) return null;
  const status = clean(dx.status).toLowerCase();
  if (status === "absent") return `${label}-`;
  const since = dx.since_year ? ` (SINCE ${dx.since_year})` : "";
  const state = DEFAULT_DX_STATUSES.has(status) ? "" : ` - ${upper(dx.status)}`;
  return `${label}${since}${state}`;
}

const whenToTake = (value) => {
  const list = Array.isArray(value)
    ? value
    : String(value ?? "")
        .replace(/^\{|\}$/g, "")
        .split(",")
        .map((part) => part.replace(/^"|"$/g, ""));
  return list.map(clean).filter(Boolean).join(" AND ");
};

const formPrefix = (form, name) => {
  const match = FORM_PREFIX.find(([pattern]) => pattern.test(clean(form)));
  if (!match) return "";
  return new RegExp(`^${match[1]}\\b`, "i").test(name) ? "" : `${match[1]} `;
};

const withoutRepeats = (parts) =>
  parts.reduce((kept, part) => {
    const lower = part.toLowerCase();
    if (kept.some((k) => k.toLowerCase().includes(lower))) return kept;
    return [...kept.filter((k) => !lower.includes(k.toLowerCase())), part];
  }, []);

export function medicationLine(med) {
  const name = clean(med?.name);
  if (!name) return null;
  const details = withoutRepeats(
    [med.dose, med.frequency, whenToTake(med.when_to_take), med.timing, med.instructions]
      .map(clean)
      .filter(Boolean),
  );
  return upper([`${formPrefix(med.form, name)}${name}`, ...details].join(" "));
}

const pair = (a, b) => (a && b ? `${a}/${b}` : null);

const rounded = (value) => {
  const n = Number(value);
  return value == null || value === "" || !Number.isFinite(n) ? value : String(+n.toFixed(2));
};

export function vitalLines(vitals) {
  if (!vitals) return [];
  return [
    ["HT", vitals.height],
    ["WT", vitals.weight],
    ["BMI", vitals.bmi],
    ["W.C", vitals.waist],
    ["BF", vitals.body_fat],
    ["BP", pair(vitals.bp_sys, vitals.bp_dia)],
    ["STANDING BP", pair(vitals.bp_standing_sys, vitals.bp_standing_dia)],
    ["PULSE", vitals.pulse],
    ["SPO2", vitals.spo2],
    ["RBS", vitals.rbs],
  ]
    .filter(([, value]) => value != null && value !== "")
    .map(([label, value]) => `${label} ${rounded(value)}`);
}

export function labLines(labs) {
  const seen = new Set();
  const out = [];
  for (const lab of labs || []) {
    const name = upper(lab.canonical_name || lab.test_name);
    const value = clean(lab.result ?? lab.result_text);
    if (!name || !value || seen.has(name)) continue;
    seen.add(name);
    out.push([name, value, clean(lab.unit)].filter(Boolean).join(" "));
  }
  return out;
}

export function observationBlocks({ vitalsByDay, labsByDay, visitDay }) {
  const days = [...new Set([...vitalsByDay.keys(), ...labsByDay.keys()])]
    .filter((day) => !visitDay || day <= visitDay)
    .sort();
  return days
    .map((day, index) => {
      const rows = [...vitalLines(vitalsByDay.get(day)), ...labLines(labsByDay.get(day))];
      if (!rows.length) return null;
      const title =
        index === 0 ? `OBSERVATION ON ${noteDate(day)}` : `FOLLOW UP ON ${noteDate(day)}`;
      return section(title, rows);
    })
    .filter(Boolean);
}

export function followUpLines(plan) {
  if (!plan) return [];
  const followUp = plan.follow_up || {};
  const tests = (plan.investigations_to_order || [])
    .map((t) => upper(typeof t === "string" ? t : t?.name))
    .filter(Boolean);
  const when = followUp.date
    ? `FOLLOW UP ON ${noteDate(followUp.date)}`
    : followUp.timing
      ? `FOLLOW UP AFTER ${upper(followUp.timing)}`
      : tests.length
        ? "FOLLOW UP"
        : null;
  return [
    when && (tests.length ? `${when} WITH ${tests.join(", ")}` : when),
    upper(followUp.notes || plan.follow_up_with),
  ].filter(Boolean);
}

const textLines = (text) =>
  String(text ?? "")
    .split(/\r?\n/)
    .map(upper)
    .filter(Boolean);

export function formatCaseSheet({
  diagnoses = [],
  complaints = [],
  history = null,
  vitalsByDay = new Map(),
  labsByDay = new Map(),
  visitDay = null,
  medications = [],
  advice = null,
  rxNotes = null,
  referralNote = null,
  plan = null,
}) {
  const parts = [
    section("DIAGNOSIS", diagnoses.map(diagnosisLine)),
    section(
      "HISTORY",
      [complaints.length ? `COMPLAINTS: ${complaints.map(upper).join(", ")}` : null].concat(
        textLines(history),
      ),
    ),
    ...observationBlocks({ vitalsByDay, labsByDay, visitDay }),
    section("TREATMENT", medications.map(medicationLine)),
    section("ADVICE", [...textLines(advice), ...textLines(rxNotes), ...textLines(referralNote)]),
    section("NEXT VISIT", followUpLines(plan)),
  ].filter(Boolean);
  return parts.join("\n\n");
}
