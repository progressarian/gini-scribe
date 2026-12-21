import { useMemo, useState } from "react";
import SearchBox from "../ui/SearchBox";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import "../labLabels/labLabels.css";

const isMissing = (row) => row.chosen.length === 0 && !row.inherited?.length;

function MatrixRow({ row, columns, onSave, inheritedLabel, missingLabel }) {
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(null);
  const chosen = draft ?? row.chosen;
  const shortNames = (ids) =>
    ids.map((id) => columns.find((column) => column.id === id)?.short ?? id).join(", ");
  const toggle = async (column) => {
    const next = chosen.includes(column.id)
      ? chosen.filter((id) => id !== column.id)
      : column.exclusive
        ? [column.id]
        : [...chosen.filter((id) => !columns.find((c) => c.id === id)?.exclusive), column.id];
    setError("");
    setDraft(next);
    try {
      await onSave(row.id, next);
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
        {chosen.length === 0 && row.inherited?.length ? (
          <span className="bill-status lbl-set__missing">
            {inheritedLabel}: {shortNames(row.inherited)}
          </span>
        ) : chosen.length === 0 ? (
          <span className="bill-status disc-status--off lbl-set__missing">{missingLabel}</span>
        ) : null}
        {row.note ? <span className="lbl-set__note">{row.note}</span> : null}
        {error ? (
          <span className="bill-dialog__error" role="alert">
            {error}
          </span>
        ) : null}
      </th>
      {columns.map((column) => (
        <td key={column.id} className="lbl-set__cell">
          <input
            type="checkbox"
            aria-label={`${row.name}: ${column.name}`}
            checked={chosen.includes(column.id)}
            disabled={draft !== null}
            onChange={() => toggle(column)}
          />
        </td>
      ))}
    </tr>
  );
}

export default function LinkMatrix({
  title,
  noun,
  linkNoun,
  hint,
  rows,
  columns,
  query,
  onSave,
  inheritedLabel,
  missingLabel,
}) {
  const { isLoading, isError, refetch } = query;
  const [search, setSearch] = useState("");
  const [missingIds, setMissingIds] = useState(null);
  const missing = rows.filter(isMissing).length;
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (!missingIds || missingIds.has(row.id)) &&
        (!needle || row.name.toLowerCase().includes(needle)),
    );
  }, [rows, search, missingIds]);
  const showMissingOnly = (on) =>
    setMissingIds(on ? new Set(rows.filter(isMissing).map((row) => row.id)) : null);
  const clear = () => {
    setSearch("");
    setMissingIds(null);
  };

  return (
    <section className="flow-card bill-stack" aria-label={title}>
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">{title}</h2>
        <span className="fset__count">
          {rows.length} {rows.length === 1 ? noun : `${noun}s`} · {missing} without a {linkNoun}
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
          Only {noun}s without a {linkNoun}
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
                  {columns.map((column) => (
                    <th key={column.id} scope="col" className="lbl-set__cell" title={column.name}>
                      {column.head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <MatrixRow
                    key={row.id}
                    row={row}
                    columns={columns}
                    onSave={onSave}
                    inheritedLabel={inheritedLabel}
                    missingLabel={missingLabel}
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
