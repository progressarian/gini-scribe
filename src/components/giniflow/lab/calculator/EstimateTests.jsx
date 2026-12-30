import { useState } from "react";
import SearchBox from "../../../ui/SearchBox";
import useDebounced from "../../../../hooks/useDebounced";
import { ITEM_SEARCH_MIN, useEstimateItems } from "../../../../queries/hooks/useBilling";
import { errorOf, moneyTyped, rupees } from "../../../billing/format";

export default function EstimateTests({ estimate }) {
  const [search, setSearch] = useState("");
  const [prices, setPrices] = useState({});
  const term = useDebounced(search.trim(), 250);
  const tooShort = term.length > 0 && term.length < ITEM_SEARCH_MIN;
  const list = useEstimateItems(term, estimate.category, { enabled: !tooShort });
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const added = new Set(estimate.tests.map((test) => test.item.id));

  return (
    <section className="bc-card lab-calc__tests" aria-label="Lab tests">
      <h3 className="bc-card__heading">Lab tests</h3>
      <SearchBox
        value={search}
        onChange={setSearch}
        label="Search lab tests"
        placeholder="Search by name or code — use commas for several: cbc, hba1c"
        alwaysOpen
      />
      <p className="bc-hint bc-search-hint" role="status">
        {tooShort
          ? `Type at least ${ITEM_SEARCH_MIN} letters of a test name or code`
          : list.isPending
            ? "Loading lab tests…"
            : term
              ? "Matching tests"
              : "All lab tests, most used first"}
      </p>

      {list.isError && !items.length && (
        <div className="bc-empty-search" role="alert">
          <span>{errorOf(list.error, "Unable to load the lab tests. Please try again.")}</span>
          <button type="button" className="st-btn st-btn-g" onClick={() => list.refetch()}>
            Try again
          </button>
        </div>
      )}

      {!tooShort && list.isSuccess && !items.length && (
        <div className="bc-empty-search">
          <span>{term ? `No lab test matches “${term}”.` : "No lab tests are set up yet."}</span>
          {term && (
            <button type="button" className="st-btn st-btn-g" onClick={() => setSearch("")}>
              Clear search
            </button>
          )}
        </div>
      )}

      {!tooShort && !!items.length && (
        <ul className="bc-results lab-calc__list" aria-label="Lab tests and prices">
          {items.map((item) => {
            const needsPrice = !item.no_charge && (item.price_per_patient || item.rate === null);
            const price = prices[item.id] ?? "";
            const isAdded = added.has(item.id);
            return (
              <li key={item.id} className="bc-result">
                <span className="lab-calc__name">
                  <span className="bc-result__name">{item.name}</span>
                  <span className="bc-result__meta">
                    {item.code} · {item.subgroup_name}
                    {item.is_outsourced && " · Outsourced"}
                  </span>
                </span>
                {needsPrice ? (
                  <input
                    className="bc-field__in bc-result__price"
                    inputMode="decimal"
                    placeholder="₹ price"
                    aria-label={`${item.name}: price for this patient`}
                    value={price}
                    disabled={isAdded}
                    onChange={(e) =>
                      setPrices((was) => ({ ...was, [item.id]: moneyTyped(e.target.value) }))
                    }
                  />
                ) : (
                  <span className="bc-result__rate">
                    {item.no_charge ? "No charge" : rupees(item.rate)}
                  </span>
                )}
                <button
                  type="button"
                  className={`st-btn ${isAdded ? "st-btn-g" : "st-btn-grn"}`}
                  aria-label={isAdded ? `${item.name} added` : `Add ${item.name}`}
                  disabled={isAdded || (needsPrice && !(Number(price) > 0))}
                  onClick={() => estimate.addTest(item, needsPrice ? price : "")}
                >
                  {isAdded ? "Added" : "Add"}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!tooShort && list.hasNextPage && (
        <button
          type="button"
          className="st-btn st-btn-g lab-calc__more"
          disabled={list.isFetchingNextPage}
          onClick={() => list.fetchNextPage()}
        >
          {list.isFetchingNextPage ? "Loading…" : "Show more tests"}
        </button>
      )}
    </section>
  );
}
