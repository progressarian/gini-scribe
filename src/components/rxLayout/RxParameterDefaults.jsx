import { useState } from "react";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import InfoTip from "../ui/InfoTip.jsx";
import SortableList from "./SortableList.jsx";

const sourceText = (source) => {
  if (source?.vital) return `Vitals · ${source.vital.replace("_", " ")}`;
  if (source?.labs?.length) return `Lab · ${[...source.labs, ...(source.sides || [])].join(", ")}`;
  return "Entered at the station";
};

const keyFor = (label, taken) => {
  const base =
    String(label)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 36) || "param";
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
  return key;
};

export default function RxParameterDefaults({ query, parameters, onChange }) {
  const [draft, setDraft] = useState({ label: "", unit: "", lab: "" });

  const edit = (key, field, value) =>
    onChange(parameters.map((p) => (p.key === key ? { ...p, [field]: value } : p)));

  const add = () => {
    const label = draft.label.trim();
    if (!label) return;
    const lab = draft.lab.trim();
    onChange([
      ...parameters,
      {
        key: keyFor(label, new Set(parameters.map((p) => p.key))),
        label,
        unit: draft.unit.trim(),
        source: lab ? { labs: [lab] } : null,
      },
    ]);
    setDraft({ label: "", unit: "", lab: "" });
  };

  return (
    <fieldset className="rxf__group">
      <legend className="rxf__legend">Vitals &amp; biomarkers</legend>
      <InfoTip label="the vitals rows">
        The rows of the Vitals section. Drag them into the order to print. Staff can still add or
        remove rows for one prescription at the station. A value fills in automatically only when
        its lab test name matches Scribe&apos;s lab records. Otherwise staff enter it at the
        station.
      </InfoTip>
      {query.isLoading ? (
        <LoadingRows label="Loading the parameters…" type="table" rows={5} />
      ) : query.isError ? (
        <p className="rxf__hint" role="alert">
          Couldn&apos;t load the list.{" "}
          <button type="button" className="rxf__add" onClick={() => query.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <>
          <SortableList
            items={parameters}
            idOf={(p) => p.key}
            labelOf={(p) => p.label}
            onChange={onChange}
            renderItem={(p, i) => (
              <>
                <input
                  className="rxf__input rxf__input--row"
                  aria-label={`Name of parameter ${i + 1}`}
                  value={p.label}
                  required
                  maxLength={60}
                  onChange={(e) => edit(p.key, "label", e.target.value)}
                />
                <input
                  className="rxf__input rxf__input--row rxf__input--unit"
                  aria-label={`Unit of ${p.label}`}
                  placeholder="Unit"
                  value={p.unit || ""}
                  maxLength={20}
                  onChange={(e) => edit(p.key, "unit", e.target.value)}
                />
                <span className="rxf__source">{sourceText(p.source)}</span>
                <button
                  type="button"
                  className="rxf__remove"
                  aria-label={`Remove ${p.label}`}
                  disabled={parameters.length === 1}
                  onClick={() => onChange(parameters.filter((row) => row.key !== p.key))}
                >
                  Remove
                </button>
              </>
            )}
          />
          <div className="rxf__newRow">
            <input
              className="rxf__input rxf__input--row"
              placeholder="New parameter name"
              aria-label="New parameter name"
              maxLength={60}
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            />
            <input
              className="rxf__input rxf__input--row rxf__input--unit"
              placeholder="Unit"
              aria-label="New parameter unit"
              maxLength={20}
              value={draft.unit}
              onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
            />
            <input
              className="rxf__input rxf__input--row"
              placeholder="Lab test name (optional)"
              aria-label="Lab test name for the new parameter"
              maxLength={60}
              value={draft.lab}
              onChange={(e) => setDraft({ ...draft, lab: e.target.value })}
            />
            <button
              type="button"
              className="rxf__remove"
              disabled={!draft.label.trim()}
              onClick={add}
            >
              Add
            </button>
          </div>
        </>
      )}
    </fieldset>
  );
}
