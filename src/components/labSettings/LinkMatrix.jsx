import { useMemo, useState } from "react";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import SearchBox from "../ui/SearchBox";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import "../labLabels/labLabels.css";

const COMPACT_FROM = 4;

const isMissing = (row) => row.chosen.length === 0 && !row.inherited?.length;

function MatrixRow({ row, columns, onSave, statusHead, describe }) {
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(null);
  const chosen = draft ?? row.chosen;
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
  const inheriting = chosen.length === 0 && row.inherited?.length > 0;
  const status = describe(row, chosen);
  return (
    <tr>
      <th scope="row" className="lbl-set__report">
        {row.name}
        {error ? (
          <span className="bill-dialog__error" role="alert">
            {error}
          </span>
        ) : null}
      </th>
      <td className={`lbl-set__now lbl-set__now--${status.tone}`} data-label={statusHead}>
        <strong>{status.label}</strong>
        <span>{status.reason}</span>
        {row.note ? <span className="lbl-set__now-note">{row.note}</span> : null}
      </td>
      {columns.map((column) => (
        <td key={column.id} className="lbl-set__cell" data-label={column.name}>
          {column.asSwitch ? (
            <ToggleSwitch
              checked={chosen.includes(column.id)}
              label={chosen.includes(column.id) ? "On" : "Off"}
              ariaLabel={`${row.name}: ${column.name}`}
              disabled={draft !== null}
              onChange={() => toggle(column)}
            />
          ) : (
            <input
              type="checkbox"
              aria-label={`${row.name}: ${column.name}`}
              checked={chosen.includes(column.id)}
              disabled={draft !== null}
              onChange={() => toggle(column)}
            />
          )}
          {inheriting && row.inherited.includes(column.id) ? (
            <span className="lbl-set__auto">Automatic</span>
          ) : null}
        </td>
      ))}
    </tr>
  );
}

export default function LinkMatrix({
  title,
  noun,
  linkNoun,
  missingText = `without a ${linkNoun}`,
  hint,
  rows,
  columns,
  query,
  onSave,
  statusHead,
  describe,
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
        {hint ? <InfoTip label={title.toLowerCase()}>{hint}</InfoTip> : null}
        <span className="fset__count">
          {rows.length} {rows.length === 1 ? noun : `${noun}s`} · {missing} {missingText}
        </span>
      </div>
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
          Only {noun}s {missingText}
        </label>
      </div>
      {isLoading ? (
        <LoadingRows label="Loading the links…" type="table" rows={6} />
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
            <table
              className={`flow-table lbl-set__matrix ${columns.length > COMPACT_FROM ? "lbl-set__matrix--compact" : ""}`}
              aria-label={title}
            >
              <thead>
                <tr>
                  <th scope="col">{noun[0].toUpperCase() + noun.slice(1)}</th>
                  <th scope="col">{statusHead}</th>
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
                    statusHead={statusHead}
                    describe={describe}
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
