import { Building2, House } from "lucide-react";
import OptionCards from "../../../ui/OptionCards";
import useDebounced from "../../../../hooks/useDebounced";
import { useEstimate, usePatientSchemeList } from "../../../../queries/hooks/useBilling";
import { GENDERS } from "../../../../../shared/billingVocab.js";
import { digitsTyped, errorOf } from "../../../billing/format";
import { categoryOptionsOf } from "../../../billing/counter/categoryOptions";
import { CounterSelectField } from "../../../billing/counter/CounterSelect";
import EstimateDiscounts from "./EstimateDiscounts";
import EstimateLines from "./EstimateLines";
import EstimateSummary from "./EstimateSummary";
import EstimateTests from "./EstimateTests";
import "../../../../pages/billing/billingCounter.css";
import "./labBillCalculator.css";

const COLLECTIONS = [
  { value: "home", label: "Home collection", icon: House },
  { value: "hospital", label: "At the hospital", icon: Building2 },
];

const GENDER_OPTIONS = [
  { value: "", label: "Not given" },
  ...GENDERS.map((gender) => ({ value: gender, label: gender })),
];

export default function LabBillCalculator({ estimate }) {
  const { data: schemes } = usePatientSchemeList();
  const body = useDebounced(estimate.body, 250);
  const pricing = useEstimate(body);
  const hasTests = estimate.tests.length > 0;
  const priced = hasTests && !pricing.isError ? pricing.data : null;
  const updating = hasTests && (pricing.isFetching || body !== estimate.body);

  return (
    <div className="lab-calc hp-plan">
      <EstimateTests estimate={estimate} />

      <div className="lab-calc__side">
        <section className="bc-card" aria-label="Estimate details">
          <div className="lab-calc__head">
            <h3 className="bc-card__heading">Bill calculator</h3>
            <button
              type="button"
              className="st-btn st-btn-g"
              disabled={!estimate.touched}
              onClick={estimate.clear}
            >
              Clear all
            </button>
          </div>
          <OptionCards
            legend="Collection"
            compact
            options={COLLECTIONS}
            value={estimate.home ? "home" : "hospital"}
            onSelect={(value) => estimate.set({ home: value === "home" })}
          />
          <div className="lab-calc__patient" role="group" aria-label="Patient details (optional)">
            <CounterSelectField
              label="Category (optional)"
              value={estimate.category}
              options={categoryOptionsOf(schemes ?? [])}
              onChange={(category) => estimate.set({ category })}
            />
            <label className="bc-field">
              <span className="bc-field__lbl">Age (optional)</span>
              <input
                className="bc-field__in"
                inputMode="numeric"
                maxLength={3}
                value={estimate.age}
                aria-invalid={Boolean(estimate.ageProblem)}
                aria-describedby={estimate.ageProblem ? "lab-calc-age-error" : undefined}
                onChange={(e) => estimate.set({ age: digitsTyped(e.target.value) })}
              />
              {estimate.ageProblem && (
                <span id="lab-calc-age-error" className="bc-err">
                  {estimate.ageProblem}
                </span>
              )}
            </label>
            <CounterSelectField
              label="Gender (optional)"
              value={estimate.gender}
              options={GENDER_OPTIONS}
              onChange={(gender) => estimate.set({ gender })}
            />
          </div>
        </section>

        <section className="bc-card" aria-label="Added tests">
          <h3 className="bc-card__heading">Added tests ({estimate.tests.length})</h3>
          <EstimateLines estimate={estimate} priced={priced} />
          {hasTests && pricing.isError && (
            <div className="bc-empty-search" role="alert">
              <span>{errorOf(pricing.error, "The cost could not be worked out.")}</span>
              <button type="button" className="st-btn st-btn-g" onClick={() => pricing.refetch()}>
                Try again
              </button>
            </div>
          )}
        </section>

        {!(hasTests && pricing.isError) && <EstimateSummary priced={priced} updating={updating} />}
        <EstimateDiscounts estimate={estimate} body={body} priced={priced} />
      </div>
    </div>
  );
}
