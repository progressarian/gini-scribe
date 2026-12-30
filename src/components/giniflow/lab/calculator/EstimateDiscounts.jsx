import { useState } from "react";
import { Sparkles } from "lucide-react";
import { HOME_COLLECTION_CODE } from "../../../../../shared/billingVocab.js";
import { useEstimateCodes } from "../../../../queries/hooks/useBilling";
import { codeTyped, fromPaise } from "../../../billing/format";
import ManualDiscountFields, {
  discountProblem,
  EMPTY_DISCOUNT,
} from "../../../billing/counter/ManualDiscountFields";

const sameCode = (a, b) => a.toLowerCase() === b.toLowerCase();

export default function EstimateDiscounts({ estimate, body, priced }) {
  const [code, setCode] = useState("");
  const suggested = useEstimateCodes(body);
  const offers = (suggested.data?.codes ?? []).filter(
    (offer) => !estimate.codes.some((entered) => sameCode(entered, offer.code)),
  );
  const hasTests = estimate.tests.length > 0;
  const appliedOf = (entered) =>
    priced?.applied_codes.find((entry) => sameCode(entry.code, entered));
  const refusedOf = (entered) =>
    priced?.refused_codes.find((entry) => sameCode(entry.code, entered));
  const home = appliedOf(HOME_COLLECTION_CODE);
  const automatic = (priced?.bill_discounts ?? []).filter((entry) => entry.method === "auto");
  const problem = estimate.discount?.value ? discountProblem(estimate.discount) : null;

  const apply = (event) => {
    event.preventDefault();
    estimate.addCode(code.trim());
    setCode("");
  };

  return (
    <section className="bc-card bc-disc" aria-label="Discounts">
      <h3 className="bc-card__heading">Coupons and discount</h3>
      <form className="bc-disc__row" onSubmit={apply}>
        <label className="bc-disc__field">
          <span className="sr-only">Coupon code</span>
          <input
            className="bc-field__in"
            value={code}
            placeholder="Enter coupon code"
            onChange={(e) => setCode(codeTyped(e.target.value))}
          />
        </label>
        <button type="submit" className="st-btn st-btn-grn" disabled={!code.trim()}>
          Apply
        </button>
      </form>

      {(home || estimate.codes.length > 0 || automatic.length > 0) && (
        <ul className="bc-chips" aria-label="Coupons on this estimate">
          {home && (
            <li className="bc-chip">
              <span>
                {home.code} (home collection) · {fromPaise(home.amount)} off
              </span>
              <button
                type="button"
                className="bc-chip__x"
                aria-label={`Remove ${home.code}`}
                onClick={() => estimate.set({ home: false })}
              >
                ×
              </button>
            </li>
          )}
          {estimate.codes.map((entered) => {
            const applied = appliedOf(entered);
            return (
              <li key={entered} className={`bc-chip${applied ? "" : " lab-calc__chip--off"}`}>
                <span>
                  {entered}
                  {applied
                    ? ` · ${applied.name} · ${fromPaise(applied.amount)} off`
                    : refusedOf(entered)
                      ? " · not applied"
                      : ""}
                </span>
                <button
                  type="button"
                  className="bc-chip__x"
                  aria-label={`Remove ${entered}`}
                  onClick={() => estimate.removeCode(entered)}
                >
                  ×
                </button>
              </li>
            );
          })}
          {automatic.map((entry) => (
            <li key={entry.rule_id} className="bc-chip bc-chip--auto">
              {entry.name} · {fromPaise(entry.amount)} off
            </li>
          ))}
        </ul>
      )}

      {estimate.codes.map((entered) => {
        const refused = refusedOf(entered);
        return refused ? (
          <div key={entered} className="bc-err" role="alert">
            {refused.message}
          </div>
        ) : null;
      })}
      {hasTests && priced && estimate.home && !home && (
        <p className="bc-hint">
          The home-collection discount ({HOME_COLLECTION_CODE}) takes nothing off these tests.
        </p>
      )}

      {hasTests && suggested.isLoading && (
        <p className="bc-hint" role="status">
          Finding coupons for these tests…
        </p>
      )}
      {offers.length > 0 && (
        <div className="bc-offers">
          <h4 className="bc-offers__title">
            <Sparkles size={14} aria-hidden="true" />
            Coupons for these tests
          </h4>
          <ul className="bc-offers__list" aria-label="Suggested coupons">
            {offers.map((offer) => (
              <li key={offer.code} className="bc-offer">
                <span className="bc-offer__body">
                  <span className="bc-offer__top">
                    <span className="bc-offer__code">{offer.code}</span>
                    <span className="bc-offer__name">{offer.name}</span>
                  </span>
                  {offer.because.length > 0 && (
                    <span className="bc-offer__why">{offer.because.join(" · ")}</span>
                  )}
                </span>
                <span className="bc-offer__saves">Saves {fromPaise(offer.saves)}</span>
                <button
                  type="button"
                  className="st-btn st-btn-grn"
                  aria-label={`Apply ${offer.code}`}
                  onClick={() => estimate.addCode(offer.code)}
                >
                  Apply
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="bc-mdisc__bill" role="group" aria-label="Custom discount">
        {estimate.discount ? (
          <>
            <ManualDiscountFields
              id="lab-calc-discount"
              value={estimate.discount}
              withReason={false}
              onChange={(discount) => estimate.set({ discount })}
            />
            {problem && (
              <div className="bc-err" role="alert">
                {problem}
              </div>
            )}
            <button
              type="button"
              className="st-btn st-btn-g"
              onClick={() => estimate.set({ discount: null })}
            >
              Remove custom discount
            </button>
          </>
        ) : (
          <button
            type="button"
            className="st-btn st-btn-g"
            onClick={() => estimate.set({ discount: EMPTY_DISCOUNT })}
          >
            + Custom discount
          </button>
        )}
      </div>
    </section>
  );
}
