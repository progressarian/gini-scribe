import { useState } from "react";
import { Pin, PinOff, Plus, SearchX, TriangleAlert } from "lucide-react";
import useDebounced from "../../hooks/useDebounced";
import { useMedicineSearch } from "../../queries/hooks/useGiniflowPrescription";
import Ico from "../giniflow/Ico";
import LabSection, { LabEmpty } from "../giniflow/lab/LabSection";
import InfoTip from "../ui/InfoTip";
import SearchBox from "../ui/SearchBox";
import CategorySelect from "./CategorySelect";
import { nextKey } from "./orderDraft";

const MAX_RESULTS = 8;

export default function PinsSection({ draft, setDraft, errors }) {
  const [query, setQuery] = useState("");
  const typed = useDebounced(query, 250).trim();
  const { data, isFetching, isError } = useMedicineSearch(typed);
  const savedCategories = draft.categories.filter((c) => c.id);
  const pinned = new Set(draft.pins.map((p) => p.medicine.toUpperCase()));
  const results = (data?.results || []).filter((r) => !pinned.has(r.name.toUpperCase()));
  const update = (key, patch) =>
    setDraft((d) => ({ ...d, pins: d.pins.map((p) => (p.key === key ? { ...p, ...patch } : p)) }));
  const remove = (key) => setDraft((d) => ({ ...d, pins: d.pins.filter((p) => p.key !== key) }));
  const addPin = (name) => {
    setDraft((d) => ({
      ...d,
      pins: [
        ...d.pins,
        { key: nextKey(), medicine: name, category: savedCategories[0]?.id, position: "1" },
      ],
    }));
    setQuery("");
  };

  return (
    <LabSection
      icon={Pin}
      tone="received"
      title="Pinned medicines"
      count={draft.pins.length}
      action={
        <InfoTip label="how pinning works">
          A pinned medicine always goes in the chosen category, at the chosen position, ahead of the
          unpinned medicines in that category. Position 1 is the top of the category.
        </InfoTip>
      }
    >
      <div className="mord__find">
        <SearchBox
          value={query}
          onChange={setQuery}
          label="Find a medicine to pin"
          placeholder="Find a medicine to pin, e.g. Glycomet"
          alwaysOpen
        />
        {query.trim() && typed.length >= 2 && (
          <div className="mord__results" aria-live="polite">
            {isFetching && <p className="rxf__note">Searching…</p>}
            {isError && (
              <p className="mord__error">
                <Ico as={TriangleAlert} /> Could not search medicines. Try again.
              </p>
            )}
            {!isFetching && !isError && results.length === 0 && (
              <p className="rxf__note">
                <Ico as={SearchX} /> No medicine matches “{typed}”.
              </p>
            )}
            {results.slice(0, MAX_RESULTS).map((r) => (
              <button
                type="button"
                key={r.name}
                className="mord__result"
                onClick={() => addPin(r.name)}
              >
                <Ico as={Plus} />
                <strong>{r.name}</strong>
                {r.composition && <span>{r.composition}</span>}
              </button>
            ))}
            {!pinned.has(typed.toUpperCase()) && (
              <button
                type="button"
                className="mord__result mord__result--typed"
                onClick={() => addPin(typed)}
              >
                <Ico as={Pin} />
                Pin “{typed}” as typed
              </button>
            )}
          </div>
        )}
      </div>
      {draft.pins.length === 0 ? (
        <LabEmpty icon={Pin} title="No medicines pinned">
          Category and class order decide every position.
        </LabEmpty>
      ) : (
        <div className="mord__tableWrap">
          <table className="mord__table">
            <thead>
              <tr>
                <th scope="col">Medicine</th>
                <th scope="col">Category</th>
                <th scope="col">Position</th>
                <th scope="col">
                  <span className="lab-sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {draft.pins.map((p) => (
                <tr key={p.key}>
                  <td className="mord__medicine">{p.medicine}</td>
                  <td>
                    <CategorySelect
                      value={p.category}
                      categories={savedCategories}
                      label={`Category for ${p.medicine}`}
                      onChange={(category) => update(p.key, { category })}
                    />
                  </td>
                  <td>
                    <input
                      className="rxf__input mord__number"
                      type="number"
                      min={1}
                      max={999}
                      aria-label={`Position of ${p.medicine}`}
                      aria-invalid={!!errors[p.key]}
                      aria-describedby={errors[p.key] ? `${p.key}-err` : undefined}
                      value={p.position}
                      onChange={(e) => update(p.key, { position: e.target.value })}
                    />
                    {errors[p.key] && (
                      <span className="mord__error" id={`${p.key}-err`}>
                        {errors[p.key]}
                      </span>
                    )}
                  </td>
                  <td className="mord__unpin">
                    <button
                      type="button"
                      className="st-btn st-btn-g mord__remove"
                      aria-label={`Unpin ${p.medicine}`}
                      onClick={() => remove(p.key)}
                    >
                      <Ico as={PinOff} />
                      Unpin
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </LabSection>
  );
}
