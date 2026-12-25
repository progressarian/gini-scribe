import { useState } from "react";
import { X } from "lucide-react";
import { useReceptionTestCatalog } from "../../queries/hooks/useGiniflowReception";
import CounterDateInput from "../billing/counter/CounterDateInput";
import SuggestInput from "../ui/SuggestInput";
import Field from "./Field";
import TextArea from "../ui/TextArea.jsx";

export default function PlanCard({ form, set }) {
  const [adding, setAdding] = useState(0);
  const { data: catalog = [] } = useReceptionTestCatalog();
  const chosen = new Set(form.tests.map((name) => name.toLowerCase()));
  const options = [...new Set(catalog.map((t) => t.name))].filter(
    (name) => name && !chosen.has(name.toLowerCase()),
  );

  const add = (name) => {
    if (!name) return;
    if (!chosen.has(name.toLowerCase())) set({ tests: [...form.tests, name] });
    setAdding((n) => n + 1);
  };

  return (
    <section className="bc-card pv-plan" aria-label="Next visit">
      <h3 className="bc-card__heading">Next visit</h3>
      <div className="bc-field">
        <span className="bc-field__lbl">Tests to order</span>
        {form.tests.length ? (
          <ul className="pv-tests" aria-label="Tests to order">
            {form.tests.map((name) => (
              <li key={name} className="bc-chip">
                {name}
                <button
                  type="button"
                  className="bc-chip__x"
                  aria-label={`Remove ${name}`}
                  onClick={() => set({ tests: form.tests.filter((t) => t !== name) })}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <SuggestInput
          key={adding}
          value=""
          options={options}
          onCommit={add}
          ariaLabel="Add a test"
          className="bc-field__in"
          placeholder="Add a test"
        />
      </div>
      <Field label="Follow-up date">
        <CounterDateInput
          clearable
          value={form.follow_up_date}
          onChange={(day) => set({ follow_up_date: day || "" })}
        />
      </Field>
      <Field label="Follow-up instructions">
        <TextArea
          className="bc-field__in"
          rows={2}
          value={form.follow_up_with}
          onChange={(e) => set({ follow_up_with: e.target.value })}
        />
      </Field>
      <Field label="Advice">
        <TextArea
          className="bc-field__in"
          rows={6}
          value={form.advice}
          onChange={(e) => set({ advice: e.target.value })}
        />
      </Field>
    </section>
  );
}
