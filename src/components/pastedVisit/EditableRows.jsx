import { Plus, Trash2 } from "lucide-react";
import { todayInIndia } from "../billing/RequestFilters";
import CounterDateInput from "../billing/counter/CounterDateInput";
import CounterSelect from "../billing/counter/CounterSelect";
import { withRowId } from "./visitForm";

const blankRow = (columns) =>
  withRowId(Object.fromEntries(columns.map((c) => [c.key, c.options?.[0] ?? ""])));

function Cell({ column, value, onChange, label, invalid }) {
  if (column.options) {
    return (
      <CounterSelect
        value={value}
        onChange={onChange}
        ariaLabel={label}
        options={column.options.map((option) => ({ value: option, label: option }))}
      />
    );
  }
  if (column.type === "date") {
    return (
      <CounterDateInput
        value={value}
        onChange={onChange}
        ariaLabel={label}
        maxDate={todayInIndia()}
        aria-invalid={invalid || undefined}
      />
    );
  }
  return (
    <input
      className="bc-field__in"
      value={value}
      title={value}
      aria-label={label}
      aria-invalid={invalid || undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export default function EditableRows({
  title,
  noun,
  hint,
  columns,
  rows,
  onChange,
  problem,
  showGaps,
}) {
  const setCell = (rowId, key, value) =>
    onChange(rows.map((row) => (row.row_id === rowId ? { ...row, [key]: value } : row)));

  return (
    <section className="bc-card" aria-label={title}>
      <div className="pv-cardhead">
        <h3 className="bc-card__heading">{title}</h3>
        <span className="bc-count">{rows.length}</span>
        <button
          type="button"
          className="st-btn st-btn-g pv-add"
          onClick={() => onChange([...rows, blankRow(columns)])}
        >
          <Plus size={13} aria-hidden="true" /> Add {noun}
        </button>
      </div>
      {hint ? <p className="bc-hint">{hint}</p> : null}
      {rows.length ? (
        <div className="ltablewrap bc-stack">
          <table className="ltable pv-rows" aria-label={title}>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className={c.wide ? "pv-rows__wide" : c.medium ? "pv-rows__medium" : undefined}
                  >
                    {c.label}
                    {c.required ? <span aria-hidden="true"> *</span> : null}
                  </th>
                ))}
                <th scope="col">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.row_id}>
                  {columns.map((c) => (
                    <td key={c.key} data-label={c.label}>
                      <Cell
                        column={c}
                        value={row[c.key] ?? ""}
                        label={`${c.label}, ${noun} ${index + 1}`}
                        invalid={showGaps && c.required && !String(row[c.key] ?? "").trim()}
                        onChange={(value) => setCell(row.row_id, c.key, value)}
                      />
                    </td>
                  ))}
                  <td className="bc-cell-actions">
                    <button
                      type="button"
                      className="bc-icon-btn bc-icon-btn--danger"
                      aria-label={`Remove ${noun} ${index + 1}`}
                      onClick={() => onChange(rows.filter((r) => r.row_id !== row.row_id))}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="bc-hint">None found in the prescription.</p>
      )}
      {problem ? (
        <p className="bc-err" role="alert">
          {problem}
        </p>
      ) : null}
    </section>
  );
}
