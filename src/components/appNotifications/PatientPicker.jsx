import { useState } from "react";
import { Plus, X } from "lucide-react";
import useDebounced from "../../hooks/useDebounced";
import { useAppPatientSearch } from "../../queries/hooks/useAppNotifications";
import SearchBox from "../ui/SearchBox";

export default function PatientPicker({ chosen, onChange }) {
  const [q, setQ] = useState("");
  const settled = useDebounced(q.trim());
  const { data = [], isFetching, isError } = useAppPatientSearch(settled);
  const found = data.filter((p) => !chosen.some((c) => c.id === p.id));
  const searching = q.trim().length >= 2;

  return (
    <div className="appn-picker">
      <SearchBox
        alwaysOpen
        value={q}
        onChange={setQ}
        label="Find app patients"
        placeholder="Name, file number or phone"
      />
      {searching ? (
        <div aria-live="polite">
          {isError ? (
            <p className="flow-muted">Could not search. Try again.</p>
          ) : found.length ? (
            <ul className="appn-picker__found">
              {found.map((p) => (
                <li key={p.id}>
                  <span>
                    <strong>{p.name}</strong> {[p.file_no, p.phone].filter(Boolean).join(" · ")}
                  </span>
                  <button
                    type="button"
                    className="flow-btn flow-btn-ghost flow-btn-mini"
                    aria-label={`Add ${p.name}`}
                    onClick={() => {
                      onChange([...chosen, { id: p.id, name: p.name }]);
                      setQ("");
                    }}
                  >
                    <Plus size={13} aria-hidden="true" /> Add
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flow-muted">
              {isFetching || settled !== q.trim()
                ? "Searching…"
                : "No patient who uses the app matches."}
            </p>
          )}
        </div>
      ) : null}
      {chosen.length ? (
        <ul className="appn-chosen" aria-label="Chosen patients">
          {chosen.map((p) => (
            <li key={p.id}>
              {p.name}
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                onClick={() => onChange(chosen.filter((c) => c.id !== p.id))}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
