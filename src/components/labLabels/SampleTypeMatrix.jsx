import { useMemo, useState } from "react";
import SearchBox from "../ui/SearchBox";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import { useSampleTypes } from "../../queries/hooks/useLabLabels";
import TubeSwatch from "./TubeSwatch";
import "./labLabels.css";

const needsType = (row) => row.sampleTypeIds.length === 0 && !row.inheritedTypeIds?.length;

function MatrixRow({ row, types, save, inheritedLabel }) {
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(null);
  const chosen = draft ?? row.sampleTypeIds;
  const suffixes = (ids) =>
    ids.map((id) => types.find((type) => type.id === id)?.suffix ?? id).join(", ");
  const toggle = async (typeId) => {
    const next = chosen.includes(typeId)
      ? chosen.filter((id) => id !== typeId)
      : [...chosen, typeId];
    setError("");
    setDraft(next);
    try {
      await save.mutateAsync({ id: row.id, sampleTypeIds: next });
      toast(`Saved ${row.name}`, "success");
    } catch (err) {
      setError(errorOf(err, `Could not save ${row.name}`));
    } finally {
      setDraft(null);
    }
  };
  return (
    <tr>
      <th scope="row" className="lbl-set__report">
        {row.name}
        {chosen.length === 0 && row.inheritedTypeIds?.length ? (
          <span className="bill-status lbl-set__missing">
            {inheritedLabel}: {suffixes(row.inheritedTypeIds)}
          </span>
        ) : chosen.length === 0 ? (
          <span className="bill-status disc-status--off lbl-set__missing">No sample type</span>
        ) : null}
        {error ? (
          <span className="bill-dialog__error" role="alert">
            {error}
          </span>
        ) : null}
      </th>
      {types.map((type) => (
        <td key={type.id} className="lbl-set__cell">
          <input
            type="checkbox"
            aria-label={`${row.name}: ${type.name}`}
            checked={chosen.includes(type.id)}
            disabled={draft !== null}
            onChange={() => toggle(type.id)}
          />
        </td>
      ))}
    </tr>
  );
}

export default function SampleTypeMatrix({ title, noun, hint, rows, query, save, inheritedLabel }) {
  const { isLoading, isError, refetch } = query;
  const { data: types = [] } = useSampleTypes();
  const [search, setSearch] = useState("");
  const [missingIds, setMissingIds] = useState(null);
  const missing = rows.filter(needsType).length;
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (!missingIds || missingIds.has(row.id)) &&
        (!needle || row.name.toLowerCase().includes(needle)),
    );
  }, [rows, search, missingIds]);
  const showMissingOnly = (on) =>
    setMissingIds(on ? new Set(rows.filter(needsType).map((row) => row.id)) : null);
  const clear = () => {
    setSearch("");
    setMissingIds(null);
  };

  return (
    <section className="flow-card bill-stack" aria-label={title}>
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">{title}</h2>
        <span className="fset__count">
          {rows.length} {rows.length === 1 ? noun : `${noun}s`} · {missing} without a sample type
        </span>
      </div>
      {hint ? <p className="fset__cardsub">{hint}</p> : null}
      <div className="lbl-set__filters">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={`Search ${noun}s by name`}
          label={`Search ${noun}s`}
          alwaysOpen
        />
        <label className="fset__check">
          <input
            type="checkbox"
            checked={missingIds !== null}
            onChange={(e) => showMissingOnly(e.target.checked)}
          />
          Only {noun}s without a sample type
        </label>
      </div>
      {isLoading ? (
        <div className="fset__cardsub">Loading…</div>
      ) : isError ? (
        <div className="fset__cardsub">
          Could not load the {noun}s.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => refetch()}
          >
            Try again
          </button>
        </div>
      ) : shown.length ? (
        <>
          {shown.length !== rows.length ? (
            <div className="fset__cardsub" role="status">
              Showing {shown.length} of {rows.length} {noun}s
            </div>
          ) : null}
          <div className="fset__scroll">
            <table className="flow-table lbl-set__matrix" aria-label={title}>
              <thead>
                <tr>
                  <th scope="col">{noun[0].toUpperCase() + noun.slice(1)}</th>
                  {types.map((type) => (
                    <th key={type.id} scope="col" className="lbl-set__cell" title={type.name}>
                      <span className="lbl-tube lbl-tube--center">
                        <TubeSwatch hex={type.tubeHex} />
                        {type.suffix}
                      </span>
                      <span className="lbl-set__type-name">{type.name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <MatrixRow
                    key={row.id}
                    row={row}
                    types={types}
                    save={save}
                    inheritedLabel={inheritedLabel}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="fset__cardsub">
          {rows.length ? `No ${noun}s match the search.` : `No ${noun}s in the catalogue yet.`}
          {search || missingIds ? (
            <>
              {" "}
              <button
                type="button"
                className="flow-btn flow-btn-ghost flow-btn-mini"
                onClick={clear}
              >
                Clear filters
              </button>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
