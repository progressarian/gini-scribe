import { useId } from "react";
import { Activity, Check, HeartPulse, Ruler, Scale } from "lucide-react";
import Ico from "../Ico";

export const VITAL_BOUNDS = {
  weight: [1, 400],
  height: [30, 260],
  bpSys: [50, 300],
  bpDia: [20, 200],
  bpStandingSys: [50, 300],
  bpStandingDia: [20, 200],
  waist: [30, 250],
  bodyFat: [2, 75],
  pulse: [20, 250],
  spo2: [50, 100],
  temp: [90, 115],
};

export const num = (v) => (v === "" || v === null || v === undefined ? null : Number(v));

const isFilled = (value) => num(value) !== null;

export const outOfRange = (field, value) => {
  const n = num(value);
  if (n === null || Number.isNaN(n)) return value !== "";
  const [lo, hi] = VITAL_BOUNDS[field];
  return n < lo || n > hi;
};

const pair = (sys, dia) => (sys && dia ? `${Number(sys)}/${Number(dia)}` : null);

const weightChange = (form, last) => {
  const now = num(form.weight);
  if (!now || !last?.weight) return null;
  const change = now - Number(last.weight);
  if (Math.abs(change) < 0.05) return "Same as last visit";
  return `${change > 0 ? "+" : "−"}${Math.abs(change).toFixed(1)} kg since last visit`;
};

const bmiOf = (form) => {
  const weight = num(form.weight);
  const height = num(form.height);
  return weight && height ? (weight / (height / 100) ** 2).toFixed(1) : null;
};

const GROUPS = [
  {
    key: "size",
    title: "Weight and height",
    icon: Scale,
    withBmi: true,
    readings: [
      {
        label: "Weight",
        unit: "kg",
        step: "0.1",
        inputs: [{ field: "weight" }],
        last: (v) => v.weight && Number(v.weight).toFixed(1),
        note: weightChange,
      },
      {
        label: "Height",
        unit: "cm",
        inputs: [{ field: "height" }],
        last: (v) => v.height && Number(v.height),
      },
    ],
  },
  {
    key: "bp",
    title: "Blood pressure",
    icon: HeartPulse,
    readings: [
      {
        label: "BP sitting",
        unit: "mmHg",
        inputs: [
          { field: "bpSys", placeholder: "Sys", name: "Sitting systolic" },
          { field: "bpDia", placeholder: "Dia", name: "Sitting diastolic" },
        ],
        last: (v) => pair(v.bp_sys, v.bp_dia),
      },
      {
        label: "BP standing",
        unit: "mmHg",
        inputs: [
          { field: "bpStandingSys", placeholder: "Sys", name: "Standing systolic" },
          { field: "bpStandingDia", placeholder: "Dia", name: "Standing diastolic" },
        ],
        last: (v) => pair(v.bp_standing_sys, v.bp_standing_dia),
      },
    ],
  },
  {
    key: "body",
    title: "Waist and body fat",
    icon: Ruler,
    readings: [
      {
        label: "Waist",
        unit: "cm",
        step: "0.1",
        inputs: [{ field: "waist", placeholder: "e.g. 92" }],
        last: (v) => v.waist && Number(v.waist),
      },
      {
        label: "Body fat",
        unit: "%",
        step: "0.1",
        inputs: [{ field: "bodyFat", placeholder: "e.g. 28" }],
        last: (v) => v.body_fat && Number(v.body_fat),
      },
    ],
  },
  {
    key: "signs",
    title: "Pulse, oxygen and temperature",
    icon: Activity,
    readings: [
      {
        label: "Pulse",
        unit: "bpm",
        inputs: [{ field: "pulse", placeholder: "e.g. 82" }],
        last: (v) => v.pulse && Number(v.pulse),
      },
      {
        label: "SpO2",
        unit: "%",
        inputs: [{ field: "spo2", placeholder: "e.g. 98" }],
        last: (v) => v.spo2 && Number(v.spo2),
      },
      {
        label: "Temperature",
        unit: "°F",
        step: "0.1",
        inputs: [{ field: "temp", placeholder: "98.6" }],
        last: (v) => v.temp && Number(v.temp),
      },
    ],
  },
];

function Reading({ reading, form, last, onField }) {
  const id = useId();
  const { label, unit, step, inputs, note } = reading;
  const wrong = inputs.find(({ field }) => outOfRange(field, form[field]));
  const previous = last && reading.last(last);
  const hint = wrong
    ? `Enter a value from ${VITAL_BOUNDS[wrong.field].join(" to ")}`
    : note?.(form, last) || (previous ? `Last visit: ${previous}` : "");
  return (
    <div
      className="vf"
      role={inputs.length > 1 ? "group" : undefined}
      aria-labelledby={inputs.length > 1 ? `${id}-l` : undefined}
    >
      <label className="vf-lbl" id={`${id}-l`} htmlFor={`${id}-${inputs[0].field}`}>
        {label}
      </label>
      <div className="vr-box">
        {inputs.map(({ field, placeholder, name }) => {
          const bad = outOfRange(field, form[field]);
          return (
            <input
              key={field}
              id={`${id}-${field}`}
              className={`vf-inp${bad ? " bad" : isFilled(form[field]) ? " is-filled" : ""}`}
              type="number"
              step={step}
              inputMode={step || field === "height" ? "decimal" : "numeric"}
              placeholder={placeholder}
              aria-label={name}
              aria-invalid={bad}
              aria-describedby={`${id}-h`}
              value={form[field]}
              onChange={onField(field)}
            />
          );
        })}
        <span className="vr-unit">{unit}</span>
      </div>
      <div className={`vf-unit${wrong ? " is-bad" : ""}`} id={`${id}-h`}>
        {hint}
      </div>
    </div>
  );
}

function Bmi({ form, last }) {
  const id = useId();
  const bmi = bmiOf(form);
  return (
    <div className="vf">
      <label className="vf-lbl" htmlFor={id}>
        BMI
      </label>
      <div className="vr-box">
        <output id={id} className="vf-inp vf-calc">
          {bmi ?? "—"}
        </output>
        <span className="vr-unit">kg/m²</span>
      </div>
      <div className="vf-unit">
        {bmi ? "Calculated" : "Enter weight and height"}
        {last?.bmi ? ` · Last visit: ${Number(last.bmi).toFixed(1)}` : ""}
      </div>
    </div>
  );
}

function ReadingGroup({ group, form, last, onField }) {
  const id = useId();
  const fields = group.readings.flatMap((r) => r.inputs.map((i) => i.field));
  const entered = fields.filter((f) => isFilled(form[f]) && !outOfRange(f, form[f])).length;
  const complete = entered === fields.length;
  return (
    <section className={`v-card${complete ? " is-complete" : ""}`} aria-labelledby={id}>
      <div className="v-card__head">
        <span className="v-card__icon">
          <Ico as={group.icon} size={15} />
        </span>
        <h3 className="v-card__title" id={id}>
          {group.title}
        </h3>
        <span className="v-card__count">
          {complete && <Ico as={Check} size={12} />}
          {entered} of {fields.length} entered
        </span>
      </div>
      <div className="vitals-grid">
        {group.readings.map((reading) => (
          <Reading
            key={reading.label}
            reading={reading}
            form={form}
            last={last}
            onField={onField}
          />
        ))}
        {group.withBmi && <Bmi form={form} last={last} />}
      </div>
    </section>
  );
}

export default function VitalsForm({ form, last, onField }) {
  return GROUPS.map((group) => (
    <ReadingGroup key={group.key} group={group} form={form} last={last} onField={onField} />
  ));
}
