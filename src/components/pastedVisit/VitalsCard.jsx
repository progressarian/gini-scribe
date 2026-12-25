import Field from "./Field";
import { VITALS } from "./visitForm";

export default function VitalsCard({ vitals, onChange, problems }) {
  return (
    <section className="bc-card" aria-label="Vitals">
      <h3 className="bc-card__heading">Vitals</h3>
      <div className="pv-vitals">
        {VITALS.map(({ key, label }) => (
          <Field key={key} label={label} error={problems[key]}>
            <input
              className="bc-field__in"
              inputMode="decimal"
              value={vitals[key]}
              onChange={(e) => onChange({ ...vitals, [key]: e.target.value })}
            />
          </Field>
        ))}
      </div>
    </section>
  );
}
